"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase-server";
import { canDeletePageUser, canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { logAudit } from "@/lib/audit-log";
import { fetchInvoiceOrderLabel } from "@/lib/depot-labels";
import { arrondiQuantite } from "../transfer-order/repartition";
import { deleteInvoiceOrderLigneApprouvee, deleteInvoiceOrder } from "./suppression";
import { validateInvoiceOrder } from "./validation";

async function requireWriteAccess() {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "depots"))) {
    throw new Error("Cet utilisateur ne peut pas modifier les Transfer Invoice.");
  }

  return currentUser;
}

// Modifie les quantites livrees de TOUTES les lignes d'un Transfer Invoice en
// attente, en un seul "Enregistrer" (invoice_order_ligne_id[], quantite[] -
// meme convention getAll() que partout ailleurs). La quantite ne peut
// jamais depasser ce qui est deja reserve sur cette ligne (on peut livrer
// moins, jamais plus) - le reste redevient disponible sur le Transfer Order
// a la validation. Une ligne mise a 0 est effacee (rien n'est livre pour cet
// article dans ce Transfer Invoice).
export async function updateInvoiceOrderLignesAction(formData: FormData) {
  await requireWriteAccess();

  const invoiceOrderId = Number(formData.get("invoice_order_id") || "0");
  if (!invoiceOrderId) {
    throw new Error("Transfer Invoice invalide.");
  }

  const { data: invoiceOrderData, error: invoiceOrderError } = await supabaseServer
    .from("invoice_orders")
    .select("id, statut")
    .eq("id", invoiceOrderId)
    .maybeSingle();

  if (invoiceOrderError || !invoiceOrderData) {
    throw new Error("Transfer Invoice introuvable.");
  }
  if ((invoiceOrderData as { statut: string }).statut === "valide") {
    throw new Error("Cet Transfer Invoice est deja valide.");
  }

  const ligneIdsRaw = formData.getAll("invoice_order_ligne_id");
  const quantites = formData.getAll("quantite");
  const numeroLots = formData.getAll("numero_lot");

  const rows = ligneIdsRaw
    .map((raw, index) => ({
      id: Number(raw || "0"),
      quantite: Number(String(quantites[index] || "0").replace(",", ".")),
      numeroLot: String(numeroLots[index] ?? "").trim() || null,
    }))
    .filter((r) => r.id > 0);

  if (rows.length === 0) {
    throw new Error("Aucune ligne a enregistrer.");
  }

  const { data: currentData, error: currentError } = await supabaseServer
    .from("invoice_order_lignes")
    .select("id, transfer_order_ligne_id, quantite, numero_lot")
    .in(
      "id",
      rows.map((r) => r.id)
    )
    .eq("invoice_order_id", invoiceOrderId);

  if (currentError) {
    throw new Error(currentError.message);
  }

  const currentById = new Map(
    (
      (currentData ?? []) as {
        id: number;
        transfer_order_ligne_id: number;
        quantite: number;
        numero_lot: string | null;
      }[]
    ).map((r) => [r.id, r])
  );

  const toDelete: number[] = [];
  const toUpdate: { id: number; quantite: number; numeroLot: string | null; ancienNumeroLot: string | null; transferOrderLigneId: number }[] = [];

  for (const row of rows) {
    const current = currentById.get(row.id);
    if (!current) continue;
    const clamped = Math.max(0, Math.min(row.quantite, current.quantite));
    if (clamped <= 1e-9) {
      toDelete.push(row.id);
    } else {
      toUpdate.push({
        id: row.id,
        quantite: arrondiQuantite(clamped),
        numeroLot: row.numeroLot,
        ancienNumeroLot: current.numero_lot,
        transferOrderLigneId: current.transfer_order_ligne_id,
      });
    }
  }

  if (toDelete.length > 0) {
    const { error } = await supabaseServer.from("invoice_order_lignes").delete().in("id", toDelete);
    if (error) throw new Error(error.message);
  }

  for (const row of toUpdate) {
    const { error } = await supabaseServer
      .from("invoice_order_lignes")
      .update({ quantite: row.quantite, numero_lot: row.numeroLot })
      .eq("id", row.id);
    if (error) throw new Error(error.message);

    // Le lot choisi ici peut differer de celui reserve par le Transfer
    // Order source (l'utilisateur veut livrer un AUTRE lot que celui
    // prevu) - la reservation du TO (transfer_order_ligne_lots) doit
    // suivre le meme changement, sinon la reconciliation a la validation
    // (voir validateInvoiceOrderAction, appariee par numero_lot) ne
    // retrouve plus la ligne d'origine : le lot jamais livre resterait
    // reserve pour toujours, et le nouveau lot livre ne serait jamais
    // deduit de la reservation du TO.
    if (row.numeroLot !== row.ancienNumeroLot) {
      let syncQuery = supabaseServer
        .from("transfer_order_ligne_lots")
        .update({ numero_lot: row.numeroLot })
        .eq("transfer_order_ligne_id", row.transferOrderLigneId);
      syncQuery =
        row.ancienNumeroLot === null ? syncQuery.is("numero_lot", null) : syncQuery.eq("numero_lot", row.ancienNumeroLot);
      const { error: syncError } = await syncQuery;
      if (syncError) throw new Error(syncError.message);
    }
  }

  const label = await fetchInvoiceOrderLabel(invoiceOrderId);
  await logAudit({
    utilisateur: await getCurrentStockUser(),
    module: "InvoiceOrder",
    action: "modification",
    cible: label,
    resume: `Transfer Invoice ${label} modifie (quantites/lots)${toDelete.length > 0 ? ` - ${toDelete.length} ligne(s) supprimee(s)` : ""}`,
  });

  revalidatePath(`/depots/invoice-order/${invoiceOrderId}`);
}

// Efface une seule ligne du Transfer Invoice en attente (icone Supprimer par
// ligne) - equivalent a la mettre a 0 dans "Enregistrer", mais en un clic.
// Le montant efface redevient disponible sur le Transfer Order a la
// validation.
// ligneIdLiee : identifiant de la ligne, lie au bouton par .bind(null, ligne.id) (voir lignes-editor.tsx) - un bouton dont
// formAction est une fonction perd son attribut name/value, l'identifiant ne passait donc plus par le formulaire.
export async function deleteInvoiceOrderLigneAction(ligneIdLiee: number, formData?: FormData) {
  await requireWriteAccess();

  const invoiceOrderLigneId = Number(ligneIdLiee || formData?.get("delete_invoice_order_ligne_id") || "0");
  if (!invoiceOrderLigneId) {
    throw new Error("Ligne invalide.");
  }

  const { data: ligneData, error: ligneError } = await supabaseServer
    .from("invoice_order_lignes")
    .select("id, invoice_order_id")
    .eq("id", invoiceOrderLigneId)
    .maybeSingle();

  if (ligneError || !ligneData) {
    throw new Error("Ligne introuvable.");
  }

  const invoiceOrderId = (ligneData as { invoice_order_id: number }).invoice_order_id;

  const { data: invoiceOrderData, error: invoiceOrderError } = await supabaseServer
    .from("invoice_orders")
    .select("id, statut")
    .eq("id", invoiceOrderId)
    .maybeSingle();

  if (invoiceOrderError || !invoiceOrderData) {
    throw new Error("Transfer Invoice introuvable.");
  }
  if ((invoiceOrderData as { statut: string }).statut === "valide") {
    throw new Error("Cet Transfer Invoice est deja valide.");
  }

  const { error: deleteError } = await supabaseServer
    .from("invoice_order_lignes")
    .delete()
    .eq("id", invoiceOrderLigneId);

  if (deleteError) {
    throw new Error(deleteError.message);
  }

  revalidatePath(`/depots/invoice-order/${invoiceOrderId}`);
}

// Wrapper action (icone Supprimer par ligne, TI deja approuve) - meme regle
// que deleteInvoiceOrderAction : un throw direct depuis une Server Action
// liee a un <form> natif voit son message efface en production, capture ici
// et redirige avec le vrai message en avertissement.
export async function deleteInvoiceOrderLigneApprouveeAction(ligneIdLiee: number, formData?: FormData) {
  if (!(await canDeletePageUser(await getCurrentStockUser(), "depots"))) {
    throw new Error("Cet utilisateur ne peut pas supprimer une ligne d'un Transfer Invoice approuve.");
  }

  const invoiceOrderLigneId = Number(ligneIdLiee || formData?.get("delete_invoice_order_ligne_id") || "0");
  if (!invoiceOrderLigneId) {
    throw new Error("Ligne invalide.");
  }

  const { data: ligneLookup } = await supabaseServer
    .from("invoice_order_lignes")
    .select("invoice_order_id")
    .eq("id", invoiceOrderLigneId)
    .maybeSingle();
  const invoiceOrderIdForRedirect = (ligneLookup as { invoice_order_id: number } | null)?.invoice_order_id ?? null;

  try {
    const { invoiceOrderId, transferOrderId } = await deleteInvoiceOrderLigneApprouvee(invoiceOrderLigneId);
    revalidatePath(`/depots/invoice-order/${invoiceOrderId}`);
    revalidatePath(`/depots/transfer-order/${transferOrderId}`);
    revalidatePath("/depots");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erreur pendant la suppression.";
    if (invoiceOrderIdForRedirect) {
      redirect(`/depots/invoice-order/${invoiceOrderIdForRedirect}?avertissement=${encodeURIComponent(message)}`);
    }
    throw error;
  }
}

// Wrapper action (icone Supprimer, un seul Transfer Invoice) - permission +
// coeur partage (deleteInvoiceOrder ci-dessus) + revalidation/redirect,
// jamais l'inverse (deleteTransferOrder appelle aussi deleteInvoiceOrder
// pour CHAQUE Transfer Invoice d'un Transfer Order, un redirect en plein
// milieu de cette boucle casserait tout).
export async function deleteInvoiceOrderAction(formData: FormData) {
  if (!(await canDeletePageUser(await getCurrentStockUser(), "depots"))) {
    throw new Error("Cet utilisateur ne peut pas supprimer de Transfer Invoice.");
  }

  const invoiceOrderId = Number(formData.get("invoice_order_id") || "0");
  if (!invoiceOrderId) {
    throw new Error("Transfer Invoice invalide.");
  }

  const transferOrderId = await (async () => {
    const { data } = await supabaseServer
      .from("invoice_orders")
      .select("transfer_order_id")
      .eq("id", invoiceOrderId)
      .maybeSingle();
    return (data as { transfer_order_id: number } | null)?.transfer_order_id ?? null;
  })();

  // {ok,message} n'existe pas ici (formulaire natif <form action>, jamais de
  // catch cote client possible) - meme regle que partout ailleurs dans
  // l'appli : un throw depuis une Server Action voit son message efface en
  // production par Next.js, meme si la cause est claire (ex: "stock deja
  // consomme, annule d'abord le programme concerne") - capture ici et
  // redirige avec le vrai message en avertissement, plutot que la page
  // d'erreur generique "Une erreur s'est produite" (bug reel confirme).
  try {
    await deleteInvoiceOrder(invoiceOrderId);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erreur pendant la suppression.";
    redirect(`/depots/invoice-order/${invoiceOrderId}?avertissement=${encodeURIComponent(message)}`);
  }

  revalidatePath("/depots/invoice-order");
  if (transferOrderId) {
    revalidatePath(`/depots/transfer-order/${transferOrderId}`);
  }
  redirect("/depots/invoice-order");
}

export async function validateInvoiceOrderAction(formData: FormData) {
  const currentUser = await requireWriteAccess();

  const invoiceOrderId = Number(formData.get("invoice_order_id") || "0");
  if (!invoiceOrderId) {
    throw new Error("Transfer Invoice invalide.");
  }

  // Formulaire natif <form action> : un throw ici verrait son message efface
  // en production par Next.js (page d'erreur generique) - or le refus "stock
  // negatif" doit etre lisible. On le capte et on redirige avec le vrai
  // message en avertissement (redirect() HORS du try, il lance lui-meme une
  // exception speciale que le catch attraperait sinon).
  let messageErreur: string | null = null;
  try {
    await validateInvoiceOrder(invoiceOrderId, currentUser);
  } catch (error) {
    messageErreur = error instanceof Error ? error.message : "Erreur pendant la validation.";
  }

  if (messageErreur) {
    redirect(`/depots/invoice-order/${invoiceOrderId}?avertissement=${encodeURIComponent(messageErreur)}`);
  }
}

export async function updateInvoiceOrderRemarqueAction(formData: FormData) {
  await requireWriteAccess();

  const invoiceOrderId = Number(formData.get("invoice_order_id") || "0");
  if (!invoiceOrderId) {
    throw new Error("Transfer Invoice invalide.");
  }

  const { data: avantData } = await supabaseServer
    .from("invoice_orders")
    .select("remarque")
    .eq("id", invoiceOrderId)
    .maybeSingle();
  const remarqueAvant = (avantData as { remarque: string | null } | null)?.remarque ?? null;
  const remarqueApres = String(formData.get("remarque") || "").trim() || null;

  const { error } = await supabaseServer
    .from("invoice_orders")
    .update({ remarque: remarqueApres })
    .eq("id", invoiceOrderId);

  if (error) {
    throw new Error(error.message);
  }

  if (remarqueAvant !== remarqueApres) {
    const label = await fetchInvoiceOrderLabel(invoiceOrderId);
    await logAudit({
      utilisateur: await getCurrentStockUser(),
      module: "InvoiceOrder",
      action: "modification",
      cible: label,
      resume: `Remarque modifiee sur Transfer Invoice ${label}`,
      avant: { remarque: remarqueAvant },
      apres: { remarque: remarqueApres },
    });
  }

  revalidatePath(`/depots/invoice-order/${invoiceOrderId}`);
}
