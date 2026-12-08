// L'approbation d'un Transfer Order (les droits sont controles par l'action).

import { supabaseServer } from "@/lib/supabase-server";
import { type ArticleType, fetchArticlesArrondis, fetchLotsInDepot, allocateFefo } from "./stock-lots";
import { fetchTransferOrderLabel } from "@/lib/depot-labels";
import { logAudit } from "@/lib/audit-log";
import { getCurrentStockUser } from "@/lib/stock-auth";
import { revalidatePath } from "next/cache";

// L'approbation choisit automatiquement quel(s) lot(s) couvrent chaque
// ligne, en commencant par le lot dont la date d'expiration (MP) ou de
// fabrication (PF, a defaut) est la plus proche (FEFO) - voir allocateFefo.
// Rejoue proprement si deja approuve une fois (efface l'ancienne repartition
// avant de la regenerer), pour permettre un "reessayer" simple. Coeur sans
// permission - reutilise par approveTransferOrderAction (UI, verifie
// "depots") et par tout appel interne deja autorise ailleurs (programme
// plastique).
export async function approveTransferOrder(transferOrderId: number): Promise<void> {
  const { data: transferOrderData, error: transferOrderError } = await supabaseServer
    .from("transfer_orders")
    .select("id, depot_source_id, statut")
    .eq("id", transferOrderId)
    .maybeSingle();

  if (transferOrderError || !transferOrderData) {
    throw new Error("Transfer Order introuvable.");
  }

  const transferOrder = transferOrderData as { id: number; depot_source_id: number; statut: string };

  if (transferOrder.statut === "poste") {
    throw new Error("Ce Transfer Order est deja poste vers un Transfer Invoice.");
  }

  const { data: lignesData, error: lignesError } = await supabaseServer
    .from("transfer_order_lignes")
    .select("id, article_type, article_id, quantite_demandee")
    .eq("transfer_order_id", transferOrderId);

  if (lignesError) {
    throw new Error(lignesError.message);
  }

  const lignes = (lignesData ?? []) as {
    id: number;
    article_type: ArticleType;
    article_id: number;
    quantite_demandee: number;
  }[];

  if (lignes.length === 0) {
    throw new Error("Aucune ligne a approuver.");
  }

  const ligneIds = lignes.map((ligne) => ligne.id);
  const { error: clearError } = await supabaseServer
    .from("transfer_order_ligne_lots")
    .delete()
    .in("transfer_order_ligne_id", ligneIds);

  if (clearError) {
    throw new Error(clearError.message);
  }

  const arrondis = await fetchArticlesArrondis(lignes);
  for (const ligne of lignes) {
    const lots = await fetchLotsInDepot(
      ligne.article_type,
      ligne.article_id,
      transferOrder.depot_source_id,
      transferOrderId
    );
    const { allocations } = allocateFefo(lots, ligne.quantite_demandee, arrondis.has(`${ligne.article_type}::${ligne.article_id}`));

    if (allocations.length === 0) continue;

    const { error: insertError } = await supabaseServer.from("transfer_order_ligne_lots").insert(
      allocations.map((allocation) => ({
        transfer_order_ligne_id: ligne.id,
        numero_lot: allocation.numero_lot || null,
        quantite: allocation.quantite,
      }))
    );

    if (insertError) {
      throw new Error(insertError.message);
    }
  }

  const { error: statutError } = await supabaseServer
    .from("transfer_orders")
    .update({ statut: "approuve" })
    .eq("id", transferOrderId);

  if (statutError) {
    throw new Error(statutError.message);
  }

  const label = await fetchTransferOrderLabel(transferOrderId);
  await logAudit({
    utilisateur: await getCurrentStockUser(),
    module: "TransferOrder",
    action: "modification",
    cible: label,
    resume: `Transfer Order ${label} approuve (repartition FEFO des lots)`,
    avant: { statut: transferOrder.statut },
    apres: { statut: "approuve" },
  });

  revalidatePath(`/depots/transfer-order/${transferOrderId}`);
}
