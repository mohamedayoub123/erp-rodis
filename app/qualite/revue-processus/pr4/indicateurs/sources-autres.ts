// Chiffres mensuels des indicateurs PR4 hors production : test labo, prix du carton, delai de livraison, formation,
// heures supplementaires et saisie manuelle.
import { supabaseServer } from "@/lib/supabase-server";
import { fetchBlocsHeuresSup, regrouperParChaineJour } from "@/lib/heures-supplementaires";
import type { ManuelRow } from "./fields";

// ---------------------------------------------------------------------
// Indicateurs 5 & 6 : Test Labo - preparations totales / a detruire /
// sous derogation par mois - meme logique que Rapport Test Labo.
// ---------------------------------------------------------------------
type TestLaboRow = {
  programme_ligne_id: number;
  code: string;
  disposition_qualite: string | null;
  sous_derogation: boolean | null;
  date_saisie_test_labo: string | null;
  date_prise_echantillon: string | null;
};

export async function fetchTestLaboMonthly(): Promise<Map<string, { total: number; aDetruire: number; sousDerogation: number }>> {
  const rowsRaw: TestLaboRow[] = [];
  let from = 0;
  const pageSize = 1000;
  while (true) {
    const { data, error } = await supabaseServer
      .from("production_rapports")
      .select(
        "programme_ligne_id, code, disposition_qualite, sous_derogation, date_saisie_test_labo, date_prise_echantillon"
      )
      .not("utilisateur_test_labo", "is", null)
      .range(from, from + pageSize - 1);
    if (error) break;
    const chunk = (data ?? []) as TestLaboRow[];
    rowsRaw.push(...chunk);
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  // Un meme numero de lot (code) peut se retrouver sur plusieurs
  // programme_ligne_id (redispatche vers une autre machine/chaine...) -
  // c'est physiquement le meme lot, jamais 2 preparations distinctes. Meme
  // regle que Rapport Test Labo (app/qualite/rapport/page.tsx) : garde la
  // saisie la plus recente par code.
  const latestByCode = new Map<string, TestLaboRow>();
  for (const r of rowsRaw) {
    const current = latestByCode.get(r.code);
    if (!current || (r.date_saisie_test_labo || "") > (current.date_saisie_test_labo || "")) {
      latestByCode.set(r.code, r);
    }
  }
  const rows = [...latestByCode.values()];

  const ligneIds = [...new Set(rows.map((r) => r.programme_ligne_id))];
  const dateByLigne = new Map<number, string>();
  for (let i = 0; i < ligneIds.length; i += 1000) {
    const chunk = ligneIds.slice(i, i + 1000);
    const { data } = await supabaseServer.from("programme_lignes").select("id, date_jour").in("id", chunk);
    for (const row of (data ?? []) as { id: number; date_jour: string | null }[]) {
      if (row.date_jour) dateByLigne.set(row.id, row.date_jour);
    }
  }

  const byMonth = new Map<string, { total: number; aDetruire: number; sousDerogation: number }>();
  for (const row of rows) {
    // Priorite a la date de prise d'echantillon (saisie reelle du labo) sur
    // la date programmee, meme ordre que Rapport Test Labo - sans ca,
    // les codes dont l'echantillon a ete pris un autre mois que la date de
    // programme atterrissaient dans le mauvais mois ici (bug reel signale
    // par l'utilisateur : 468/117 affiches ici vs 499/131 sur Rapport Test
    // Labo pour le meme mois).
    const date =
      row.date_prise_echantillon ||
      dateByLigne.get(row.programme_ligne_id) ||
      (row.date_saisie_test_labo ? row.date_saisie_test_labo.slice(0, 10) : "");
    const mois = date.slice(0, 7);
    if (mois.length !== 7) continue;

    const current = byMonth.get(mois) ?? { total: 0, aDetruire: 0, sousDerogation: 0 };
    current.total += 1;
    const isADetruire = row.disposition_qualite === "a_detruire";
    const isSousDerogation = !isADetruire && (row.disposition_qualite === "a_recuperer" || Boolean(row.sous_derogation));
    if (isADetruire) current.aDetruire += 1;
    if (isSousDerogation) current.sousDerogation += 1;
    byMonth.set(mois, current);
  }

  return byMonth;
}

// ---------------------------------------------------------------------
// Indicateur 13 : prix de revient 1 carton (journalier cosmetique +
// energie cosmetique) - meme formule que Graphe Cout par Carton.
// ---------------------------------------------------------------------
type ChargeCoutRow = {
  annee: number;
  mois: number;
  electricite_cosmetique: number | null;
  gasoil_cosmetique: number | null;
  salaire_journalier_cosmetique: number | null;
};
type PrixCarburantRow = { annee: number; mois: number; prix_gasoil: number | null };

export async function fetchPrixCartonMonthly(cartonFabriqueByMonth: Map<string, number>): Promise<Map<string, number>> {
  const [{ data: chargesData }, { data: prixData }] = await Promise.all([
    supabaseServer.from("charges_usine").select("annee, mois, electricite_cosmetique, gasoil_cosmetique, salaire_journalier_cosmetique"),
    supabaseServer.from("prix_carburant").select("annee, mois, prix_gasoil"),
  ]);
  const charges = (chargesData ?? []) as ChargeCoutRow[];
  const prix = (prixData ?? []) as PrixCarburantRow[];
  const prixByKey = new Map(prix.map((p) => [`${p.annee}-${p.mois}`, p]));

  const result = new Map<string, number>();
  for (const charge of charges) {
    const moisKey = `${charge.annee}-${String(charge.mois).padStart(2, "0")}`;
    const nbCarton = cartonFabriqueByMonth.get(moisKey) ?? 0;
    if (nbCarton <= 0) continue;

    const p = prixByKey.get(`${charge.annee}-${charge.mois}`);
    const gasoilCosmetiqueCout = p?.prix_gasoil != null ? Number(charge.gasoil_cosmetique ?? 0) * p.prix_gasoil : 0;
    const numerateur =
      Number(charge.salaire_journalier_cosmetique ?? 0) + Number(charge.electricite_cosmetique ?? 0) + gasoilCosmetiqueCout;
    result.set(moisKey, numerateur / nbCarton);
  }
  return result;
}

// ---------------------------------------------------------------------
// Indicateur 12 : respect du delai de livraison - meme logique que
// Rapport "Delai commande -> pret" (app/stock/rapport/delai-commandes),
// dupliquee volontairement (meme convention que Rapport Balance Matiere
// vis-a-vis de Rapport Ecarts). Commande = toutes les commandes ce mois-la
// sauf statut STAND ; depasse = celles dont le delai entree-en-cours -> pret
// en stock (ou aujourd'hui si pas encore pret) depasse 10 jours.
// ---------------------------------------------------------------------
const DELAI_LIMITE_JOURS = 10;

type DelaiCommandeRow = {
  statut: string | null;
  commentaire: string | null;
  created_at: string | null;
};

function extractStatusDateToken(commentaire: string | null | undefined, statusKey: string) {
  if (!commentaire) return "";
  const parts = commentaire.split("|").map((part) => part.trim());
  const token = parts.find((part) => part.startsWith(`STATUT_DATE_${statusKey}:`));
  return token ? token.replace(`STATUT_DATE_${statusKey}:`, "").trim() : "";
}

function extractPretStockDateToken(commentaire: string | null | undefined) {
  if (!commentaire) return "";
  const parts = commentaire.split("|").map((part) => part.trim());
  if (!parts.includes("PRET_STOCK:oui")) return "";
  const token = parts.find((part) => part.startsWith("PRET_STOCK_DATE:"));
  return token ? token.replace("PRET_STOCK_DATE:", "").trim() : "";
}

// Meme encodage que DATE_TRANSITION_ dans app/commandes/actions.ts - repli
// quand une commande saute directement de Stand vers BL transforme/Livree
// sans jamais avoir eu de STATUT_DATE_EN_COURS explicite : le temps passe
// en Stand ne doit pas compter dans le delai (meme regle que Rapport Delai
// Commande / Statistique livraison).
function extractTransitionDateToken(commentaire: string | null | undefined, transitionKey: string) {
  if (!commentaire) return "";
  const parts = commentaire.split("|").map((part) => part.trim());
  const token = parts.find((part) => part.startsWith(`DATE_TRANSITION_${transitionKey}:`));
  return token ? token.replace(`DATE_TRANSITION_${transitionKey}:`, "").trim() : "";
}

// Meme regroupement que statutBucket dans Rapport Delai Commande : les
// statuts "techniques" (FIFO_PARTIEL/FIFO_CALCULE/SAISIE_WEB) comptent
// comme "En cours" - sinon ces commandes disparaissaient du calcul.
function statutBucket(value: string | null | undefined) {
  const v = (value || "").toUpperCase();
  return v === "STAND" || v === "BL_TRANSFORME" || v === "LIVREE" ? v : "EN_COURS";
}

function daysBetweenDates(fromValue: string, toValue: string) {
  const fromDate = new Date(`${fromValue.slice(0, 10)}T00:00:00`);
  const toDate = new Date(`${toValue.slice(0, 10)}T00:00:00`);
  return Math.round((toDate.getTime() - fromDate.getTime()) / 86400000);
}

// ---------------------------------------------------------------------
// Indicateur 9 : Taux suivi formation - lit directement le plan de
// formation (app/qualite/revue-processus/pr4/formation, table
// pr4_formation_plan) au lieu d'une saisie manuelle mensuelle repetee :
// pour un mois donne, "a faire" = nombre de formations planifiees ce
// mois-la (m{n}_planifie = true), "realisee" = celles qui ont deja une
// date de realisation (m{n}_date rempli). Sans donnee de planification
// (aucune formation planifiee ce mois), pas de repli manuel - 0 planifie
// = 0 a faire, ce qui donne 100% plus bas (rien a rattraper).
// ---------------------------------------------------------------------
type FormationPlanRow = { annee: number } & Record<`m${number}_planifie`, boolean | null> &
  Record<`m${number}_date`, string | null>;

export async function fetchFormationMonthly(): Promise<Map<string, { aFaire: number; realisee: number }>> {
  const monthCols = Array.from({ length: 12 }, (_, i) => `m${i + 1}_planifie, m${i + 1}_date`).join(", ");
  const rows: FormationPlanRow[] = [];
  let from = 0;
  const pageSize = 1000;
  while (true) {
    const { data, error } = await supabaseServer
      .from("pr4_formation_plan")
      .select(`annee, ${monthCols}`)
      .range(from, from + pageSize - 1);
    if (error) break;
    const chunk = (data ?? []) as unknown as FormationPlanRow[];
    rows.push(...chunk);
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  const byMonth = new Map<string, { aFaire: number; realisee: number }>();
  for (const row of rows) {
    for (let n = 1; n <= 12; n++) {
      const planifie = Boolean(row[`m${n}_planifie`]);
      if (!planifie) continue;
      const mois = `${row.annee}-${String(n).padStart(2, "0")}`;
      const current = byMonth.get(mois) ?? { aFaire: 0, realisee: 0 };
      current.aFaire += 1;
      if (row[`m${n}_date`]) current.realisee += 1;
      byMonth.set(mois, current);
    }
  }
  return byMonth;
}

// Indicateur "% heures supplementaires" : meme moteur que Rapport Heures
// Sup (lib/heures-supplementaires.ts), demande explicite pour que les 2
// restent coherents - sup+jour sup rapporte au total d'heures (normales +
// sup + jour sup) de TOUTES les fournees (Fabrication/Conditionnement/
// Emballage) + Heures Sup Manuel du mois, sur tout l'historique.
//
// Doit passer par regrouperParChaineJour (dedup meme equipe/meme jour sur
// plusieurs codes) ET ponderer par nbPersonnes (vraies heures-personnes),
// exactement comme Rapport Heures Sup calcule ses propres totaux - sans ces
// 2 etapes le % sortait 2x plus bas que le rapport de reference (bug reel
// signale par l'utilisateur : 3.1% affiche ici vs 6.7% sur Rapport Heures
// Sup pour le meme mois).
export async function fetchHeuresSupMonthly(): Promise<Map<string, number>> {
  const todayIso = new Date().toISOString().slice(0, 10);
  const blocs = await fetchBlocsHeuresSup({ dateFrom: "2000-01-01", dateTo: todayIso });
  const joursAgg = regrouperParChaineJour(blocs);

  const parMois = new Map<string, { normales: number; sup: number; joursSup: number }>();
  for (const j of joursAgg) {
    const mois = j.dateJour.slice(0, 7);
    const current = parMois.get(mois) ?? { normales: 0, sup: 0, joursSup: 0 };
    current.normales += j.nbPersonnes * j.normalesMinutes;
    current.sup += j.nbPersonnes * j.supMinutes;
    current.joursSup += j.nbPersonnes * j.joursSupMinutes;
    parMois.set(mois, current);
  }

  const result = new Map<string, number>();
  for (const [mois, totals] of parMois) {
    const total = totals.normales + totals.sup + totals.joursSup;
    if (total > 0) result.set(mois, ((totals.sup + totals.joursSup) / total) * 100);
  }
  return result;
}

export async function fetchDelaiLivraisonMonthly(): Promise<Map<string, { commande: number; depasse: number }>> {
  const rows: DelaiCommandeRow[] = [];
  let from = 0;
  const pageSize = 1000;
  while (true) {
    const { data, error } = await supabaseServer
      .from("commandes")
      .select("statut, commentaire, created_at")
      .range(from, from + pageSize - 1);
    if (error) break;
    const chunk = (data ?? []) as DelaiCommandeRow[];
    rows.push(...chunk);
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const byMonth = new Map<string, { commande: number; depasse: number }>();

  for (const row of rows) {
    const bucket = statutBucket(row.statut);
    if (bucket === "STAND") continue;

    const mois = (row.created_at || "").slice(0, 7);
    if (mois.length !== 7) continue;

    const current = byMonth.get(mois) ?? { commande: 0, depasse: 0 };
    current.commande += 1;

    // Meme ordre de priorite que Rapport Delai Commande : STATUT_DATE_EN_COURS,
    // sinon la date de sortie du Stand (le temps EN Stand ne compte pas),
    // sinon la date de creation en dernier recours.
    const dateEnCours =
      extractStatusDateToken(row.commentaire, "EN_COURS") ||
      extractTransitionDateToken(row.commentaire, "STAND_ENCOURS") ||
      (row.created_at || "").slice(0, 10);
    const datePret = extractPretStockDateToken(row.commentaire);
    const referenceFin = datePret || todayIso;

    if (dateEnCours && daysBetweenDates(dateEnCours, referenceFin) > DELAI_LIMITE_JOURS) {
      current.depasse += 1;
    }

    byMonth.set(mois, current);
  }

  return byMonth;
}

// ---------------------------------------------------------------------
// Saisie manuelle (mois anciens du fichier Excel, sans donnee automatique
// dans l'ERP) - repli uniquement quand la source automatique n'a AUCUNE
// donnee pour ce mois (pas juste une valeur a 0, qui peut etre reelle).
// ---------------------------------------------------------------------
export async function fetchManuelByMonth(): Promise<{ rows: ManuelRow[]; byMonth: Map<string, ManuelRow> }> {
  const { data, error } = await supabaseServer
    .from("pr4_indicateurs_manuel")
    .select(
      "id, annee, mois, utilisateur, carton_commande, carton_fabrique, capacite_pct, test_labo_preparations, test_labo_a_detruire, test_labo_sous_derogation, vrac_fabrique_kg, carton_fabrique_kg, arret_minutes, travail_minutes, pieces_fabriquees, dechet_pieces, prix_carton, heures_supplementaires_pct, formation_a_faire, formation_realisee, qt_retournee_nc, qt_commande_livraison, qt_livree_a_temps"
    )
    .order("annee", { ascending: false })
    .order("mois", { ascending: false });

  if (error) return { rows: [], byMonth: new Map() };
  const rows = (data ?? []) as unknown as ManuelRow[];
  const byMonth = new Map<string, ManuelRow>();
  for (const row of rows) {
    byMonth.set(`${row.annee}-${String(row.mois).padStart(2, "0")}`, row);
  }
  return { rows, byMonth };
}
