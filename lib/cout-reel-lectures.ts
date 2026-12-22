// Cout reel : les lectures en base.

import { supabaseServer } from "@/lib/supabase-server";
import { fetchCoutsReelsDepuisReservationBatch, fetchCoutsReelsMpDepotB, computeRecetteCost } from "@/lib/prix-revient";
import { round } from "@/lib/arrondi";

type ProgrammeLigneRow = { id: number; chaine: string | null };

type ArticleRow = {
  id: number;
  nom_article: string;
  nature: string | null;
  vrac_article_id: number | null;
  vrac_quantite_recette: number | null;
  quantite_recette_base: number | null;
  contenance: number | null;
  piece_par_carton: number | null;
  prix_vente: number | null;
};

type RecetteLigneRow = { article_pf_id: number; article_mp_id: number; quantite: number };

export type MachineRow = {
  id: number;
  nom: string;
  type: string | null;
  consommation_electrique_kw: number | null;
  consommation_gaz_litres_heure: number | null;
  consommation_gasoil_litres_heure: number | null;
  energie_machine_ids: number[] | null;
};

export type PrixMoisRow = {
  annee: number;
  mois: number;
  prix_kwh: number | null;
  prix_heure_journalier: number | null;
  prix_gaz: number | null;
  prix_gasoil: number | null;
  prix_essence: number | null;
  // Pas une colonne de la base : voir reglerGazSurLesAchats (cout-reel-energie).
  facteur_gaz?: number;
};

export type RapportCoutRow = {
  programme_ligne_id: number;
  code: string;
  machine: string | null;
  temps_debut_preparation: string | null;
  temps_vidange: string | null;
  nb_journaliers_fabrication: number | null;
  date_fabrication_conditionnement: string | null;
  qt_vrac_recupere: number | null;
  code_vrac_recupere: string | null;
};

// Temps/journaliers Conditionnement vivent desormais par FOURNEE reelle sur
// production_carton_entries (migration add_conditionnement_fields_to_carton_entries.sql,
// 2026-08-21) - jamais plus sur production_rapports (qui ne recoit plus que
// date_fabrication_conditionnement/date_peremption depuis ce meme jour, voir
// upsertRapport dans app/production/suivi-production/commun.ts). Un code
// peut avoir PLUSIEURS fournees, chacune avec son propre horaire/journaliers/
// date - jamais une seule valeur partagee comme avant.
export type CartonEntryTempsRow = {
  programme_ligne_id: number;
  code: string;
  date_jour: string;
  temps_demarage_lot: string | null;
  temps_arret_batch: string | null;
  nb_journaliers_conditionnement: number | null;
  // Chaine figee au moment de CETTE fournee (ajoutee par
  // add_chaine_zone_to_carton_entries.sql) - jamais programme_lignes.chaine
  // (un seul champ partage par ligne, ecrase a chaque changement de chaine -
  // bug reel corrige, voir le commentaire sur updateLigneZoneChaineAction).
  // Repli sur chaineByLigneId (l'ancien champ partage) uniquement pour les
  // fournees saisies avant cette migration, qui n'ont pas ce champ.
  chaine: string | null;
};

// Meme motif que CartonEntryTempsRow/fetchCartonEntriesTemps, pour la
// fournee Emballage (production_emballage_entries) - jamais inclus avant
// dans le cout reel, alors que ses journaliers sont un vrai cout au meme
// titre que Fabrication/Conditionnement (bug reel signale : "pour
// l'emballage tu n'as pas calcule").
export type EmballageEntryTempsRow = {
  programme_ligne_id: number;
  code: string;
  date_jour: string;
  emballage_temps_demarrer: string | null;
  emballage_temps_arret: string | null;
  nb_journaliers_emballage: number | null;
};

export async function fetchEmballageEntriesTemps(ligneIds?: number[]): Promise<EmballageEntryTempsRow[]> {
  if (ligneIds && ligneIds.length === 0) return [];

  const rows: EmballageEntryTempsRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    let query = supabaseServer
      .from("production_emballage_entries")
      .select("programme_ligne_id, code, date_jour, emballage_temps_demarrer, emballage_temps_arret, nb_journaliers_emballage");
    if (ligneIds) {
      query = query.in("programme_ligne_id", ligneIds);
    }
    const { data, error } = await query.order("id").range(from, from + pageSize - 1);

    if (error) break;
    const chunk = (data ?? []) as EmballageEntryTempsRow[];
    rows.push(...chunk);
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

export async function fetchProgrammeLignesForArticle(articleId: number): Promise<ProgrammeLigneRow[]> {
  const rows: ProgrammeLigneRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("programme_lignes")
      .select("id, chaine")
      .eq("article_id", articleId)
      .eq("exclu_rapports", false)
      .range(from, from + pageSize - 1);

    if (error) break;
    const chunk = (data ?? []) as ProgrammeLigneRow[];
    rows.push(...chunk);
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

async function fetchRecettesPfLignes(articlePfId: number): Promise<RecetteLigneRow[]> {
  const rows: RecetteLigneRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("recettes_pf")
      .select("article_pf_id, article_mp_id, quantite")
      .eq("article_pf_id", articlePfId)
      .range(from, from + pageSize - 1);

    if (error) break;
    const chunk = (data ?? []) as RecetteLigneRow[];
    rows.push(...chunk);
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

// ligneIds omis : les rapports de toute l'usine (liste Cout Reel).
export async function fetchRapportsCout(ligneIds?: number[]): Promise<RapportCoutRow[]> {
  if (ligneIds && ligneIds.length === 0) return [];

  const rows: RapportCoutRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    let query = supabaseServer
      .from("production_rapports")
      .select(
        "programme_ligne_id, code, machine, temps_debut_preparation, temps_vidange, nb_journaliers_fabrication, date_fabrication_conditionnement, qt_vrac_recupere, code_vrac_recupere"
      );
    if (ligneIds) query = query.in("programme_ligne_id", ligneIds);
    const { data, error } = await query.order("id").range(from, from + pageSize - 1);

    if (error) break;
    const chunk = (data ?? []) as RapportCoutRow[];
    rows.push(...chunk);
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

// ligneIds optionnel : omis pour une portee GLOBALE (toute l'usine, utilise
// par le partage des machines Energie qui doit voir toutes les fournees du
// jour, pas seulement celles de l'article en cours de calcul).
export async function fetchCartonEntriesTemps(
  ligneIds?: number[],
  dateRange?: { from: string; toExclusive: string }
): Promise<CartonEntryTempsRow[]> {
  if (ligneIds && ligneIds.length === 0) return [];

  const rows: CartonEntryTempsRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    let query = supabaseServer
      .from("production_carton_entries")
      .select("programme_ligne_id, code, date_jour, temps_demarage_lot, temps_arret_batch, nb_journaliers_conditionnement, chaine");
    if (ligneIds) {
      query = query.in("programme_ligne_id", ligneIds);
    }
    // Appel "global usine" (sans ligneIds, voir activeMachinesByEnergieAndDate)
    // limite a la periode utile de l'article demande quand fournie - sans
    // ca, calculer le cout reel d'UN SEUL article rapatriait l'historique
    // COMPLET de production_carton_entries de toute l'usine a chaque fois
    // (bug reel confirme : 30+ sec de chargement).
    if (dateRange) {
      query = query.gte("date_jour", dateRange.from).lt("date_jour", dateRange.toExclusive);
    }
    const { data, error } = await query.order("id").range(from, from + pageSize - 1);

    if (error) break;
    const chunk = (data ?? []) as CartonEntryTempsRow[];
    rows.push(...chunk);
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

// Cout REEL trace (production_mp_reserve, jamais une estimation FEFO sur une
// recette theorique) pour chaque code de la periode, a un stage precis
// (pesage = matiere du vrac fabrique, salle_conditionnement = matiere de
// conditionnement) - demande explicite : Cout Reel affichait un cout
// FEFO/recette theorique qui pouvait diverger fortement du vrai cout trace
// (cas reel AA4251 : vrac FEFO 3 351 450 FCFA affiche, alors que le vrai
// trace par code vaut 4 950 000 FCFA - BASE BEAUTY PINK/LANETTE SX/ACIDE
// CITRIQUE ont tous un prix connu sur le lot reellement reserve). Chaque
// code sans trace disponible (systeme trop ancien) reste a la charge de
// l'appelant, qui doit se rabattre sur l'estimation FEFO pour SA seule
// quantite, jamais inventer un chiffre pour la partie tracee.
export async function fetchCoutReelTraceParStage(
  entries: { programme_ligne_id: number; code: string; quantite: number }[],
  stage: "pesage" | "salle_conditionnement"
): Promise<{ coutTotal: number; quantiteTracee: number; quantiteNonTracee: number; certainesSansPrix: boolean }> {
  const quantiteParCode = new Map<string, number>();
  for (const e of entries) {
    const key = `${e.programme_ligne_id}::${e.code}`;
    quantiteParCode.set(key, (quantiteParCode.get(key) ?? 0) + Number(e.quantite ?? 0));
  }

  const codesDemandes = [...quantiteParCode.keys()].map((key) => {
    const [ligneIdStr, code] = key.split("::");
    return { programmeLigneId: Number(ligneIdStr), code };
  });
  const infosByKey = await fetchCoutsReelsDepuisReservationBatch(codesDemandes, stage);

  let coutTotal = 0;
  let quantiteTracee = 0;
  let certainesSansPrix = false;

  for (const [key, quantite] of quantiteParCode.entries()) {
    const info = infosByKey.get(key);
    if (!info || info.lotsUtilises.length === 0) continue;

    coutTotal += info.coutFcfa;
    quantiteTracee += quantite;
    if (info.lignesSansPrix.length > 0) certainesSansPrix = true;
  }

  const quantiteTotale = [...quantiteParCode.values()].reduce((sum, q) => sum + q, 0);
  return {
    coutTotal,
    quantiteTracee,
    quantiteNonTracee: Math.max(0, quantiteTotale - quantiteTracee),
    certainesSansPrix,
  };
}

export async function fetchArticle(articleId: number): Promise<ArticleRow | null> {
  const { data } = await supabaseServer
    .from("articles")
    .select(
      "id, nom_article, nature, vrac_article_id, vrac_quantite_recette, quantite_recette_base, contenance, piece_par_carton, prix_vente"
    )
    .eq("id", articleId)
    .maybeSingle();
  return data as ArticleRow | null;
}

// Meme calcul (ratios) que la carte "Prix de revient" de
// recette-conditionnement/[id]/page.tsx, mais retourne les RATIOS par
// carton plutot qu'un total pour le lot theorique - ce module les multiplie
// ensuite par la quantite REELLEMENT produite sur la periode, pas par
// quantite_recette_base.
//
// quantiteReelleTotale (optionnel) : quantite reellement produite sur la
// periode - met a l'echelle les lignes de recette AVANT de resoudre le cout
// FEFO Depot B (comme fetchCoutVracParKg), pour que le tirage sur les lots
// reflete la VRAIE quantite consommee sur toute la periode plutot que juste
// la base theorique.
export async function fetchRatiosConditionnement(article: ArticleRow, quantiteReelleTotale?: number) {
  const lignesConditionnement = await fetchRecettesPfLignes(article.id);
  const quantiteBase = article.quantite_recette_base;
  const ratio =
    quantiteReelleTotale !== undefined && quantiteBase && quantiteBase > 0
      ? quantiteReelleTotale / quantiteBase
      : 1;
  const lignesEchelle = lignesConditionnement.map((l) => ({ ...l, quantite: l.quantite * ratio }));

  const coutsMp = await fetchCoutsReelsMpDepotB(
    lignesEchelle.map((l) => ({ articleMpId: l.article_mp_id, quantite: l.quantite }))
  );
  const { coutTotal: coutConditionnementLot, lignesSansPrix: lignesSansPrixConditionnement } = computeRecetteCost(
    lignesEchelle,
    coutsMp
  );

  const quantiteUtilisee = quantiteReelleTotale ?? quantiteBase ?? 0;
  const coutConditionnementParCarton = quantiteUtilisee > 0 ? coutConditionnementLot / quantiteUtilisee : null;

  const qtVracAuto =
    article.contenance && article.piece_par_carton
      ? round((quantiteBase || 1) * article.piece_par_carton * article.contenance, 3)
      : null;
  const qtVracNecessaire = article.vrac_quantite_recette ?? qtVracAuto;
  const qtVracParCarton = quantiteBase && quantiteBase > 0 && qtVracNecessaire ? qtVracNecessaire / quantiteBase : null;

  return {
    coutConditionnementParCarton,
    qtVracParCarton,
    lignesSansPrixConditionnement: lignesSansPrixConditionnement.length > 0,
  };
}

export async function fetchMachinesCout(): Promise<MachineRow[]> {
  const { data } = await supabaseServer
    .from("machines")
    .select("id, nom, type, consommation_electrique_kw, consommation_gaz_litres_heure, consommation_gasoil_litres_heure, energie_machine_ids");
  return (data ?? []) as MachineRow[];
}

export async function fetchPrixMoisMap(mois: string[]): Promise<Map<string, PrixMoisRow>> {
  const map = new Map<string, PrixMoisRow>();
  if (mois.length === 0) return map;

  const annees = [...new Set(mois.map((m) => Number(m.slice(0, 4))))];
  const { data } = await supabaseServer
    .from("prix_carburant")
    .select("annee, mois, prix_kwh, prix_heure_journalier, prix_gaz, prix_gasoil, prix_essence")
    .in("annee", annees);

  for (const row of (data ?? []) as PrixMoisRow[]) {
    map.set(`${row.annee}-${String(row.mois).padStart(2, "0")}`, row);
  }
  return map;
}

type ProgrammeLigneChaineRow = { id: number; chaine: string | null };

export async function fetchAllProgrammeLignesChaine(): Promise<ProgrammeLigneChaineRow[]> {
  const rows: ProgrammeLigneChaineRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("programme_lignes")
      .select("id, chaine")
      .range(from, from + pageSize - 1);

    if (error) break;
    const chunk = (data ?? []) as ProgrammeLigneChaineRow[];
    rows.push(...chunk);
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

export type RapportEnergieRow = {
  programme_ligne_id: number;
  machine: string | null;
  temps_debut_preparation: string | null;
  temps_vidange: string | null;
  date_fabrication_conditionnement: string | null;
};

// Meme table que fetchRapportsCout mais SANS filtre sur un article - une
// machine Energie (groupe electrogene...) alimente plusieurs machines a la
// fois, donc "combien de machines actives ce jour-la" doit compter TOUTES
// les machines de l'usine ce jour-la, pas seulement celles de l'article en
// cours de calcul.
export async function fetchAllRapportsForEnergie(dateRange?: { from: string; toExclusive: string }): Promise<RapportEnergieRow[]> {
  const rows: RapportEnergieRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    let query = supabaseServer
      .from("production_rapports")
      .select("programme_ligne_id, machine, temps_debut_preparation, temps_vidange, date_fabrication_conditionnement");
    // Meme raison que fetchCartonEntriesTemps : limite l'historique complet
    // de l'usine a la periode utile de l'article demande quand fournie.
    if (dateRange) {
      query = query.gte("date_fabrication_conditionnement", dateRange.from).lt("date_fabrication_conditionnement", dateRange.toExclusive);
    }
    const { data, error } = await query.range(from, from + pageSize - 1);

    if (error) break;
    const chunk = (data ?? []) as RapportEnergieRow[];
    rows.push(...chunk);
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

export type ChargeUsineRow = {
  annee: number;
  mois: number;
  electricite_plastique: number | null;
  electricite_cosmetique: number | null;
  gaz: number | null;
  gasoil_plastique: number | null;
  gasoil_cosmetique: number | null;
  essence: number | null;
  salaire_embauche: number | null;
  salaire_cadre: number | null;
  depense_usine: number | null;
};

export async function fetchChargesUsineMap(mois: string[]): Promise<Map<string, ChargeUsineRow>> {
  const map = new Map<string, ChargeUsineRow>();
  if (mois.length === 0) return map;

  const annees = [...new Set(mois.map((m) => Number(m.slice(0, 4))))];
  const { data } = await supabaseServer
    .from("charges_usine")
    .select(
      "annee, mois, electricite_plastique, electricite_cosmetique, gaz, gasoil_plastique, gasoil_cosmetique, essence, salaire_embauche, salaire_cadre, depense_usine"
    )
    .in("annee", annees);

  for (const row of (data ?? []) as ChargeUsineRow[]) {
    map.set(`${row.annee}-${String(row.mois).padStart(2, "0")}`, row);
  }
  return map;
}
