// Ce qu'une fournee de conditionnement declenche : sortie de la matiere reservee, reouverture de l'emballage.

import { supabaseServer } from "@/lib/supabase-server";
import { logAudit } from "@/lib/audit-log";

// Chaque fournee de carton reellement produite doit deduire sa PART de la
// reservation MP tout de suite (pas seulement a "Fin Programme", qui peut
// ne jamais arriver et laissait la reservation bloquee indefiniment - cas
// reel confirme : Sleeve/Capsule/Flacon/Carton restes "reserves" pour
// AA4263V malgre 313/313 cartons deja produits). Part proportionnelle a ce
// que represente CETTE fournee sur le total prevu pour ce code (qtFabriquer
// / cartonPrevu) - jamais plus que ce qui reste reellement reserve. Ce qui
// n'est jamais produit (production arretee en cours de route) reste
// reserve jusqu'a "Fin Programme", qui le LIBERE (redevient disponible
// Depot B) plutot que de le consommer, puisque jamais physiquement pris.
export async function consommerCartonProportionnel(
  ligneId: number,
  code: string,
  qtFabriquer: number,
  currentUser: string | null
) {
  const { data: ligneData } = await supabaseServer
    .from("programme_lignes")
    .select("qt_carton, numero_lot_detail")
    .eq("id", ligneId)
    .maybeSingle();
  const ligne = ligneData as
    | { qt_carton: number | null; numero_lot_detail: { code: string; qt_carton: number | null }[] | null }
    | null;
  if (!ligne) return;

  const detailMatch = (ligne.numero_lot_detail ?? []).find((d) => d.code === code);
  const cartonPrevuBrut = detailMatch?.qt_carton ?? ligne.qt_carton ?? null;
  // Arrondi au carton superieur ici aussi (voir computeQtCarton,
  // lib/dispatcher-shared.ts) - numero_lot_detail peut encore contenir une
  // vieille valeur non arrondie (ex: 312.5) pour une ligne enregistree avant
  // le arrondi generalise ailleurs. Sans ce ceil, le ratio qtFabriquer/
  // cartonPrevu ne vaut jamais exactement 1 meme quand tout a ete produit
  // (300/312.5 = 0.96 au lieu de 300/313 = 0.958..., dedduit alors 300.48
  // au lieu de 300 - bug reel confirme, code AA4252).
  const cartonPrevu = cartonPrevuBrut !== null ? Math.ceil(cartonPrevuBrut) : null;
  if (!cartonPrevu || cartonPrevu <= 0) return;

  const { data: codeTermineData } = await supabaseServer
    .from("production_code_termine")
    .select("id")
    .eq("programme_ligne_id", ligneId)
    .eq("code", code)
    .eq("stage", "salle_conditionnement")
    .maybeSingle();
  const codeTermine = codeTermineData as { id: number } | null;
  if (!codeTermine) return;

  const { data: reserveData } = await supabaseServer
    .from("production_mp_reserve")
    .select("id, article_mp_id, depot_id, quantite, quantite_initiale, numero_lot")
    .eq("production_code_termine_id", codeTermine.id)
    .gt("quantite", 0);
  const reserves = (reserveData ?? []) as {
    id: number;
    article_mp_id: number;
    depot_id: number;
    quantite: number;
    quantite_initiale: number;
    numero_lot: string | null;
  }[];
  if (reserves.length === 0) return;

  const ratio = Math.min(1, qtFabriquer / cartonPrevu);
  const dateJour = new Date().toISOString().slice(0, 10);

  for (const reserve of reserves) {
    const aDeduire = Math.min(reserve.quantite, Math.round(reserve.quantite_initiale * ratio * 1000) / 1000);
    if (aDeduire <= 1e-9) continue;

    const { error: insertError } = await supabaseServer.from("lots_stock_matiere_premiere").insert({
      article_id: reserve.article_mp_id,
      numero_lot: reserve.numero_lot,
      qte_entree: 0,
      qte_sortie: aDeduire,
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
      .update({ quantite: reserve.quantite - aDeduire })
      .eq("id", reserve.id);
    if (updateError) {
      throw new Error(updateError.message);
    }
  }
}

// De NOUVEAUX cartons de Conditionnement sur un code dont l'Emballage avait deja ete termine ("Fin programme" Emballage) doivent
// revenir a emballer : sans ca, le code restait cache en Emballage pour toujours (cas reel BCA0021 : Fin programme Emballage le
// 10/10, puis 3 cartons de Conditionnement le 15/10 qui n'arrivaient jamais en Emballage). Meme effet que "Ramener" dans
// Historique Fin programme Emballage : supprime seulement la ligne production_code_termine (stage "emballage") de ce code - cette
// etape n'a aucune reservation MP (elles sont sur pesage / salle_conditionnement). Les cartons sont deja enregistres a ce stade :
// un echec ici ne doit pas faire echouer la saisie (le code se ramene aussi a la main depuis l'historique).
export async function rouvrirEmballageSiTermine(ligneId: number, code: string, currentUser: string | null) {
  const { data, error } = await supabaseServer
    .from("production_code_termine")
    .delete()
    .eq("programme_ligne_id", ligneId)
    .eq("code", code)
    .eq("stage", "emballage")
    .select("id");
  if (error || !data || data.length === 0) return;

  await logAudit({
    utilisateur: currentUser,
    module: "SuiviProduction",
    action: "modification",
    cible: code,
    resume: `Emballage rouvert pour ${code} (ligne ${ligneId}) : nouveaux cartons de Conditionnement saisis apres la Fin programme Emballage`,
  });
}
