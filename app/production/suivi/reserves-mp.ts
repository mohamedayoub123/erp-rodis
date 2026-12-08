// La matiere reservee pour un code : sortie reelle du stock, ou liberation.

import { supabaseServer } from "@/lib/supabase-server";

// "Fin programme" declare qu'aucune autre production ne viendra pour ce
// code sur cette etape - la part de reservation MP encore marquee
// "reservee" a ce moment-la (ex: production arretee a 2950 sur 3000
// prevus, ou tout simplement rien n'a decremente la reservation au fil
// des saisies) doit etre reellement deduite du stock (consommerRemainingMpReserve),
// que ce soit la Salle de pesage (matiere premiere Fabrication) OU la
// Salle de conditionnement (carton/sleeve...) : dans les 2 cas, une fois
// prelevee de l'entrepot elle ne revient jamais au stock, meme si la
// quantite finalement produite differe de ce qui etait prevu - bug reel
// corrige : la Salle de conditionnement faisait juste disparaitre la
// reservation SANS creer de sortie de stock reelle, laissant le stock MP
// inchange malgre une vraie production (cas confirme AA4263V, 313 cartons
// produits, stock MP jamais sorti).
async function fetchReservesRestantes(ligneId: number, code: string, stage: "pesage" | "salle_conditionnement") {
  const { data: codeTermineData } = await supabaseServer
    .from("production_code_termine")
    .select("id, numero_lot")
    .eq("programme_ligne_id", ligneId)
    .eq("code", code)
    .eq("stage", stage)
    .maybeSingle();
  const codeTermine = codeTermineData as { id: number; numero_lot: string | null } | null;
  if (!codeTermine) return null;

  const { data: reserveData } = await supabaseServer
    .from("production_mp_reserve")
    .select("id, article_mp_id, depot_id, quantite, numero_lot")
    .eq("production_code_termine_id", codeTermine.id)
    .gt("quantite", 0);
  const reserves = (reserveData ?? []) as {
    id: number;
    article_mp_id: number;
    depot_id: number;
    quantite: number;
    numero_lot: string | null;
  }[];

  return { codeTermine, reserves };
}

export async function consommerRemainingMpReserve(
  ligneId: number,
  code: string,
  currentUser: string | null,
  stage: "pesage" | "salle_conditionnement"
) {
  const found = await fetchReservesRestantes(ligneId, code, stage);
  if (!found || found.reserves.length === 0) return;

  const dateJour = new Date().toISOString().slice(0, 10);

  for (const reserve of found.reserves) {
    const { error: insertError } = await supabaseServer.from("lots_stock_matiere_premiere").insert({
      article_id: reserve.article_mp_id,
      numero_lot: reserve.numero_lot || found.codeTermine.numero_lot,
      qte_entree: 0,
      qte_sortie: reserve.quantite,
      depot_id: reserve.depot_id,
      date_jour: dateJour,
      utilisateur: currentUser,
      note: "Consommation production",
    });
    if (insertError) {
      throw new Error(insertError.message);
    }

    const { error: updateError } = await supabaseServer
      .from("production_mp_reserve")
      .update({ quantite: 0 })
      .eq("id", reserve.id);
    if (updateError) {
      throw new Error(updateError.message);
    }
  }
}

// A la difference de consommerRemainingMpReserve (sortie de stock reelle),
// celle-ci libere simplement la reservation SANS toucher au stock reel -
// n'est plus appelee au "Fin Programme" normal de la Salle de conditionnement
// (voir markCartonTermineAction) car ca faisait disparaitre le reste AVANT
// que /production/retours-conditionnement ait pu le proposer au retour (bug
// reel confirme : reserve remise a 0 des le clic, page Retours toujours
// vide). Ne reste ici que comme filet de securite dans markEmballageTermineAction,
// pour le cas ou "Fin Programme" Conditionnement a ete saute completement
// (sinon la reservation resterait bloquee pour toujours, jamais retournee
// ni reutilisable) - ce reste-la n'a jamais ete physiquement pris, il
// redevient simplement disponible au Depot B au lieu d'etre sorti du stock
// pour rien.
export async function releaseRemainingMpReserve(ligneId: number, code: string, stage: "pesage" | "salle_conditionnement") {
  const found = await fetchReservesRestantes(ligneId, code, stage);
  if (!found || found.reserves.length === 0) return;

  const { error } = await supabaseServer
    .from("production_mp_reserve")
    .update({ quantite: 0 })
    .in(
      "id",
      found.reserves.map((r) => r.id)
    );
  if (error) {
    throw new Error(error.message);
  }
}
