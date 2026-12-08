// Indicateurs PR4 : le tableau des indicateurs et leurs moyennes par trimestre.

import { MANUEL_FIELDS } from "./fields";
import { fmt, fmtHeures, fmtPct, type chargerMoisPr4 } from "./calculs";

export function preparerIndicateurs({
  monthRows,
  currentMoisKey,
}: {
  monthRows: Awaited<ReturnType<typeof chargerMoisPr4>>["monthRows"];
  currentMoisKey: string;
}) {
  // Valeurs ACTUELLEMENT affichees (auto ou deja manuel) par mois, pour
  // pre-remplir le formulaire "Saisir un mois ancien" au lieu de le montrer
  // vide - demande explicite : voir ce qui a deja ete calcule pour pouvoir
  // le garder tel quel ou le corriger, plutot que de saisir a l'aveugle.
  const computedByMonth: Record<string, Partial<Record<(typeof MANUEL_FIELDS)[number]["key"], number>>> = {};
  for (const row of monthRows) {
    computedByMonth[row.mois] = {
      carton_commande: row.cartonCommande,
      carton_fabrique: row.cartonFabrique,
      capacite_pct: row.capacite ?? undefined,
      test_labo_preparations: row.preparations,
      test_labo_a_detruire: row.aDetruireCount,
      test_labo_sous_derogation: row.sousDerogationCount,
      vrac_fabrique_kg: row.vracFabriqueKg,
      carton_fabrique_kg: row.cartonFabriqueKgBalance,
      arret_minutes: row.arretMinutes,
      travail_minutes: row.travailMinutes,
      pieces_fabriquees: row.pieces,
      dechet_pieces: row.dechet,
      prix_carton: row.prixCarton ?? undefined,
      heures_supplementaires_pct: row.heuresSupplementairesPct ?? undefined,
      formation_a_faire: row.formationAFaire,
      formation_realisee: row.formationRealisee,
      qt_retournee_nc: row.qtRetourneeNc,
      qt_commande_livraison: row.qtCommandeLivraison,
      qt_livree_a_temps: row.qtLivreeATemps,
    };
  }

  // Meme mise en forme que le fichier Excel : indicateurs en ligne (avec
  // #/cible/methode empiles en sous-lignes numerateur-denominateur-%), mois
  // en colonne du plus recent au plus ancien (aout 2026 en premier) - meme
  // sens que monthRows lui-meme et que la Vue trimestrielle plus bas.
  type MonthRow = (typeof monthRows)[number];

  type ManuelKey = keyof MonthRow["isManuel"];

  const INDICATEUR_ROWS: {
    numero: string;
    label: string;
    cible: string;
    rowBg: string;
    rowBgSolid: string;
    manuelKey?: ManuelKey;
    // Valeur numerique "phare" de l'indicateur (derniere sous-ligne) et si
    // elle se formate en % - utilise par la Vue trimestrielle plus bas pour
    // moyenner sur 3 mois sans dependre des chaines deja formatees.
    headlineValue: (r: MonthRow) => number | null;
    isPercent: boolean;
    subRows: { label: string; getValue: (r: MonthRow) => string }[];
  }[] = [
    {
      numero: "1",
      label: "Evolution production par rapport a N-1",
      cible: "-",
      rowBg: "bg-blue-50/60",
      rowBgSolid: "bg-blue-50",
      manuelKey: "carton",
      headlineValue: (r) => r.cartonFabrique,
      isPercent: false,
      subRows: [{ label: "Totale carton fabrique", getValue: (r) => fmt(r.cartonFabrique) }],
    },
    {
      numero: "2",
      label: "Ordre de production acheves dans les temps",
      cible: "98%",
      rowBg: "bg-orange-50/60",
      rowBgSolid: "bg-orange-50",
      headlineValue: (r) => r.pctProgramme,
      isPercent: true,
      subRows: [
        { label: "Totale programme donne par carton", getValue: (r) => fmt(r.cartonCommande) },
        { label: "% fabrique par rapport a programme", getValue: (r) => r.pctProgrammeLabel },
      ],
    },
    {
      numero: "3",
      label: "Taux d'utilisation moyen capacite de production",
      cible: "-",
      rowBg: "bg-teal-50/60",
      rowBgSolid: "bg-teal-50",
      manuelKey: "capacite",
      headlineValue: (r) => r.capacite,
      isPercent: true,
      subRows: [{ label: "% capacite machines conditionnement", getValue: (r) => r.capaciteLabel }],
    },
    {
      numero: "4",
      label: "Taux d'heures supplementaires par personne",
      cible: "2%",
      rowBg: "bg-amber-50/60",
      rowBgSolid: "bg-amber-50",
      manuelKey: "heuresSup",
      headlineValue: (r) => r.heuresSupplementairesPct,
      isPercent: true,
      subRows: [{ label: "% heure supplementaire", getValue: (r) => r.heuresSupplementairesLabel }],
    },
    {
      numero: "5",
      label: "Taux de fabrication non-conforme",
      cible: "< 0,5%",
      rowBg: "bg-pink-50/60",
      rowBgSolid: "bg-pink-50",
      manuelKey: "testLabo",
      headlineValue: (r) => r.pctADetruire,
      isPercent: true,
      subRows: [
        { label: "Totale preparation", getValue: (r) => fmt(r.preparations) },
        { label: "Totale preparation non conforme (a detruire)", getValue: (r) => fmt(r.aDetruireCount) },
        { label: "% de non conforme", getValue: (r) => r.pctADetruireLabel },
      ],
    },
    {
      numero: "6",
      label: "Taux de derogation",
      cible: "< 10%",
      rowBg: "bg-lime-50/60",
      rowBgSolid: "bg-lime-50",
      manuelKey: "testLabo",
      headlineValue: (r) => r.pctSousDerogation,
      isPercent: true,
      subRows: [
        { label: "Totale preparation", getValue: (r) => fmt(r.preparations) },
        { label: "Totale preparation en derogation", getValue: (r) => fmt(r.sousDerogationCount) },
        { label: "% de derogation", getValue: (r) => r.pctSousDerogationLabel },
      ],
    },
    {
      numero: "7",
      label: "Balance matiere",
      cible: "-0,5% < X < +0,5%",
      rowBg: "bg-purple-50/60",
      rowBgSolid: "bg-purple-50",
      manuelKey: "balance",
      headlineValue: (r) => r.pctEcart,
      isPercent: true,
      subRows: [
        { label: "Totale vrac commande (kg)", getValue: (r) => r.vracFabriqueKgLabel },
        { label: "Carton fabrique converti (kg)", getValue: (r) => r.cartonFabriqueKgLabel },
        { label: "% d'ecart (tire - commande)", getValue: (r) => r.pctEcartLabel },
      ],
    },
    {
      numero: "8",
      label: "Taux d'arret globale",
      cible: "< 5%",
      rowBg: "bg-blue-50/60",
      rowBgSolid: "bg-blue-50",
      manuelKey: "arret",
      headlineValue: (r) => r.pctArret,
      isPercent: true,
      subRows: [
        { label: "Temps d'arret (h)", getValue: (r) => fmtHeures(r.arretMinutes) },
        { label: "Temps de travail (h)", getValue: (r) => fmtHeures(r.travailMinutes) },
        { label: "% de perte en temps", getValue: (r) => r.pctArretLabel },
      ],
    },
    {
      numero: "9",
      label: "Taux suivi formation",
      cible: "90%",
      rowBg: "bg-orange-50/60",
      rowBgSolid: "bg-orange-50",
      headlineValue: (r) => r.pctFormation,
      isPercent: true,
      subRows: [
        { label: "Nb formation a faire", getValue: (r) => fmt(r.formationAFaire) },
        { label: "Nb formation realisee", getValue: (r) => fmt(r.formationRealisee) },
        { label: "% formation realisee", getValue: (r) => r.pctFormationLabel },
      ],
    },
    {
      numero: "10",
      label: "Taux dechets globale",
      cible: "< 1%",
      rowBg: "bg-teal-50/60",
      rowBgSolid: "bg-teal-50",
      manuelKey: "dechets",
      headlineValue: (r) => r.pctDechets,
      isPercent: true,
      subRows: [
        { label: "Totale production (pieces)", getValue: (r) => r.piecesLabel },
        { label: "Totale dechet (pieces)", getValue: (r) => r.dechetLabel },
        { label: "% de dechet", getValue: (r) => r.pctDechetsLabel },
      ],
    },
    {
      numero: "11",
      label: "Taux de reclamation produit non conforme / prod",
      cible: "< 0,2%",
      rowBg: "bg-amber-50/60",
      rowBgSolid: "bg-amber-50",
      headlineValue: (r) => r.pctReclamationNc,
      isPercent: true,
      subRows: [
        { label: "Qt retournee", getValue: (r) => fmt(r.qtRetourneeNc) },
        { label: "Qt fabriquee (pieces)", getValue: (r) => r.piecesLabel },
        { label: "% de retour NC", getValue: (r) => r.pctReclamationNcLabel },
      ],
    },
    {
      numero: "12",
      label: "Respect du delai de livraison",
      cible: "90%",
      rowBg: "bg-pink-50/60",
      rowBgSolid: "bg-pink-50",
      manuelKey: "delai",
      headlineValue: (r) => r.pctLivraison,
      isPercent: true,
      subRows: [
        { label: "Qt commande", getValue: (r) => fmt(r.qtCommandeLivraison) },
        { label: "Depasse 10 jours", getValue: (r) => fmt(r.qtDepasseLivraison) },
        { label: "% delai respecte", getValue: (r) => r.pctLivraisonLabel },
      ],
    },
    {
      numero: "13",
      label: "Prix de revient 1 carton (journalier cosmetique + energie cosmetique)",
      cible: "-",
      rowBg: "bg-lime-50/60",
      rowBgSolid: "bg-lime-50",
      manuelKey: "prixCarton",
      headlineValue: (r) => r.prixCarton,
      isPercent: false,
      subRows: [{ label: "Cout carton (FCFA)", getValue: (r) => r.prixCartonLabel }],
    },
  ];

  // ---------------------------------------------------------------------
  // Vue trimestrielle (sheet Excel "INDICATEUR 2025") : reprend les memes
  // valeurs phares deja calculees ci-dessus par mois et les regroupe par
  // trimestre (T1 janv-mars, T2 avr-juin, T3 juil-sept, T4 oct-dec) -
  // moyenne des mois disponibles dans le trimestre (les mois sans donnee
  // sont ignores, pas comptes comme 0). L'indicateur 1 (evolution vs N-1)
  // fait exception : demande explicite de comparer le total du trimestre
  // de cette annee au total du MEME trimestre de l'annee precedente (%
  // d'evolution), plutot qu'une simple moyenne sur 3 mois.
  // ---------------------------------------------------------------------
  const monthRowByMois = new Map(monthRows.map((row) => [row.mois, row]));

  type Quarter = { key: string; label: string; annee: number; moisKeys: string[] };

  const quarters: Quarter[] = (() => {
    const annees = [...new Set(monthRows.map((row) => Number(row.mois.slice(0, 4))))].sort((a, b) => a - b);
    const list: Quarter[] = [];
    for (const annee of annees) {
      for (let q = 1; q <= 4; q++) {
        const moisKeys = [1, 2, 3].map((offset) => {
          const m = (q - 1) * 3 + offset;
          return `${annee}-${String(m).padStart(2, "0")}`;
        });
        if (!moisKeys.some((m) => monthRowByMois.has(m))) continue;
        list.push({ key: `${annee}-T${q}`, label: `T${q} ${annee}`, annee, moisKeys });
      }
    }
    return list;
  })();
  const quartersDescending = [...quarters].reverse();

  // Un trimestre ne compte que si son 3eme mois est deja termine (strictement
  // avant le mois en cours) - "123 456 789 101112", pas de chiffre tant que
  // le mois 9 (ou 3/6/12) n'est pas fini normalement, meme si le mois en
  // cours a deja des donnees partielles.
  function isQuarterComplete(quarter: Quarter) {
    return quarter.moisKeys[2] < currentMoisKey;
  }

  function averageOverQuarter(quarter: Quarter, getValue: (r: MonthRow) => number | null) {
    const values = quarter.moisKeys
      .map((m) => monthRowByMois.get(m))
      .filter((r): r is MonthRow => Boolean(r))
      .map((r) => getValue(r))
      .filter((v): v is number => v !== null && v !== undefined && !Number.isNaN(v));
    if (values.length === 0) return null;
    return values.reduce((a, b) => a + b, 0) / values.length;
  }

  function evolutionN1OverQuarter(quarter: Quarter) {
    const totalCourant = quarter.moisKeys.reduce((sum, m) => sum + (monthRowByMois.get(m)?.cartonFabrique ?? 0), 0);
    const moisAnneePrecedente = quarter.moisKeys.map((m) => `${quarter.annee - 1}-${m.slice(5)}`);
    const aDonneeAnneePrecedente = moisAnneePrecedente.some((m) => monthRowByMois.has(m));
    if (!aDonneeAnneePrecedente) return null;
    const totalPrecedent = moisAnneePrecedente.reduce((sum, m) => sum + (monthRowByMois.get(m)?.cartonFabrique ?? 0), 0);
    if (totalPrecedent <= 0) return null;
    return ((totalCourant - totalPrecedent) / totalPrecedent) * 100;
  }

  function quarterValueLabel(indicateur: (typeof INDICATEUR_ROWS)[number], quarter: Quarter) {
    if (!isQuarterComplete(quarter)) return "-";
    const value =
      indicateur.numero === "1" ? evolutionN1OverQuarter(quarter) : averageOverQuarter(quarter, indicateur.headlineValue);
    if (indicateur.numero === "1") return fmtPct(value);
    return indicateur.isPercent ? fmtPct(value) : fmt(value, indicateur.numero === "13" ? 1 : 0);
  }

  return {
    computedByMonth,
    INDICATEUR_ROWS,
    quarters,
    quartersDescending,
    quarterValueLabel,
  };
}
