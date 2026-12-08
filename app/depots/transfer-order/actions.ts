"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase-server";
import { canDeletePageUser, canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { type ArticleType, fetchLotsInDepot } from "./stock-lots";
import { logAudit } from "@/lib/audit-log";
import { terminerSiPlusRienATransferer } from "@/lib/transfer-order-statut";
import { fetchTransferOrderLabel } from "@/lib/depot-labels";
import { parseArticleType } from "./saisie";
import { createTransferOrder, nextTransferOrderNumero } from "./creation";
import { approveTransferOrder } from "./approbation";
import { updateTransferOrderLignesEnAttenteCore } from "./modifier-en-attente";
import { augmenterQuantitesDemandeesCore } from "./augmentation";
import { updateAllLigneLotsCore } from "./modifier-lots";
import { postTransferOrderToInvoice } from "./poster";
import { deleteTransferOrder } from "./suppression";

// Appelee directement depuis TransferArticlePicker (pas liee a un <form>) -
// affiche en direct les lots/quantites reellement disponibles dans le
// depot source pendant la saisie, avant meme de creer le Transfer Order.
export async function fetchAvailableLotsAction(articleType: ArticleType, articleId: number, depotId: number) {
  if (!articleId || !depotId) return [];
  return fetchLotsInDepot(articleType, articleId, depotId);
}

async function requireWriteAccess() {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "depots"))) {
    throw new Error("Cet utilisateur ne peut pas modifier les depots.");
  }

  return currentUser;
}

// Une ligne par article demande (article_type[], article_id[],
// quantite_demandee[] - meme convention getAll() indexee que Programme).
// Le formulaire de creation est un <form action={...}> natif (pas de
// client-side try/catch) - une Error jetee ici et non rattrapee arrive donc
// telle quelle jusqu'au boundary d'erreur de Next.js, qui EFFACE son
// .message en production (meme piege que partout ailleurs dans cette
// session). Rattrape ici et redirige avec le vrai message dans
// ?avertissement=... (section deja prevue sur cette page, jusqu'ici jamais
// alimentee) plutot que de laisser planter le rendu.
export async function createTransferOrderAction(formData: FormData) {
  const currentUser = await requireWriteAccess();

  const depotSourceId = Number(formData.get("depot_source_id") || "0");
  const depotDestinationId = Number(formData.get("depot_destination_id") || "0");
  const dateJour = String(formData.get("date_jour") || "").trim() || new Date().toISOString().slice(0, 10);

  const articleTypes = formData.getAll("article_type");
  const articleIds = formData.getAll("article_id");
  const quantites = formData.getAll("quantite_demandee");

  const lignes = articleIds.map((rawArticleId, index) => ({
    articleType: parseArticleType(articleTypes[index]),
    articleId: Number(rawArticleId || "0"),
    quantiteDemandee: Number(String(quantites[index] || "0").replace(",", ".")),
  }));

  let transferOrderId: number;
  try {
    transferOrderId = await createTransferOrder({
      depotSourceId,
      depotDestinationId,
      dateJour,
      creePar: currentUser,
      remarque: String(formData.get("remarque") || "").trim() || null,
      lignes,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erreur pendant la creation du Transfer Order.";
    redirect(`/depots/transfer-order?avertissement=${encodeURIComponent(message)}`);
  }

  revalidatePath("/depots/transfer-order");
  redirect(`/depots/transfer-order/${transferOrderId}`);
}

// Meme principe que "Copier ce programme" (Programme MB) : reprend depot
// source/destination + toutes les lignes (article/quantite) d'un Transfer
// Order existant dans un TOUT NOUVEAU Transfer Order (nouveau numero,
// aujourd'hui, statut "en_attente" repart de zero) - pratique pour un
// transfert qui se repete regulierement, sans jamais modifier l'original.
export async function copyTransferOrderAction(formData: FormData) {
  const currentUser = await requireWriteAccess();

  const sourceTransferOrderId = Number(formData.get("transfer_order_id") || "0");
  if (!sourceTransferOrderId) {
    throw new Error("Transfer Order invalide.");
  }

  const { data: sourceData, error: sourceError } = await supabaseServer
    .from("transfer_orders")
    .select("depot_source_id, depot_destination_id")
    .eq("id", sourceTransferOrderId)
    .maybeSingle();

  if (sourceError || !sourceData) {
    throw new Error("Transfer Order introuvable.");
  }

  const source = sourceData as { depot_source_id: number; depot_destination_id: number };

  const { data: sourceLignesData, error: sourceLignesError } = await supabaseServer
    .from("transfer_order_lignes")
    .select("article_type, article_id, quantite_demandee")
    .eq("transfer_order_id", sourceTransferOrderId);

  if (sourceLignesError) {
    throw new Error(sourceLignesError.message);
  }

  const sourceLignes = (sourceLignesData ?? []) as {
    article_type: ArticleType;
    article_id: number;
    quantite_demandee: number;
  }[];

  if (sourceLignes.length === 0) {
    throw new Error("Ce Transfer Order n'a aucune ligne a copier.");
  }

  const dateJour = new Date().toISOString().slice(0, 10);

  const { data: newTransferOrder, error: newTransferOrderError } = await supabaseServer
    .from("transfer_orders")
    .insert({
      depot_source_id: source.depot_source_id,
      depot_destination_id: source.depot_destination_id,
      date_jour: dateJour,
      cree_par: currentUser,
      numero: await nextTransferOrderNumero(dateJour),
    })
    .select("id")
    .single();

  if (newTransferOrderError) {
    throw new Error(newTransferOrderError.message);
  }

  const newTransferOrderId = (newTransferOrder as { id: number }).id;

  const { error: lignesError } = await supabaseServer.from("transfer_order_lignes").insert(
    sourceLignes.map((ligne) => ({
      transfer_order_id: newTransferOrderId,
      article_type: ligne.article_type,
      article_id: ligne.article_id,
      quantite_demandee: ligne.quantite_demandee,
    }))
  );

  if (lignesError) {
    throw new Error(lignesError.message);
  }

  revalidatePath("/depots/transfer-order");
  redirect(`/depots/transfer-order/${newTransferOrderId}`);
}

export async function approveTransferOrderAction(formData: FormData) {
  await requireWriteAccess();

  const transferOrderId = Number(formData.get("transfer_order_id") || "0");
  if (!transferOrderId) {
    throw new Error("Transfer Order invalide.");
  }

  await approveTransferOrder(transferOrderId);
}

// Modifie les lignes (article/quantite, ajout/suppression) d'un Transfer
// Order encore "en_attente" - avant approbation, aucun lot n'est encore
// reserve (transfer_order_ligne_lots ne se remplit qu'a l'approbation), donc
// pas de picker de lot ici, juste article + quantite demandee. Demande
// explicite : pouvoir changer l'article choisi par erreur AVANT d'approuver,
// jusqu'ici impossible (page en lecture seule tant que "en_attente").
// "existing_ligne_id" = 0/vide pour une ligne toute nouvelle (ajoutee en
// mode Modifier), sinon l'id reel de la ligne existante a mettre a jour.
// "article_type"/"article_id"/"quantite_demandee" : memes noms de champ que
// TransferArticlePicker/TransferOrderLinesForm (formulaire de creation) -
// reutilise TransferArticlePicker tel quel ici (meme aperçu "Disponible :
// X" en direct), pas besoin de noms distincts.
export async function updateTransferOrderLignesEnAttenteAction(formData: FormData) {
  await requireWriteAccess();

  const transferOrderId = Number(formData.get("transfer_order_id") || "0");
  if (!transferOrderId) {
    throw new Error("Transfer Order invalide.");
  }

  // Meme regle que les autres enregistrements de cette page : un throw depuis une Server Action voit son message
  // efface en production (l'ecran n'affichait qu'une erreur generique) - on le capte et on redirige avec le vrai
  // message en avertissement. Le redirect de succes efface un ancien avertissement encore dans l'adresse.
  try {
    await updateTransferOrderLignesEnAttenteCore(formData, transferOrderId);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erreur pendant l'enregistrement.";
    redirect(`/depots/transfer-order/${transferOrderId}?avertissement=${encodeURIComponent(message)}`);
  }

  revalidatePath(`/depots/transfer-order/${transferOrderId}`);
  redirect(`/depots/transfer-order/${transferOrderId}`);
}

// Supprime UNE SEULE ligne d'un Transfer Order "Approuve"/"Partiellement
// fini", en un clic depuis le tableau verrouille - jamais besoin d'ouvrir
// "Modifier" juste pour ca (demande explicite : meme bouton simple qu'au
// Transfer Invoice). Reprend exactement la meme suppression que la case a
// cocher "Supprimer" du mode Modifier (transfer_order_ligne_lots puis
// transfer_order_lignes), juste declenchee directement.
export async function deleteTransferOrderLigneAction(formData: FormData) {
  await requireWriteAccess();

  const ligneId = Number(formData.get("delete_transfer_order_ligne_id") || "0");
  if (!ligneId) {
    throw new Error("Ligne invalide.");
  }

  const { data: ligneData, error: ligneError } = await supabaseServer
    .from("transfer_order_lignes")
    .select("id, transfer_order_id")
    .eq("id", ligneId)
    .maybeSingle();

  if (ligneError || !ligneData) {
    throw new Error("Ligne introuvable.");
  }
  const transferOrderId = (ligneData as { transfer_order_id: number }).transfer_order_id;

  const { data: transferOrderData, error: transferOrderError } = await supabaseServer
    .from("transfer_orders")
    .select("id, statut")
    .eq("id", transferOrderId)
    .maybeSingle();
  if (transferOrderError || !transferOrderData) {
    throw new Error("Transfer Order introuvable.");
  }
  const statut = (transferOrderData as { statut: string }).statut;
  if (statut !== "approuve" && statut !== "partiellement_fini") {
    throw new Error(
      'Cette ligne ne peut etre supprimee que si le Transfer Order est "Approuve" ou "Partiellement fini".'
    );
  }

  try {
    const { error: lotsError } = await supabaseServer
      .from("transfer_order_ligne_lots")
      .delete()
      .eq("transfer_order_ligne_id", ligneId);
    if (lotsError) throw new Error(lotsError.message);

    const { error: ligneDeleteError } = await supabaseServer.from("transfer_order_lignes").delete().eq("id", ligneId);
    if (ligneDeleteError) throw new Error(ligneDeleteError.message);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erreur pendant la suppression.";
    redirect(`/depots/transfer-order/${transferOrderId}?avertissement=${encodeURIComponent(message)}`);
  }

  const termine = await terminerSiPlusRienATransferer(transferOrderId);
  const label = await fetchTransferOrderLabel(transferOrderId);
  await logAudit({
    utilisateur: await getCurrentStockUser(),
    module: "TransferOrder",
    action: "modification",
    cible: label,
    resume: `Transfer Order ${label} : 1 ligne supprimee${termine ? " - statut passe a Poste (plus rien a transferer)" : ""}`,
  });

  revalidatePath(`/depots/transfer-order/${transferOrderId}`);
  revalidatePath("/depots/transfer-order");
}

// Augmenter la quantite demandee de lignes d'un Transfer Order DEJA traite (approuve, partiellement fini ou poste) -
// demande explicite : "modifier la quantite demandee meme si le TO est termine, mais jamais diminuer ce qui est deja
// transforme en Transfer Invoice, seulement augmenter". La quantite EN PLUS est reservee tout de suite sur le stock
// disponible du depot source (lot le plus proche de l'expiration en premier, deduction faite des autres reservations
// ET de ce qui est deja reserve par ce TO) ; si le stock ne suffit pas, rien n'est enregistre. Le reste a livrer
// part ensuite dans un nouveau Transfer Invoice ("Poster") : un TO "Poste" dont tous les Transfer Invoice sont
// valides repasse "Partiellement fini" ; s'il reste un Transfer Invoice en attente, le statut ne bouge pas (la
// validation de ce Transfer Invoice laissera de toute facon le supplement sur le TO).
export async function augmenterQuantitesDemandeesAction(formData: FormData) {
  await requireWriteAccess();

  const transferOrderId = Number(formData.get("transfer_order_id") || "0");
  if (!transferOrderId) {
    throw new Error("Transfer Order invalide.");
  }

  // Meme regle que les autres enregistrements de cette page : un throw depuis une Server Action voit son message
  // efface en production - on le capte et on redirige avec le vrai message en avertissement.
  try {
    await augmenterQuantitesDemandeesCore(formData, transferOrderId);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erreur pendant l'enregistrement.";
    redirect(`/depots/transfer-order/${transferOrderId}?avertissement=${encodeURIComponent(message)}`);
  }

  revalidatePath(`/depots/transfer-order/${transferOrderId}`);
  revalidatePath("/depots/transfer-order");
  redirect(`/depots/transfer-order/${transferOrderId}`);
}

export async function updateAllLigneLotsAction(formData: FormData) {
  await requireWriteAccess();

  const transferOrderId = Number(formData.get("transfer_order_id") || "0");
  if (!transferOrderId) {
    throw new Error("Transfer Order invalide.");
  }

  const { data: transferOrderData, error: transferOrderError } = await supabaseServer
    .from("transfer_orders")
    .select("id, depot_source_id")
    .eq("id", transferOrderId)
    .maybeSingle();

  if (transferOrderError || !transferOrderData) {
    throw new Error("Transfer Order introuvable.");
  }
  const depotSourceId = (transferOrderData as { depot_source_id: number }).depot_source_id;

  // Meme regle que partout ailleurs dans cette session (formulaire natif
  // <form action>, jamais de catch cote client possible) : un throw depuis
  // une Server Action voit son message efface en production par Next.js.
  // Capture ici et redirige avec le vrai message en avertissement (deja
  // affiche sur cette page, voir app/depots/transfer-order/[id]/page.tsx)
  // plutot que de laisser planter - important desormais que "Stock
  // insuffisant" doit reellement etre LU par l'utilisateur, pas juste
  // bloquer silencieusement.
  try {
    await updateAllLigneLotsCore(formData, transferOrderId, depotSourceId);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erreur pendant l'enregistrement.";
    redirect(`/depots/transfer-order/${transferOrderId}?avertissement=${encodeURIComponent(message)}`);
  }
}

export async function postToInvoiceOrderAction(formData: FormData) {
  const currentUser = await requireWriteAccess();

  const transferOrderId = Number(formData.get("transfer_order_id") || "0");
  if (!transferOrderId) {
    throw new Error("Transfer Order invalide.");
  }

  const invoiceOrderId = await postTransferOrderToInvoice(transferOrderId, currentUser);
  redirect(`/depots/invoice-order/${invoiceOrderId}`);
}

export async function deleteTransferOrderAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canDeletePageUser(currentUser, "depots"))) {
    throw new Error("Cet utilisateur ne peut pas supprimer de Transfer Order.");
  }

  const transferOrderId = Number(formData.get("transfer_order_id") || "0");
  if (!transferOrderId) {
    throw new Error("Transfer Order invalide.");
  }

  // Meme regle que partout ailleurs (formulaire natif <form action>, jamais
  // de catch cote client possible) : un throw depuis une Server Action voit
  // son message efface en production par Next.js, meme si la cause est
  // claire (ex: "stock deja consomme par un Transfer Invoice, annule
  // d'abord ce qui l'a consomme") - capture ici et redirige avec le vrai
  // message en avertissement, plutot que la page d'erreur generique "Une
  // erreur s'est produite" (bug reel confirme).
  try {
    await deleteTransferOrder(transferOrderId);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erreur pendant la suppression.";
    redirect(`/depots/transfer-order/${transferOrderId}?avertissement=${encodeURIComponent(message)}`);
  }

  revalidatePath("/depots/transfer-order");
  revalidatePath("/depots/invoice-order");
  redirect("/depots/transfer-order");
}

export async function updateTransferOrderRemarqueAction(formData: FormData) {
  await requireWriteAccess();

  const transferOrderId = Number(formData.get("transfer_order_id") || "0");
  if (!transferOrderId) {
    throw new Error("Transfer Order invalide.");
  }

  const { data: avantData } = await supabaseServer
    .from("transfer_orders")
    .select("remarque")
    .eq("id", transferOrderId)
    .maybeSingle();
  const remarqueAvant = (avantData as { remarque: string | null } | null)?.remarque ?? null;
  const remarqueApres = String(formData.get("remarque") || "").trim() || null;

  const { error } = await supabaseServer
    .from("transfer_orders")
    .update({ remarque: remarqueApres })
    .eq("id", transferOrderId);

  if (error) {
    throw new Error(error.message);
  }

  if (remarqueAvant !== remarqueApres) {
    const label = await fetchTransferOrderLabel(transferOrderId);
    await logAudit({
      utilisateur: await getCurrentStockUser(),
      module: "TransferOrder",
      action: "modification",
      cible: label,
      resume: `Remarque modifiee sur Transfer Order ${label}`,
      avant: { remarque: remarqueAvant },
      apres: { remarque: remarqueApres },
    });
  }

  revalidatePath(`/depots/transfer-order/${transferOrderId}`);
}
