import { lireCartonEntreeProductionParMois } from "@/lib/carton-entree-production";
import { cartonAutomatiquePourMois } from "@/app/charges/carton";
import {
  fetchBalanceMatiereMonthly,
  fetchCapaciteMonthly,
  fetchCartonMonthly,
  fetchDechetsMonthly,
  fetchTempsArretMonthly,
} from "./sources-production";
import {
  fetchDelaiLivraisonMonthly,
  fetchFormationMonthly,
  fetchHeuresSupMonthly,
  fetchManuelByMonth,
  fetchPrixCartonMonthly,
  fetchTestLaboMonthly,
} from "./sources-autres";

// PR4 - Indicateurs Cosmetique : reprend le fichier Excel de suivi ISO
// "Objectif et INDICATEUR PR4 cosmetique.xlsx" (sheet "CALCULE INDICATEUR"),
// formules confirmees une par une avec l'utilisateur. Les 9 indicateurs
// automatisables sont calcules depuis les donnees deja suivies dans l'ERP :
// la production dans sources-production.ts, le reste dans sources-autres.ts.
//
// 4 indicateurs restent hors perimetre pour l'instant (aucune donnee
// source dans l'ERP, l'utilisateur doit encore definir la saisie) : taux
// d'heures supplementaires, taux suivi formation, taux de reclamation
// produit non conforme, respect du delai de livraison.

export const MOIS_NOMS = [
  "Janvier", "Fevrier", "Mars", "Avril", "Mai", "Juin",
  "Juillet", "Aout", "Septembre", "Octobre", "Novembre", "Decembre",
];

export function moisLabel(moisKey: string) {
  const [year, month] = moisKey.split("-");
  const index = Number(month) - 1;
  return `${MOIS_NOMS[index] ?? month} ${year}`;
}

export function fmt(value: number | null, decimals = 0) {
  if (value === null || value === undefined || Number.isNaN(value)) return "-";
  return value.toLocaleString("fr-FR", { maximumFractionDigits: decimals, minimumFractionDigits: decimals });
}

// Minutes -> heures (1 decimale) : le temps d'arret / de travail des indicateurs s'affiche en heures
export function fmtHeures(minutes: number | null) {
  if (minutes === null || minutes === undefined || Number.isNaN(minutes)) return "-";
  return fmt(minutes / 60, 1);
}

export function fmtPct(value: number | null, decimals = 1) {
  if (value === null || value === undefined || Number.isNaN(value)) return "-";
  return `${value.toLocaleString("fr-FR", { maximumFractionDigits: decimals, minimumFractionDigits: decimals })}%`;
}

// ---------------------------------------------------------------------
// Chiffres du tableau "Indicateurs PR4" : lectures de toutes les sources + calcul mois par mois (avec repli sur
// la saisie manuelle). Partage par la page PR4 - Indicateurs et par la diapositive "Indicateur" des trimestres.
// ---------------------------------------------------------------------
export async function chargerMoisPr4() {
  const currentMoisKey = new Date().toISOString().slice(0, 7);

  const [
    cartonMonthly,
    testLaboMonthly,
    balanceMonthly,
    arretMonthly,
    dechetsMonthly,
    delaiMonthly,
    capaciteMonthly,
    formationMonthly,
    heuresSupMonthly,
    manuel,
  ] = await Promise.all([
    fetchCartonMonthly(),
    fetchTestLaboMonthly(),
    fetchBalanceMatiereMonthly(),
    fetchTempsArretMonthly(),
    fetchDechetsMonthly(),
    fetchDelaiLivraisonMonthly(),
    fetchCapaciteMonthly(),
    fetchFormationMonthly(),
    fetchHeuresSupMonthly(),
    fetchManuelByMonth(),
  ]);

  // Nb carton du prix carton : a partir de septembre 2026, les cartons entres au Depot A par Entree
  // Production ce mois-la (meme chiffre que Charges Usine / Graphe cout carton, voir
  // app/charges/carton.ts). Avant septembre 2026 rien ne change (valeurs saisies a la main ci-dessous).
  const cartonFabriqueOnlyByMonth = new Map<string, number>(
    [...cartonMonthly.entries()].map(([key, value]) => [key, value.fabrique])
  );
  const cartonEntreeProduction = await lireCartonEntreeProductionParMois().catch(() => new Map<string, number>());
  for (const key of [...cartonFabriqueOnlyByMonth.keys(), ...cartonEntreeProduction.keys()]) {
    const [annee, mois] = key.split("-").map(Number);
    if (!cartonAutomatiquePourMois(annee, mois)) continue;
    const nbCarton = cartonEntreeProduction.get(key) ?? 0;
    if (nbCarton > 0) cartonFabriqueOnlyByMonth.set(key, nbCarton);
    else cartonFabriqueOnlyByMonth.delete(key);
  }
  const prixCartonMonthly = await fetchPrixCartonMonthly(cartonFabriqueOnlyByMonth);

  const allMonthKeys = new Set<string>([
    ...cartonMonthly.keys(),
    ...testLaboMonthly.keys(),
    ...balanceMonthly.keys(),
    ...arretMonthly.keys(),
    ...dechetsMonthly.keys(),
    ...delaiMonthly.keys(),
    ...prixCartonMonthly.keys(),
    ...capaciteMonthly.keys(),
    ...formationMonthly.keys(),
    ...heuresSupMonthly.keys(),
    ...manuel.byMonth.keys(),
    currentMoisKey,
  ]);

  const monthRows = [...allMonthKeys]
    .sort((a, b) => b.localeCompare(a))
    .map((mois) => {
      const hasCartonAuto = cartonMonthly.has(mois);
      const hasTestLaboAuto = testLaboMonthly.has(mois);
      const hasBalanceAuto = balanceMonthly.has(mois);
      const hasArretAuto = arretMonthly.has(mois);
      const hasDechetsAuto = dechetsMonthly.has(mois);
      const hasPrixCartonAuto = prixCartonMonthly.has(mois);
      const hasDelaiAuto = delaiMonthly.has(mois);
      const hasCapaciteAuto = capaciteMonthly.has(mois);
      const hasHeuresSupAuto = heuresSupMonthly.has(mois);
      const manuelRow = manuel.byMonth.get(mois) ?? null;

      const carton = hasCartonAuto
        ? cartonMonthly.get(mois)!
        : { commande: manuelRow?.carton_commande ?? 0, fabrique: manuelRow?.carton_fabrique ?? 0 };
      const testLabo = hasTestLaboAuto
        ? testLaboMonthly.get(mois)!
        : {
            total: manuelRow?.test_labo_preparations ?? 0,
            aDetruire: manuelRow?.test_labo_a_detruire ?? 0,
            sousDerogation: manuelRow?.test_labo_sous_derogation ?? 0,
          };
      const balance = hasBalanceAuto
        ? balanceMonthly.get(mois)!
        : { vracCommande: manuelRow?.vrac_fabrique_kg ?? 0, cartonFabriqueKg: manuelRow?.carton_fabrique_kg ?? 0 };
      const arret = hasArretAuto
        ? arretMonthly.get(mois)!
        : { arret: manuelRow?.arret_minutes ?? 0, travail: manuelRow?.travail_minutes ?? 0 };
      const dechets = hasDechetsAuto
        ? dechetsMonthly.get(mois)!
        : { pieces: manuelRow?.pieces_fabriquees ?? 0, dechet: manuelRow?.dechet_pieces ?? 0 };
      const prixCarton = hasPrixCartonAuto ? prixCartonMonthly.get(mois)! : manuelRow?.prix_carton ?? null;
      const capacite = hasCapaciteAuto ? capaciteMonthly.get(mois)! : manuelRow?.capacite_pct ?? null;

      const hasFormationAuto = formationMonthly.has(mois);

      const isManuel = {
        carton: !hasCartonAuto && Boolean(manuelRow),
        testLabo: !hasTestLaboAuto && Boolean(manuelRow),
        balance: !hasBalanceAuto && Boolean(manuelRow),
        arret: !hasArretAuto && Boolean(manuelRow),
        dechets: !hasDechetsAuto && Boolean(manuelRow),
        prixCarton: !hasPrixCartonAuto && manuelRow?.prix_carton != null,
        capacite: !hasCapaciteAuto && manuelRow?.capacite_pct != null,
        delai: !hasDelaiAuto && Boolean(manuelRow),
        formation: !hasFormationAuto && Boolean(manuelRow),
        heuresSup: !hasHeuresSupAuto && manuelRow?.heures_supplementaires_pct != null,
      };

      const pctProgramme = carton.commande > 0 ? (carton.fabrique / carton.commande) * 100 : null;
      const pctADetruire = testLabo.total > 0 ? (testLabo.aDetruire / testLabo.total) * 100 : null;
      const pctSousDerogation = testLabo.total > 0 ? (testLabo.sousDerogation / testLabo.total) * 100 : null;
      // Ecart en % du vrac commande : + quand le carton tire (en kg) depasse le vrac commande
      const pctEcart =
        balance.vracCommande > 0 ? ((balance.cartonFabriqueKg - balance.vracCommande) / balance.vracCommande) * 100 : null;
      const pctArret = arret.travail > 0 ? (arret.arret / arret.travail) * 100 : null;
      const pctDechets = dechets.pieces + dechets.dechet > 0 ? (dechets.dechet / (dechets.pieces + dechets.dechet)) * 100 : null;

      // Indicateurs 11/12 : aucune donnee automatique dans l'ERP pour
      // l'instant - purement saisis a la main (l'utilisateur les reprend
      // directement de son fichier Excel). Le denominateur de l'indicateur
      // 11 (qt fabriquee) reutilise les pieces deja calculees pour
      // l'indicateur 10, pour ne pas redemander le meme chiffre 2 fois.
      // Indicateur 4 : lu depuis Rapport Heures Sup (voir
      // fetchHeuresSupMonthly), repli sur la saisie manuelle pour les mois
      // sans aucune fournee/heure sup manuelle trouvee.
      const heuresSupplementairesPct = hasHeuresSupAuto
        ? heuresSupMonthly.get(mois)!
        : manuelRow?.heures_supplementaires_pct ?? null;
      // Indicateur 9 : lu depuis le plan de formation (voir
      // fetchFormationMonthly) - repli sur la saisie manuelle uniquement
      // pour les mois sans aucune formation planifiee dans le plan.
      const formationMois = hasFormationAuto ? formationMonthly.get(mois)! : null;
      const formationAFaire = hasFormationAuto ? formationMois!.aFaire : manuelRow?.formation_a_faire ?? 0;
      const formationRealisee = hasFormationAuto ? formationMois!.realisee : manuelRow?.formation_realisee ?? 0;
      // Rien a faire ce mois-la = rien a rattraper -> 100%, pas "-".
      const pctFormation = formationAFaire > 0 ? (formationRealisee / formationAFaire) * 100 : 100;
      const qtRetourneeNc = manuelRow?.qt_retournee_nc ?? 0;
      const pctReclamationNc = dechets.pieces > 0 ? (qtRetourneeNc / dechets.pieces) * 100 : null;
      const delaiAuto = hasDelaiAuto ? delaiMonthly.get(mois)! : null;
      const qtCommandeLivraison = hasDelaiAuto ? delaiAuto!.commande : manuelRow?.qt_commande_livraison ?? 0;
      const qtLivreeATemps = hasDelaiAuto
        ? delaiAuto!.commande - delaiAuto!.depasse
        : manuelRow?.qt_livree_a_temps ?? 0;
      const qtDepasseLivraison = hasDelaiAuto
        ? delaiAuto!.depasse
        : Math.max(0, (manuelRow?.qt_commande_livraison ?? 0) - (manuelRow?.qt_livree_a_temps ?? 0));
      const pctLivraison = qtCommandeLivraison > 0 ? (qtLivreeATemps / qtCommandeLivraison) * 100 : null;

      return {
        mois,
        moisLabel: moisLabel(mois),
        isManuel,
        cartonFabrique: carton.fabrique,
        cartonCommande: carton.commande,
        pctProgramme,
        pctProgrammeLabel: fmtPct(pctProgramme),
        capacite,
        capaciteLabel: fmtPct(capacite, 0),
        preparations: testLabo.total,
        aDetruireCount: testLabo.aDetruire,
        pctADetruire,
        pctADetruireLabel: fmtPct(pctADetruire),
        sousDerogationCount: testLabo.sousDerogation,
        pctSousDerogation,
        pctSousDerogationLabel: fmtPct(pctSousDerogation),
        vracFabriqueKg: balance.vracCommande,
        vracFabriqueKgLabel: fmt(balance.vracCommande),
        cartonFabriqueKgBalance: balance.cartonFabriqueKg,
        cartonFabriqueKgLabel: fmt(balance.cartonFabriqueKg),
        pctEcart,
        // Balance matiere : 2 decimales et signe (+ = carton tire superieur au vrac commande)
        pctEcartLabel: pctEcart !== null && pctEcart > 0 ? `+${fmtPct(pctEcart, 2)}` : fmtPct(pctEcart, 2),
        arretMinutes: arret.arret,
        travailMinutes: arret.travail,
        pctArret,
        pctArretLabel: fmtPct(pctArret),
        pieces: dechets.pieces,
        piecesLabel: fmt(dechets.pieces),
        dechet: dechets.dechet,
        dechetLabel: fmt(dechets.dechet),
        pctDechets,
        pctDechetsLabel: fmtPct(pctDechets),
        prixCarton,
        prixCartonLabel: fmt(prixCarton, 1),
        heuresSupplementairesPct,
        heuresSupplementairesLabel: fmtPct(heuresSupplementairesPct),
        formationAFaire,
        formationRealisee,
        pctFormation,
        pctFormationLabel: fmtPct(pctFormation),
        qtRetourneeNc,
        pctReclamationNc,
        pctReclamationNcLabel: fmtPct(pctReclamationNc),
        qtCommandeLivraison,
        qtLivreeATemps,
        qtDepasseLivraison,
        pctLivraison,
        pctLivraisonLabel: fmtPct(pctLivraison),
      };
    })
    // Un mois sans aucune donnee sur aucun indicateur (juste ajoute pour le
    // mois en cours par defaut) ne merite pas sa propre ligne.
    .filter(
      (row) =>
        row.mois === currentMoisKey ||
        row.cartonFabrique > 0 ||
        row.cartonCommande > 0 ||
        row.preparations > 0 ||
        row.vracFabriqueKg > 0 ||
        row.arretMinutes > 0 ||
        row.pieces > 0 ||
        row.prixCarton !== null
    );

  return { monthRows, manuel, currentMoisKey };
}

export type MoisPr4 = Awaited<ReturnType<typeof chargerMoisPr4>>["monthRows"][number];
