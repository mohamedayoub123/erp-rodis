// Les lots reellement disponibles au Depot B pour un Besoin.

import { fetchLotsInDepot } from "@/app/depots/transfer-order/stock-lots";
import { supabaseServer } from "@/lib/supabase-server";

// Lots reellement disponibles pour une MP dans un depot, pour la Salle de
// pesage/conditionnement - solde net des Transfer Orders en cours (deja
// fait par fetchLotsInDepot) ET des reservations Salle de pesage/
// conditionnement (production_mp_reserve) deja posees sur CE MEME lot
// precis. Partagee entre fetchBesoinArticleInfoAction (affichage) et
// validerBatchAction (re-verification serveur) pour que les 2 restent
// TOUJOURS coherents - avant, le disponible etait calcule sur le TOTAL de
// l'article (tous lots confondus, fetchTotalStockInDepot) alors que la
// validation ne consomme qu'UN SEUL lot choisi dans le select : un besoin
// de 200kg pouvait etre valide en choisissant un lot qui n'en a que 100,
// simplement parce qu'un AUTRE lot du meme article avait les 100 restants
// (bug confirme, cas reel LANETTE SX 100kg + 100kg pour un besoin de 200kg).
export type LotDisponible = { numeroLot: string; solde: number };

export async function fetchLotsDisponiblesPourBesoin(articleMpId: number, depotId: number): Promise<LotDisponible[]> {
  const [lots, { data: reserveData }] = await Promise.all([
    fetchLotsInDepot("MP", articleMpId, depotId),
    supabaseServer
      .from("production_mp_reserve")
      .select("quantite, numero_lot")
      .eq("depot_id", depotId)
      .eq("article_mp_id", articleMpId),
  ]);

  const reserveParLot = new Map<string, number>();
  for (const r of (reserveData ?? []) as { quantite: number; numero_lot: string | null }[]) {
    const key = r.numero_lot || "";
    reserveParLot.set(key, (reserveParLot.get(key) ?? 0) + Number(r.quantite ?? 0));
  }

  return lots
    .map((l) => ({ numeroLot: l.numeroLot, solde: l.solde - (reserveParLot.get(l.numeroLot) ?? 0) }))
    .filter((l) => l.solde > 1e-6);
}
