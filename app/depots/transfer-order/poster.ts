// Le passage d'un Transfer Order en Transfer Invoice.

import { supabaseServer } from "@/lib/supabase-server";
import { prochainNumero } from "@/lib/document-numbers";
import { revalidatePath } from "next/cache";

// Cree un Transfer Invoice a partir de ce Transfer Order (approuve, ou
// partiellement fini si un Transfer Invoice precedent n'a livre qu'une
// partie) - reprend une photo des lots/quantites actuellement en attente sur
// le Transfer Order (transfer_order_ligne_lots) dans les propres lignes du
// Transfer Invoice (invoice_order_lignes), modifiables ensuite a la baisse
// avant validation. Le mouvement de stock reel n'a lieu qu'a la validation
// (voir app/depots/invoice-order/actions.ts). Coeur sans permission - voir
// approveTransferOrder pour la raison de cette extraction.
export async function postTransferOrderToInvoice(
  transferOrderId: number,
  creePar: string | null
): Promise<number> {
  const { data: transferOrderData, error: transferOrderError } = await supabaseServer
    .from("transfer_orders")
    .select("id, statut")
    .eq("id", transferOrderId)
    .maybeSingle();

  if (transferOrderError || !transferOrderData) {
    throw new Error("Transfer Order introuvable.");
  }

  const transferOrderStatut = (transferOrderData as { statut: string }).statut;
  if (transferOrderStatut !== "approuve" && transferOrderStatut !== "partiellement_fini") {
    throw new Error("Le Transfer Order doit etre approuve avant d'etre poste.");
  }

  const { data: lignesData, error: lignesError } = await supabaseServer
    .from("transfer_order_lignes")
    .select("id")
    .eq("transfer_order_id", transferOrderId);

  if (lignesError) {
    throw new Error(lignesError.message);
  }

  const ligneIds = ((lignesData ?? []) as { id: number }[]).map((l) => l.id);

  const { data: ligneLotsData, error: ligneLotsError } = await supabaseServer
    .from("transfer_order_ligne_lots")
    .select("transfer_order_ligne_id, numero_lot, quantite")
    .in("transfer_order_ligne_id", ligneIds);

  if (ligneLotsError) {
    throw new Error(ligneLotsError.message);
  }

  const ligneLots = ((ligneLotsData ?? []) as { transfer_order_ligne_id: number; numero_lot: string | null; quantite: number }[]).filter(
    (l) => l.quantite > 0
  );

  if (ligneLots.length === 0) {
    throw new Error("Aucun lot en attente sur ce Transfer Order.");
  }

  const dateJour = new Date().toISOString().slice(0, 10);
  const year = dateJour.slice(0, 4);
  const { data: lastInvoiceOrder } = await supabaseServer
    .from("invoice_orders")
    .select("numero")
    .gte("date_jour", `${year}-01-01`)
    .lte("date_jour", `${year}-12-31`)
    .order("numero", { ascending: false })
    .limit(1)
    .maybeSingle();
  // Compteur permanent (voir lib/document-numbers.ts) : le numero d'un TI
  // supprime n'est jamais reattribue.
  const numero = await prochainNumero(
    "TI",
    Number(year),
    (lastInvoiceOrder as { numero: number | null } | null)?.numero ?? 0
  );

  const { data: inserted, error: insertError } = await supabaseServer
    .from("invoice_orders")
    .insert({ transfer_order_id: transferOrderId, cree_par: creePar, date_jour: dateJour, numero })
    .select("id")
    .single();

  if (insertError) {
    throw new Error(insertError.message);
  }

  const invoiceOrderId = (inserted as { id: number }).id;

  const { error: lignesInsertError } = await supabaseServer.from("invoice_order_lignes").insert(
    ligneLots.map((l) => ({
      invoice_order_id: invoiceOrderId,
      transfer_order_ligne_id: l.transfer_order_ligne_id,
      numero_lot: l.numero_lot,
      quantite: l.quantite,
    }))
  );

  if (lignesInsertError) {
    throw new Error(lignesInsertError.message);
  }

  // Verrouille le Transfer Order (plus editable, plus re-postable) tant que
  // ce Transfer Invoice est en attente - evite qu'une modification des lots
  // pendant ce temps ne desynchronise la photo deja prise dans
  // invoice_order_lignes. Redevient editable (statut "partiellement_fini")
  // seulement si la validation de ce Transfer Invoice laisse un reste (voir
  // validateInvoiceOrderAction).
  const { error: statutError } = await supabaseServer
    .from("transfer_orders")
    .update({ statut: "poste" })
    .eq("id", transferOrderId);

  if (statutError) {
    throw new Error(statutError.message);
  }

  revalidatePath(`/depots/transfer-order/${transferOrderId}`);
  revalidatePath("/depots/invoice-order");
  return invoiceOrderId;
}
