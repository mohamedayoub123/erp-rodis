// La suppression d'un Transfer Order.

import { fetchTransferOrderLabel } from "@/lib/depot-labels";
import { supabaseServer } from "@/lib/supabase-server";
import { deleteInvoiceOrder } from "../invoice-order/suppression";
import { logAudit } from "@/lib/audit-log";
import { getCurrentStockUser } from "@/lib/stock-auth";

// Refuse de supprimer si le Transfer Invoice lie a deja ete valide - a ce
// stade le stock a deja reellement bouge (voir invoice-order/actions.ts),
// supprimer le Transfer Order effacerait la trace de ce mouvement sans
// l'annuler. Avant validation (pas encore poste, ou poste mais Transfer
// Invoice encore en draft), rien n'a touche au stock : suppression sure,
// avec ses lignes/lots et son eventuel Transfer Invoice draft associe.
// Coeur de la suppression, sans permission ni redirect - reutilise par
// deleteTransferOrderAction (UI normale, verifie "depots") ET par tout appel
// interne qui a deja verifie sa propre permission ailleurs (ex: suppression
// d'un programme plastique complet, qui supprime son Transfer Order sous la
// permission "productionPlastique"). Bloque si un Transfer Invoice lie a
// deja ete valide (le stock a physiquement bouge, plus question de
// supprimer silencieusement).
export async function deleteTransferOrder(transferOrderId: number): Promise<void> {
  const label = await fetchTransferOrderLabel(transferOrderId);
  const { data: transferOrderSnapshot } = await supabaseServer
    .from("transfer_orders")
    .select("*")
    .eq("id", transferOrderId)
    .maybeSingle();
  const { data: lignesSnapshot } = await supabaseServer
    .from("transfer_order_lignes")
    .select("*")
    .eq("transfer_order_id", transferOrderId);

  const { data: invoiceOrdersData, error: invoiceOrdersError } = await supabaseServer
    .from("invoice_orders")
    .select("id, statut")
    .eq("transfer_order_id", transferOrderId);

  if (invoiceOrdersError) {
    throw new Error(invoiceOrdersError.message);
  }

  const invoiceOrders = (invoiceOrdersData ?? []) as { id: number; statut: string }[];

  // Annule chaque Transfer Invoice lie AVANT le Transfer Order lui-meme -
  // meme fonction que "Supprimer" un Transfer Invoice individuel
  // (deleteInvoiceOrder, invoice-order/actions.ts), qui bloque deja si le
  // stock livre a ete consomme depuis (demande explicite : jamais annuler
  // un Transfer Invoice deja utilise en production - il faut d'abord
  // annuler ce qui l'a consomme). Remplace l'ancien blocage total "des
  // qu'un seul est valide, rien n'est supprimable" - trop strict des qu'un
  // TI valide n'avait en fait jamais ete touche depuis.
  for (const invoiceOrder of invoiceOrders) {
    await deleteInvoiceOrder(invoiceOrder.id);
  }

  const { data: lignesData, error: lignesError } = await supabaseServer
    .from("transfer_order_lignes")
    .select("id")
    .eq("transfer_order_id", transferOrderId);

  if (lignesError) {
    throw new Error(lignesError.message);
  }

  const ligneIds = ((lignesData ?? []) as { id: number }[]).map((l) => l.id);

  if (ligneIds.length > 0) {
    const { error: deleteLigneLotsError } = await supabaseServer
      .from("transfer_order_ligne_lots")
      .delete()
      .in("transfer_order_ligne_id", ligneIds);
    if (deleteLigneLotsError) {
      throw new Error(deleteLigneLotsError.message);
    }
  }

  const { error: deleteLignesError } = await supabaseServer
    .from("transfer_order_lignes")
    .delete()
    .eq("transfer_order_id", transferOrderId);
  if (deleteLignesError) {
    throw new Error(deleteLignesError.message);
  }

  const { error: deleteTransferOrderError } = await supabaseServer
    .from("transfer_orders")
    .delete()
    .eq("id", transferOrderId);
  if (deleteTransferOrderError) {
    throw new Error(deleteTransferOrderError.message);
  }

  await logAudit({
    utilisateur: await getCurrentStockUser(),
    module: "TransferOrder",
    action: "suppression",
    cible: label,
    resume: `Transfer Order ${label} supprime`,
    avant: { transferOrder: transferOrderSnapshot ?? null, lignes: lignesSnapshot ?? [] },
  });
}
