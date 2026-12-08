// Chiffres mensuels des indicateurs PR4 tires de la production : cartons, capacite machines, balance matiere, temps
// d'arret et dechets.
import { supabaseServer } from "@/lib/supabase-server";
import { hhmmDiffMinutes } from "@/lib/suivi-tirage-time";
import {
  fetchAllCartonEntries,
  fetchAllCodeTermineRows,
  fetchAllEmballageEntries,
  fetchAllProgrammeLignes,
  fetchAllVracEntries,
  fetchArticleKgFactorsByIds,
} from "../../../../production/suivi/data";
import { groupCartonEntriesByLigne } from "../../../../production/suivi/calcul";
import { fetchDechetsByLigneCode, fetchPoidsReelByLigneCode } from "../../../../production/rapport/lectures";
import { CHAMPS_ARRET } from "@/lib/arrets";
import { calculerBasesBalance, cartonEnKg, etapesBalance } from "@/lib/balance-matiere";
import { cartonParCode, clesCodesTermines, ligneOwnCodes } from "@/lib/repartition-par-code";

// ---------------------------------------------------------------------
// Indicateurs 1 & 2 : carton fabrique / carton commande par mois - meme
// agregation (non filtree par statut Termine) que Rapport Carton Mensuel,
// pour que le mois en cours refete la production REELLE deja sortie, pas
// seulement les codes deja cloture. Demande explicite de l'utilisateur :
// l'ancien filtre "codes Termines uniquement" faisait paraitre le mois en
// cours tres en dessous de la realite (ex. 26439 affiche vs 50958 reels en
// septembre, la difference etant tout le carton deja fabrique sur des codes
// pas encore marques Termine).
// ---------------------------------------------------------------------
export async function fetchCartonMonthly(): Promise<Map<string, { commande: number; fabrique: number }>> {
  const [{ rows: lignes }, cartonEntries] = await Promise.all([
    fetchAllProgrammeLignes(),
    fetchAllCartonEntries(),
  ]);

  const cartonByLigne = groupCartonEntriesByLigne(cartonEntries);
  const lignesWithLot = lignes.filter((ligne) => ligne.numero_lot);
  const byMonth = new Map<string, { commande: number; fabrique: number }>();

  for (const ligne of lignesWithLot) {
    const mois = (ligne.date_jour || "").slice(0, 7);
    if (mois.length !== 7) continue;

    const { codes, demandeParCode: cartonDemandeByCode, fabriqueParCode: cartonFabriqueByCode } = cartonParCode(
      ligne,
      (cartonByLigne.get(ligne.id) ?? []) as { code: string; quantite: number }[]
    );

    const current = byMonth.get(mois) ?? { commande: 0, fabrique: 0 };
    for (const code of codes) {
      const demande = cartonDemandeByCode.get(code) ?? 0;
      const fabrique = cartonFabriqueByCode.get(code) ?? 0;
      if (demande <= 0 && fabrique <= 0) continue;

      current.commande += demande;
      current.fabrique += fabrique;
    }
    byMonth.set(mois, current);
  }

  return byMonth;
}

// ---------------------------------------------------------------------
// Indicateur 3 : capacite machines Conditionnement uniquement (carte
// "Capacite Conditionnement" du Rapport Capacite Machines, pas la capacite
// globale toutes machines) - PAR MOIS : pour chaque jour ou un programme
// existe (programme_lignes.date_jour), quelle proportion des machines
// Conditionnement a tourne ce jour-la, puis moyenne de ces % journaliers
// sur le mois - un jour sans aucun programme (weekend, ferie) n'entre pas
// dans la moyenne. Meme calcul que app/production/rapport/machines-capacite
// (duplique volontairement, voir note en tete de fichier), historise pour
// tous les mois au lieu d'un instantane limite au mois en cours.
// ---------------------------------------------------------------------
function normalizeMachine(value: string | null | undefined) {
  return (value || "").trim().toLowerCase();
}

export async function fetchCapaciteMonthly(): Promise<Map<string, number>> {
  const { data: machinesData } = await supabaseServer.from("machines").select("id, nom, type");
  const machines = (machinesData ?? []) as { id: number; nom: string; type: string | null }[];
  // Une par MACHINE (ligne), jamais dedupliquee par nom normalise - plusieurs
  // machines distinctes partagent parfois le meme nom (ex: "chaine 1" existe
  // sur 3 zones differentes), chacune doit compter separement au denominateur,
  // exactement comme Rapport Capacite Machines. Un Set de noms ici avait fait
  // tomber le denominateur de 41 a 28 machines - bug reel confirme (26% vs
  // 42% pour la meme periode).
  const conditionnementMachines = machines.filter((m) => normalizeMachine(m.type) === "conditionnement");
  if (conditionnementMachines.length === 0) return new Map();

  const lignes: { chaine: string | null; date_jour: string | null }[] = [];
  let from = 0;
  const pageSize = 1000;
  while (true) {
    const { data, error } = await supabaseServer
      .from("programme_lignes")
      .select("chaine, date_jour")
      .eq("exclu_rapports", false)
      .not("date_jour", "is", null)
      .range(from, from + pageSize - 1);
    if (error) break;
    const chunk = (data ?? []) as { chaine: string | null; date_jour: string | null }[];
    lignes.push(...chunk);
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  // Jours ou un programme existe - N'IMPORTE QUELLE ligne, pas seulement
  // celles avec une chaine renseignee (une ligne Fabrication sans chaine
  // compte quand meme comme "jour travaille") - meme critere que Rapport
  // Capacite Machines, sinon un jour sans AUCUNE ligne a chaine (mais avec
  // de la Fabrication) etait exclu de la moyenne au lieu de compter comme
  // 0% Conditionnement ce jour-la, ce qui gonflait la moyenne a tort (bug
  // reel signale par l'utilisateur : ecart avec Rapport Capacite Machines
  // sur le meme mois).
  const joursAvecProgramme = new Set(lignes.map((l) => l.date_jour).filter((d): d is string => Boolean(d)));

  // Chaines actives distinctes par jour (date_jour).
  const activeChainesByDay = new Map<string, Set<string>>();
  for (const ligne of lignes) {
    const chaine = normalizeMachine(ligne.chaine);
    const day = ligne.date_jour;
    if (!chaine || !day) continue;
    const set = activeChainesByDay.get(day) ?? new Set<string>();
    set.add(chaine);
    activeChainesByDay.set(day, set);
  }

  // % journalier -> regroupe par mois -> moyenne.
  const dailyPctByMonth = new Map<string, number[]>();
  for (const day of joursAvecProgramme) {
    const mois = day.slice(0, 7);
    if (mois.length !== 7) continue;
    const activeChaines = activeChainesByDay.get(day) ?? new Set<string>();
    const activeCount = conditionnementMachines.filter((m) => activeChaines.has(normalizeMachine(m.nom))).length;
    const pct = (activeCount / conditionnementMachines.length) * 100;
    const list = dailyPctByMonth.get(mois) ?? [];
    list.push(pct);
    dailyPctByMonth.set(mois, list);
  }

  const byMonth = new Map<string, number>();
  for (const [mois, pcts] of dailyPctByMonth.entries()) {
    byMonth.set(mois, pcts.reduce((sum, p) => sum + p, 0) / pcts.length);
  }
  return byMonth;
}

// ---------------------------------------------------------------------
// Indicateur 7 : balance matiere - vrac commande vs carton fabrique
// converti en kg ("vrac tire"), par mois - meme calcul que les KPI
// globaux du Rapport Balance Matiere (lib/balance-matiere.ts), limite comme eux
// aux codes termines.
// ---------------------------------------------------------------------
export async function fetchBalanceMatiereMonthly(): Promise<Map<string, { vracCommande: number; cartonFabriqueKg: number }>> {
  const [{ rows: lignes }, vracEntries, cartonEntries, emballageEntries] = await Promise.all([
    fetchAllProgrammeLignes(),
    fetchAllVracEntries(),
    fetchAllCartonEntries(),
    fetchAllEmballageEntries(),
  ]);

  const articleFactors = await fetchArticleKgFactorsByIds(lignes.map((ligne) => ligne.article_id));
  const poidsReelByKey = await fetchPoidsReelByLigneCode(lignes.map((ligne) => ligne.id));
  // Codes marques "Fin programme" a la main (meme source que le Rapport Balance Matiere)
  const codeTermineRows = await fetchAllCodeTermineRows(lignes.map((ligne) => ligne.id));
  const terminatedCodes = clesCodesTermines(codeTermineRows);

  const lignesWithLot = lignes.filter((ligne) => ligne.numero_lot);
  const baseByKey = calculerBasesBalance(lignesWithLot, {
    vrac: vracEntries,
    carton: cartonEntries,
    emballage: emballageEntries,
  });

  const byMonth = new Map<string, { vracCommande: number; cartonFabriqueKg: number }>();
  // Memes lignes, dans le meme ordre et avec les memes repetitions que le Rapport Balance Matiere
  // (un code liste 2 fois dans numero_lot donne 2 lignes dans le rapport) : le total du mois est
  // ainsi exactement celui des KPI du rapport.
  const basesDuRapport = lignesWithLot.flatMap((ligne) =>
    ligneOwnCodes(ligne).flatMap((code) => {
      const base = baseByKey.get(`${ligne.id}::${code}`);
      return base ? [base] : [];
    })
  );
  for (const base of basesDuRapport) {
    const mois = (base.ligne.date_jour || "").slice(0, 7);
    if (mois.length !== 7) continue;

    if (base.vracDemande <= 0 && base.vracFabrique <= 0 && base.cartonFabrique <= 0) continue;

    // Uniquement les codes dont le vrac, le carton ET l'emballage sont termines (naturellement
    // ou via "Fin programme") - EXACTEMENT comme les KPI du Rapport Balance Matiere. Avec les
    // codes pas finis, le vrac commande etait compte sans que le carton ait ete tire, ce qui
    // donnait un ecart de plusieurs % (ex. 6,1 % au lieu de 0,22 % en septembre 2026).
    const { vracOk, cartonOk, emballageOk } = etapesBalance(base, terminatedCodes);
    if (!(vracOk && cartonOk && emballageOk)) continue;

    const cartonFabriqueKg = cartonEnKg(base, articleFactors, poidsReelByKey) ?? 0;

    const current = byMonth.get(mois) ?? { vracCommande: 0, cartonFabriqueKg: 0 };
    current.vracCommande += base.vracDemande;
    current.cartonFabriqueKg += cartonFabriqueKg;
    byMonth.set(mois, current);
  }

  return byMonth;
}

// ---------------------------------------------------------------------
// Indicateur 8 : taux d'arret globale - meme logique que Rapport Temps
// d'Arret.
// ---------------------------------------------------------------------
type CartonEntryArretRow = { date_jour: string | null; temps_demarage_lot: string | null; temps_arret_batch: string | null } & Record<
  (typeof CHAMPS_ARRET)[number],
  number | null
>;

// Lu depuis production_carton_entries (une ligne PAR FOURNEE), PAS depuis
// programme_lignes + production_rapports - ce dernier ne garde qu'une seule
// ligne par code, ECRASEE a chaque nouvelle fournee de conditionnement, donc
// les temps d'arret des fournees precedentes y disparaissent silencieusement
// (meme bug reel que Rapport Temps d'Arret, voir
// app/production/rapport/temps-arret/page.tsx - corrige ici a l'identique).
export async function fetchTempsArretMonthly(): Promise<Map<string, { arret: number; travail: number }>> {
  const select = `date_jour,temps_demarage_lot,temps_arret_batch,${CHAMPS_ARRET.join(",")}`;

  const rows: CartonEntryArretRow[] = [];
  let from = 0;
  const pageSize = 1000;
  while (true) {
    const { data, error } = await supabaseServer
      .from("production_carton_entries")
      .select(select)
      .range(from, from + pageSize - 1);
    if (error) break;
    const chunk = (data as unknown as CartonEntryArretRow[] | null) ?? [];
    rows.push(...chunk);
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  const byMonth = new Map<string, { arret: number; travail: number }>();
  for (const row of rows) {
    const mois = (row.date_jour || "").slice(0, 7);
    if (mois.length !== 7) continue;

    const arretMinutes = CHAMPS_ARRET.reduce((sum, field) => sum + Math.round(Number(row[field] ?? 0)), 0);
    const planifieMinutes = hhmmDiffMinutes(row.temps_demarage_lot, row.temps_arret_batch);
    const travailMinutes = planifieMinutes + arretMinutes;

    const current = byMonth.get(mois) ?? { arret: 0, travail: 0 };
    current.arret += arretMinutes;
    current.travail += travailMinutes;
    byMonth.set(mois, current);
  }

  return byMonth;
}

// ---------------------------------------------------------------------
// Indicateur 10 : dechets globale - carton reellement fabrique (pas
// filtre par statut Termine, meme raison que fetchCartonMonthly ci-dessus).
// ---------------------------------------------------------------------
export async function fetchDechetsMonthly(): Promise<Map<string, { pieces: number; dechet: number }>> {
  const [{ rows: lignes }, cartonEntries] = await Promise.all([fetchAllProgrammeLignes(), fetchAllCartonEntries()]);
  const articleFactors = await fetchArticleKgFactorsByIds(lignes.map((ligne) => ligne.article_id));
  const dechetByKey = await fetchDechetsByLigneCode(lignes.map((ligne) => ligne.id), false);
  const cartonByLigne = groupCartonEntriesByLigne(cartonEntries);
  const lignesWithLot = lignes.filter((ligne) => ligne.numero_lot);

  const byMonth = new Map<string, { pieces: number; dechet: number }>();
  for (const ligne of lignesWithLot) {
    const mois = (ligne.date_jour || "").slice(0, 7);
    if (mois.length !== 7) continue;

    const { codes, fabriqueParCode: cartonFabriqueByCode } = cartonParCode(
      ligne,
      (cartonByLigne.get(ligne.id) ?? []) as { code: string; quantite: number }[]
    );
    const factor = ligne.article_id ? articleFactors.get(ligne.article_id) : undefined;
    const pieceParCarton = factor?.pieceParCarton ?? null;

    for (const code of codes) {
      const cartonFabrique = cartonFabriqueByCode.get(code) ?? 0;

      const pieces = pieceParCarton !== null && pieceParCarton > 0 ? cartonFabrique * pieceParCarton : 0;
      const dechet = dechetByKey.get(`${ligne.id}::${code}`)?.pieces ?? 0;
      if (pieces <= 0 && dechet <= 0) continue;

      const current = byMonth.get(mois) ?? { pieces: 0, dechet: 0 };
      current.pieces += pieces;
      current.dechet += dechet;
      byMonth.set(mois, current);
    }
  }

  return byMonth;
}
