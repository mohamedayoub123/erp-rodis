// Effacement de tout ce qu'une ligne de programme a produit (sans controle de droits : c'est a l'appelant de les faire).

import { supabaseServer } from "@/lib/supabase-server";
import { messageSiVracEnRecuperationDejaRepris, noteVracMisDeCote, noteVracRecuperation } from "./vrac-recuperation";
import { noteVracEnRecuperationFabrication } from "@/lib/vrac-a-recuperer";
import { supprimerEcriturePourSource } from "@/lib/comptabilite";

// production_mp_reserve reference production_code_termine (pas
// programme_lignes directement) - doit etre supprimee AVANT, sinon la
// suppression de production_code_termine echoue sur la contrainte de cle
// etrangere.
//
// AVANT d'effacer une reserve, restitue au stock ce qu'elle avait deja
// physiquement sorti (consommerCartonProportionnel/consommerRemainingMpReserve
// reduisent reserve.quantite au fur et a mesure SANS jamais toucher
// quantite_initiale - la difference est donc exactement ce qui a deja ete
// sorti reellement). Sans ca, supprimer une ligne dont la Fabrication ou le
// Conditionnement avait deja consomme de la matiere laissait cette sortie a
// jamais orpheline (bug reel signale : stock reste a -15000 apres avoir
// efface le code qui l'avait consomme, meme apres suppression complete de
// la ligne).
export async function deleteCodeTermineEtReserves(
  ligneId: number,
  code: string,
  currentUser: string | null,
  // seulement ces etapes (production_code_termine.stage) ; absent = toutes
  etapes?: string[]
): Promise<{ error: { message: string } | null }> {
  // Toutes les stages (pesage, salle_conditionnement, vrac, carton,
  // emballage...), pas seulement pesage/salle_conditionnement - bug reel
  // confirme : une ligne dont le Conditionnement avait recu "Fin Programme"
  // (stage "carton", cree par markCartonTermineAction) gardait cette ligne
  // production_code_termine orpheline apres le nettoyage, bloquant ensuite
  // la suppression de programme_lignes elle-meme (violation de la contrainte
  // de cle etrangere production_code_termine_programme_ligne_id_fkey). Seuls
  // pesage/salle_conditionnement ont une reservation MP associee (voir plus
  // bas) - les autres stages n'en ont simplement aucune a restituer.
  const { data: codeTermineRows, error: fetchError } = await supabaseServer
    .from("production_code_termine")
    .select("id, stage")
    .eq("programme_ligne_id", ligneId)
    .eq("code", code);

  if (fetchError) return { error: fetchError };

  const codeTermineIds = (codeTermineRows ?? []).filter((row) => !etapes || etapes.includes(row.stage)).map((row) => row.id);
  if (codeTermineIds.length === 0) return { error: null };

  // Une reservation MP (production_mp_reserve) n'existe que pour les stages
  // pesage/salle_conditionnement (voir markVracTermineAction/le rapport
  // Conditionnement) - inclure aussi vrac/carton/emballage dans ce filtre
  // ne changerait rien (ils n'ont simplement aucune ligne correspondante),
  // la requete reste correcte avec la liste complete des ids.
  const { data: reserveRows, error: reserveFetchError } = await supabaseServer
    .from("production_mp_reserve")
    .select("article_mp_id, depot_id, numero_lot, quantite, quantite_initiale")
    .in("production_code_termine_id", codeTermineIds);
  if (reserveFetchError) return { error: reserveFetchError };

  const reserves = (reserveRows ?? []) as {
    article_mp_id: number;
    depot_id: number;
    numero_lot: string | null;
    quantite: number;
    quantite_initiale: number;
  }[];
  const dateJour = new Date().toISOString().slice(0, 10);
  const restitutions = reserves
    .map((reserve) => ({
      article_id: reserve.article_mp_id,
      numero_lot: reserve.numero_lot,
      qte_entree: Math.round((reserve.quantite_initiale - reserve.quantite) * 1000) / 1000,
      qte_sortie: 0,
      depot_id: reserve.depot_id,
      date_jour: dateJour,
      utilisateur: currentUser,
      note: "Restitution stock (ligne/code supprime)",
    }))
    .filter((row) => row.qte_entree > 1e-9);

  if (restitutions.length > 0) {
    const { error: restitutionError } = await supabaseServer
      .from("lots_stock_matiere_premiere")
      .insert(restitutions);
    if (restitutionError) return { error: restitutionError };
  }

  const { error: reserveError } = await supabaseServer
    .from("production_mp_reserve")
    .delete()
    .in("production_code_termine_id", codeTermineIds);
  if (reserveError) return { error: reserveError };

  const { error: codeTermineError } = await supabaseServer
    .from("production_code_termine")
    .delete()
    .in("id", codeTermineIds);
  return { error: codeTermineError };
}

// Nettoyage complet de TOUTES les traces de production d'une ligne entiere
// (tous ses codes) - Fabrication, Conditionnement, Emballage, Rapports,
// marqueurs Besoin valide/reserves MP, et leurs ecritures comptables
// (fabrication_vrac/conditionnement_mp). Reutilise ici pour que "Supprimer"
// depuis le Dashboard/Rapport Ecarts efface vraiment tout comme promis,
// au lieu de ne supprimer que la ligne et laisser des restes orphelins
// (bug reel : Cout Reel continuait a compter une fabrication dont la ligne
// parente n'existait plus). Ne touche jamais au stock Produit Fini deja
// entre (lots_stock) ni a son ecriture entree_production - un stock deja
// entre peut deja avoir ete vendu/livre, sa suppression reste un choix
// separe et explicite (Gestion Stock PF), jamais automatique ici.
export async function supprimerToutesTracesProductionPourLigne(
  ligneId: number,
  currentUser: string | null,
  // Un seul code : seules les traces de CE code de la ligne sont effacees, les autres codes de la ligne ne sont pas touches (suppression
  // depuis le Dashboard : on n'efface que ce qu'on a clique). Sans code : toute la ligne, comme avant.
  code?: string
): Promise<{ error: string | null }> {
  let vracQuery = supabaseServer.from("production_vrac_entries").select("id, code").eq("programme_ligne_id", ligneId);
  let cartonQuery = supabaseServer.from("production_carton_entries").select("id, code").eq("programme_ligne_id", ligneId);
  let emballageQuery = supabaseServer.from("production_emballage_entries").select("id").eq("programme_ligne_id", ligneId);
  let rapportQuery = supabaseServer.from("production_rapports").select("id, code").eq("programme_ligne_id", ligneId);
  let codeTermineQuery = supabaseServer.from("production_code_termine").select("code").eq("programme_ligne_id", ligneId);
  if (code) {
    vracQuery = vracQuery.eq("code", code);
    cartonQuery = cartonQuery.eq("code", code);
    emballageQuery = emballageQuery.eq("code", code);
    rapportQuery = rapportQuery.eq("code", code);
    codeTermineQuery = codeTermineQuery.eq("code", code);
  }
  const [{ data: vracRows }, { data: cartonRows }, { data: emballageRows }, { data: rapportRows }, { data: codeTermineRows }] =
    await Promise.all([vracQuery, cartonQuery, emballageQuery, rapportQuery, codeTermineQuery]);

  const vrac = (vracRows ?? []) as { id: number; code: string }[];
  const carton = (cartonRows ?? []) as { id: number; code: string }[];
  const emballage = (emballageRows ?? []) as { id: number }[];
  const rapports = (rapportRows ?? []) as { id: number; code: string }[];

  // Codes dont la Fabrication a pu mettre du vrac en recuperation (ligne de stock du Depot B) : ceux qui ont une entree vrac OU un
  // rapport (une fabrication dont tout le vrac est parti en recuperation n'a pas d'entree vrac). Refus si ce vrac a deja ete repris ailleurs.
  const codesFabrication = [...new Set([...vrac.map((row) => row.code), ...rapports.map((row) => row.code)])].filter(Boolean);
  for (const codeFabrication of codesFabrication) {
    const refus = await messageSiVracEnRecuperationDejaRepris(ligneId, codeFabrication);
    if (refus) return { error: refus };
  }
  const codes = new Set<string>([
    ...vrac.map((row) => row.code),
    ...carton.map((row) => row.code),
    ...((codeTermineRows ?? []) as { code: string }[]).map((row) => row.code),
  ]);

  const deletions: PromiseLike<{ error: { message: string } | null } | void>[] = [];

  for (const codeFabrication of codesFabrication) {
    deletions.push(
      supabaseServer.from("lots_stock").delete().eq("note", noteVracEnRecuperationFabrication(ligneId, codeFabrication))
    );
  }
  for (const row of vrac) {
    deletions.push(supabaseServer.from("production_vrac_entries").delete().eq("id", row.id));
    deletions.push(supprimerEcriturePourSource("fabrication_vrac", `${ligneId}-${row.code}`));
    deletions.push(
      supabaseServer
        .from("lots_stock")
        .delete()
        .in("note", [noteVracMisDeCote(ligneId, row.code), noteVracRecuperation(ligneId, row.code)])
    );
  }
  for (const row of carton) {
    deletions.push(supabaseServer.from("production_carton_entries").delete().eq("id", row.id));
    deletions.push(supprimerEcriturePourSource("conditionnement_mp", `${ligneId}-${row.code}`));
  }
  if (emballage.length > 0) {
    deletions.push(supabaseServer.from("production_emballage_entries").delete().in("id", emballage.map((row) => row.id)));
  }
  if (rapports.length > 0) {
    deletions.push(supabaseServer.from("production_rapports").delete().in("id", rapports.map((row) => row.id)));
  }
  for (const code of codes) {
    deletions.push(deleteCodeTermineEtReserves(ligneId, code, currentUser));
  }

  const results = await Promise.all(deletions);
  const failed = results.find((result) => result?.error);
  return { error: failed?.error?.message ?? null };
}
