// La validation d'un Transfer Invoice : le stock entre au depot de destination.

import { supabaseServer } from "@/lib/supabase-server";
import { type ArticleType, stockTableFor } from "../transfer-order/stock-lots";
import { verifierSortiesSansStockNegatif } from "@/lib/controle-stock-negatif";
import { arrondiQuantite } from "../transfer-order/repartition";
import { logAudit } from "@/lib/audit-log";
import { revalidatePath } from "next/cache";

// La validation est le seul moment ou le stock bouge reellement : pour
// chaque ligne du Transfer Invoice (invoice_order_lignes - potentiellement
// reduites/effacees a la main avant validation), une ligne "sortie" est
// ecrite dans le depot source et une ligne "entree" dans le depot
// destination (meme numero_lot des 2 cotes, tracabilite conservee) - meme
// principe entree/sortie (jamais de solde modifie directement) que partout
// ailleurs dans l'appli. Ce qui n'a pas ete livre (quantite reduite ou ligne
// effacee) redevient disponible sur le Transfer Order source, qui repasse
// "partiellement_fini" pour permettre un nouveau "Poster a Transfer Invoice"
// plus tard sur le reste. Coeur sans permission - voir approveTransferOrder
// (transfer-order/actions.ts) pour la raison de cette extraction.
export async function validateInvoiceOrder(invoiceOrderId: number, currentUser: string | null): Promise<void> {
  const { data: invoiceOrderData, error: invoiceOrderError } = await supabaseServer
    .from("invoice_orders")
    .select("id, transfer_order_id, statut, numero, date_jour")
    .eq("id", invoiceOrderId)
    .maybeSingle();

  if (invoiceOrderError || !invoiceOrderData) {
    throw new Error("Transfer Invoice introuvable.");
  }

  const invoiceOrder = invoiceOrderData as {
    id: number;
    transfer_order_id: number;
    statut: string;
    numero: number;
    date_jour: string;
  };
  // Meme convention que transfer-order/page.tsx (computeTiCodesByTransferOrderId).
  const tiCode = `TI.${invoiceOrder.date_jour.slice(0, 4)}.${invoiceOrder.numero}`;

  if (invoiceOrder.statut === "valide") {
    throw new Error("Cet Transfer Invoice est deja valide.");
  }

  const { data: transferOrderData, error: transferOrderError } = await supabaseServer
    .from("transfer_orders")
    .select("id, depot_source_id, depot_destination_id, date_jour")
    .eq("id", invoiceOrder.transfer_order_id)
    .maybeSingle();

  if (transferOrderError || !transferOrderData) {
    throw new Error("Transfer Order source introuvable.");
  }

  const transferOrder = transferOrderData as {
    id: number;
    depot_source_id: number;
    depot_destination_id: number;
    date_jour: string;
  };

  const { data: invoiceLignesData, error: invoiceLignesError } = await supabaseServer
    .from("invoice_order_lignes")
    .select("id, transfer_order_ligne_id, numero_lot, quantite, sortie_lot_id, entree_lot_id")
    .eq("invoice_order_id", invoiceOrderId);

  if (invoiceLignesError) {
    throw new Error(invoiceLignesError.message);
  }

  const invoiceLignes = (
    (invoiceLignesData ?? []) as {
      id: number;
      transfer_order_ligne_id: number;
      numero_lot: string | null;
      quantite: number;
      sortie_lot_id: number | null;
      entree_lot_id: number | null;
    }[]
  ).filter((l) => l.quantite > 0);

  if (invoiceLignes.length === 0) {
    throw new Error("Aucune ligne a livrer - toutes les quantites sont a 0.");
  }

  const { data: allLignesData, error: allLignesError } = await supabaseServer
    .from("transfer_order_lignes")
    .select("id, article_type, article_id")
    .eq("transfer_order_id", transferOrder.id);

  if (allLignesError) {
    throw new Error(allLignesError.message);
  }

  const ligneById = new Map(
    ((allLignesData ?? []) as { id: number; article_type: ArticleType; article_id: number }[]).map((l) => [l.id, l])
  );

  // Aucune sortie ne doit rendre le stock negatif (demande explicite) :
  // verifie TOUTES les lignes encore a traiter, cumulees par lot, contre le
  // solde reel du depot source AVANT d'ecrire quoi que ce soit - tout ou
  // rien, jamais un TI a moitie valide. Une ligne deja liee a ses 2
  // mouvements (relance apres un echec) a deja sorti son stock : ignoree.
  await verifierSortiesSansStockNegatif(
    invoiceLignes
      .filter((l) => !(l.sortie_lot_id && l.entree_lot_id))
      .flatMap((l) => {
        const ligne = ligneById.get(l.transfer_order_ligne_id);
        if (!ligne) return [];
        return [
          {
            articleType: ligne.article_type,
            articleId: ligne.article_id,
            numeroLot: l.numero_lot,
            quantite: l.quantite,
            depotId: transferOrder.depot_source_id,
          },
        ];
      })
  );

  const { data: depotsData, error: depotsError } = await supabaseServer
    .from("depots")
    .select("id, nom")
    .in("id", [transferOrder.depot_source_id, transferOrder.depot_destination_id]);

  if (depotsError) {
    throw new Error(depotsError.message);
  }

  const depotNomById = new Map(((depotsData ?? []) as { id: number; nom: string }[]).map((d) => [d.id, d.nom]));
  const depotSourceNom = depotNomById.get(transferOrder.depot_source_id) ?? `Depot #${transferOrder.depot_source_id}`;
  const depotDestinationNom =
    depotNomById.get(transferOrder.depot_destination_id) ?? `Depot #${transferOrder.depot_destination_id}`;
  const noteSortie = `${tiCode} - Transfert vers ${depotDestinationNom}`;
  const noteEntree = `${tiCode} - Transfert depuis ${depotSourceNom}`;

  for (const invoiceLigne of invoiceLignes) {
    // Deja traitee (relance apres une premiere tentative qui a echoue en
    // cours de route, ex: collision de sequence id sur lots_stock*) - ne
    // jamais rejouer une ligne deja liee a ses 2 mouvements de stock reels,
    // sinon Approuver a nouveau doublerait le stock deplace pour elle.
    if (invoiceLigne.sortie_lot_id && invoiceLigne.entree_lot_id) continue;

    const ligne = ligneById.get(invoiceLigne.transfer_order_ligne_id);
    if (!ligne) continue;

    const table = stockTableFor(ligne.article_type);

    const { data: sortieRow, error: sortieError } = await supabaseServer
      .from(table)
      .insert({
        article_id: ligne.article_id,
        numero_lot: invoiceLigne.numero_lot,
        qte_entree: 0,
        qte_sortie: invoiceLigne.quantite,
        depot_id: transferOrder.depot_source_id,
        date_jour: transferOrder.date_jour,
        utilisateur: currentUser,
        note: noteSortie,
      })
      .select("id")
      .single();

    if (sortieError) {
      throw new Error(sortieError.message);
    }

    const { data: entreeRow, error: entreeError } = await supabaseServer
      .from(table)
      .insert({
        article_id: ligne.article_id,
        numero_lot: invoiceLigne.numero_lot,
        qte_entree: invoiceLigne.quantite,
        qte_sortie: 0,
        depot_id: transferOrder.depot_destination_id,
        date_jour: transferOrder.date_jour,
        utilisateur: currentUser,
        note: noteEntree,
      })
      .select("id")
      .single();

    if (entreeError) {
      throw new Error(entreeError.message);
    }

    // Garde la reference des 2 lignes de stock exactement creees ici - seul
    // moyen de pouvoir annuler proprement ce mouvement si ce Transfer
    // Invoice est supprime plus tard (voir deleteInvoiceOrderAction).
    const { error: linkError } = await supabaseServer
      .from("invoice_order_lignes")
      .update({
        sortie_lot_id: (sortieRow as { id: number }).id,
        entree_lot_id: (entreeRow as { id: number }).id,
      })
      .eq("id", invoiceLigne.id);

    if (linkError) {
      throw new Error(linkError.message);
    }
  }

  const ligneIds = [...ligneById.keys()];
  const { data: ligneLotsData, error: ligneLotsError } = await supabaseServer
    .from("transfer_order_ligne_lots")
    .select("id, transfer_order_ligne_id, numero_lot, quantite")
    .in("transfer_order_ligne_id", ligneIds);

  if (ligneLotsError) {
    throw new Error(ligneLotsError.message);
  }

  const ligneLots = (ligneLotsData ?? []) as {
    id: number;
    transfer_order_ligne_id: number;
    numero_lot: string | null;
    quantite: number;
  }[];

  const shippedByKey = new Map<string, number>();
  for (const invoiceLigne of invoiceLignes) {
    const key = `${invoiceLigne.transfer_order_ligne_id}::${invoiceLigne.numero_lot ?? ""}`;
    shippedByKey.set(key, (shippedByKey.get(key) ?? 0) + invoiceLigne.quantite);
  }

  let resteSurLeTo = false;
  for (const ligneLot of ligneLots) {
    const key = `${ligneLot.transfer_order_ligne_id}::${ligneLot.numero_lot ?? ""}`;
    const livre = shippedByKey.get(key) ?? 0;
    const reste = arrondiQuantite(ligneLot.quantite - livre);

    if (reste > 1e-6) {
      resteSurLeTo = true;
      const { error } = await supabaseServer
        .from("transfer_order_ligne_lots")
        .update({ quantite: reste })
        .eq("id", ligneLot.id);
      if (error) throw new Error(error.message);
    } else if (livre > 0) {
      const { error } = await supabaseServer.from("transfer_order_ligne_lots").delete().eq("id", ligneLot.id);
      if (error) throw new Error(error.message);
    }
  }

  const { error: transferOrderStatutError } = await supabaseServer
    .from("transfer_orders")
    .update({ statut: resteSurLeTo ? "partiellement_fini" : "poste" })
    .eq("id", transferOrder.id);

  if (transferOrderStatutError) {
    throw new Error(transferOrderStatutError.message);
  }

  const { error: statutError } = await supabaseServer
    .from("invoice_orders")
    .update({ statut: "valide" })
    .eq("id", invoiceOrderId);

  if (statutError) {
    throw new Error(statutError.message);
  }

  const totalLivre = invoiceLignes.reduce((sum, l) => sum + l.quantite, 0);
  await logAudit({
    utilisateur: currentUser,
    module: "InvoiceOrder",
    action: "modification",
    cible: tiCode,
    resume: `Transfer Invoice ${tiCode} valide - stock transfere de ${depotSourceNom} vers ${depotDestinationNom} (${invoiceLignes.length} ligne(s), ${totalLivre.toLocaleString("fr-FR", { maximumFractionDigits: 6 })} au total)`,
    avant: { statut: invoiceOrder.statut },
    apres: { statut: "valide" },
  });

  revalidatePath(`/depots/invoice-order/${invoiceOrderId}`);
  revalidatePath(`/depots/transfer-order/${transferOrder.id}`);
  revalidatePath("/depots");
}
