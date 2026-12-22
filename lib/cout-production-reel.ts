import { supabaseServer } from "@/lib/supabase-server";
import {
  fetchCoutVracParKg,
} from "@/lib/prix-revient";
import { normalizeMachineName } from "@/lib/machine-match";
import {
  hhmmDiffMinutes,
  ddmmHhmmDiffMinutes,
  ddmmHhmmToInterval,
  hhmmToInterval,
} from "@/lib/suivi-tirage-time";
import { fetchAllVracEntries, fetchAllCartonEntries, fetchAllProgrammeLignes } from "@/app/production/suivi/data";
import { round } from "@/lib/arrondi";
import { type LigneIncertaine, type CoutReelPeriode, matchesPeriode, matchesCode, moisDe, nextMonthFirstDay } from "@/lib/cout-reel-periode";
import { fetchArticle, fetchProgrammeLignesForArticle, fetchAllProgrammeLignesChaine, type MachineRow, fetchRapportsCout, fetchCartonEntriesTemps, fetchEmballageEntriesTemps, fetchCoutReelTraceParStage, fetchRatiosConditionnement, fetchAllRapportsForEnergie, fetchPrixMoisMap } from "@/lib/cout-reel-lectures";
import { computeCoutTransfereRecuperation } from "@/lib/cout-reel-recuperation";
import { buildIntervalsByEnergie, computeEnergieShareCout, computeChargeGeneraleParJourCarton, lireChargeGenerale, type MoisCharge } from "@/lib/cout-reel-energie";

// Les morceaux de chaque montant, pour ecrire son calcul sous le chiffre.
export type PartMatiere = {
  // en kg pour un vrac, en cartons pour un produit fini
  quantiteTracee: number;
  coutTrace: number;
  quantiteEstimee: number;
  coutEstime: number | null;
  coutRecupere: number;
  sansPrix: boolean;
};
// heures = heures x nombre de journaliers
export type PartJournaliers = { heures: number; cout: number };
export type MoisChargeGenerale = MoisCharge & { mois: string; cartons: number; cout: number };
export type DetailCalcul = {
  saisies: number;
  premierJour: string | null;
  dernierJour: string | null;
  piecesParCarton: number | null;
  grammesParPiece: number | null;
  prixVenteCarton: number | null;
  vrac: PartMatiere | null;
  conditionnement: PartMatiere | null;
  electricite: {
    courant: number;
    gazGasoil: number;
    partagee: number;
    heuresFabrication: number;
    heuresConditionnement: number;
  };
  journaliers: { fabrication: PartJournaliers; conditionnement: PartJournaliers; emballage: PartJournaliers };
  chargeGenerale: MoisChargeGenerale[];
};

export type CoutReelResult = {
  detailCalcul: DetailCalcul | null;
  articleId: number;
  nomArticle: string;
  nature: "vrac" | "fini";
  quantiteTotaleProduite: number;
  uniteQuantite: "kg" | "carton";
  coutVracReel: number | null;
  coutConditionnementReel: number | null;
  coutElectricite: number;
  coutJournaliers: number;
  coutChargeGenerale: number;
  coutTotal: number;
  coutParCarton: number | null;
  coutParPiece: number | null;
  coutParGramme: number | null;
  prixVenteParGramme: number | null;
  margeParGramme: number | null;
  margeTotale: number | null;
  detailParMois: {
    mois: string;
    quantite: number;
    coutTotal: number;
    coutParGramme: number | null;
    vente: number | null;
    marge: number | null;
  }[];
  lignesIncertaines: LigneIncertaine[];
};

// Quantite reellement produite (cartons), par article fini, sur la periode -
// sert a construire la liste "tous les articles" (page
// /production/rapport/cout-reel) sans avoir a chiffrer inutilement des
// centaines d'articles jamais fabriques sur la periode choisie, et sans
// passer par computeCoutReelArticle (trop lourd - electricite/journaliers/
// charge generale - pour etre appele en boucle sur une liste entiere).
export async function fetchQuantitesProduitesParArticleSurPeriode(
  periode: CoutReelPeriode
): Promise<Map<number, number>> {
  const [{ rows: lignes }, cartonEntries] = await Promise.all([
    fetchAllProgrammeLignes(),
    fetchAllCartonEntries(),
  ]);
  const articleIdByLigneId = new Map(lignes.map((l) => [l.id, l.article_id]));

  const quantitesParArticle = new Map<number, number>();
  for (const entry of cartonEntries) {
    const quantite = Number(entry.quantite ?? 0);
    if (quantite <= 0) continue;
    if (!matchesPeriode(entry.date_jour, periode)) continue;
    const articleId = articleIdByLigneId.get(entry.programme_ligne_id);
    if (!articleId) continue;
    quantitesParArticle.set(articleId, (quantitesParArticle.get(articleId) ?? 0) + quantite);
  }
  return quantitesParArticle;
}

export async function computeCoutReelArticle(
  articleId: number,
  periode: CoutReelPeriode
): Promise<CoutReelResult> {
  // Ces 4 lectures sont totalement independantes (aucune n'a besoin du
  // resultat d'une autre) - parties en parallele plutot qu'en cascade.
  // Mesure reelle : ~500ms par aller-retour reseau, une vingtaine de
  // requetes sequentielles suffisait a elle seule a expliquer 10-12 sec,
  // independamment du nombre de codes historiques de l'article (voir aussi
  // fetchCoutsReelsDepuisReservationBatch plus haut pour le cote "par
  // code").
  const [article, lignesProgramme, machinesResponse, programmeLignesChaineGlobal] = await Promise.all([
    fetchArticle(articleId),
    fetchProgrammeLignesForArticle(articleId),
    supabaseServer
      .from("machines")
      .select(
        "id, nom, type, consommation_electrique_kw, consommation_gaz_litres_heure, consommation_gasoil_litres_heure, energie_machine_ids"
      ),
    fetchAllProgrammeLignesChaine(),
  ]);

  if (!article) {
    throw new Error("Article introuvable.");
  }

  const nature: "vrac" | "fini" = article.nature === "vrac" ? "vrac" : "fini";
  const uniteQuantite: "kg" | "carton" = nature === "vrac" ? "kg" : "carton";
  // Meme donnee que l'ancien resolveVracArticleId(articleId) (nature +
  // vrac_article_id de l'article) - deja rapportee par fetchArticle
  // ci-dessus, jamais besoin d'un aller-retour separe pour relire la meme
  // ligne une 2e fois.
  const vracArticleId: number | null = nature === "vrac" ? articleId : (article.vrac_article_id ?? null);

  const allMachines = (machinesResponse.data ?? []) as MachineRow[];
  const machineByName = new Map(allMachines.map((m) => [normalizeMachineName(m.nom), m]));
  const energieMachineById = new Map(allMachines.map((m) => [m.id, m]));
  const chaineByLigneIdGlobal = new Map(programmeLignesChaineGlobal.map((l) => [l.id, l.chaine]));

  const ligneIds = lignesProgramme.map((l) => l.id);
  const chaineByLigneId = new Map(lignesProgramme.map((l) => [l.id, l.chaine]));

  const lignesIncertaines: LigneIncertaine[] = [];
  const detailParMoisMap = new Map<string, { quantite: number; coutTotal: number }>();

  if (ligneIds.length === 0) {
    return {
      articleId,
      nomArticle: article.nom_article,
      nature,
      quantiteTotaleProduite: 0,
      uniteQuantite,
      coutVracReel: null,
      coutConditionnementReel: null,
      coutElectricite: 0,
      coutJournaliers: 0,
      coutChargeGenerale: 0,
      coutTotal: 0,
      coutParCarton: null,
      coutParPiece: null,
      coutParGramme: null,
      prixVenteParGramme: null,
      margeParGramme: null,
      margeTotale: null,
      detailParMois: [],
      lignesIncertaines: [],
      detailCalcul: null,
    };
  }

  // Quantite reellement produite : vrac fabrique pour un article de nature
  // "vrac", sinon TOUJOURS les cartons du Conditionnement (jamais
  // l'Emballage, decision actee avec l'utilisateur).
  //
  // Ces 4 lectures ne dependent que de ligneIds (deja connu) - jamais l'une
  // de l'autre - parties en parallele (cartonEntriesTemps/emballageEntriesTemps
  // etaient avant fetchees bien plus loin, en sequence, alors qu'elles ne
  // dependent de rien de ce qui se passe entre-temps).
  const [entriesRaw, rapports, cartonEntriesTemps, emballageEntriesTemps] = await Promise.all([
    nature === "vrac" ? fetchAllVracEntries(ligneIds) : fetchAllCartonEntries(ligneIds),
    fetchRapportsCout(ligneIds),
    fetchCartonEntriesTemps(ligneIds),
    fetchEmballageEntriesTemps(ligneIds),
  ]);
  const entries = entriesRaw.filter((e) => matchesPeriode(e.date_jour, periode) && matchesCode(e.code, periode));
  const quantiteTotaleProduite = entries.reduce((sum, e) => sum + Number(e.quantite ?? 0), 0);

  // Rapports des codes qui ont reellement produit sur la periode (memes
  // entrees que ci-dessus) - deplace avant le cout vrac car necessaire pour
  // detecter les recuperations (qt_vrac_recupere/code_vrac_recupere) avant
  // meme de chiffrer le vrac ; reutilise plus bas pour electricite/journaliers.
  const codeKeys = new Set(entries.map((e) => `${e.programme_ligne_id}::${e.code}`));
  const rapportsPertinents = rapports.filter((r) => codeKeys.has(`${r.programme_ligne_id}::${r.code}`));
  // Filtrees ici aussi (electricite/journaliers Conditionnement/Emballage,
  // voir plus bas) - meme motif que rapportsPertinents ci-dessus.
  const cartonEntriesPertinents = cartonEntriesTemps.filter(
    (e) => matchesPeriode(e.date_jour, periode) && matchesCode(e.code, periode)
  );
  const emballageEntriesPertinentes = emballageEntriesTemps.filter(
    (e) => matchesPeriode(e.date_jour, periode) && matchesCode(e.code, periode)
  );

  const moisUtiles = [
    ...new Set([
      ...rapportsPertinents.map((r) => r.date_fabrication_conditionnement).filter((d): d is string => !!d),
      ...cartonEntriesPertinents.map((e) => e.date_jour),
      ...entries.map((e) => e.date_jour),
    ]),
  ].map((d) => moisDe(d));
  // Reduit "toute l'usine, tout l'historique" a "toute l'usine, seulement
  // les mois utiles a CET article" pour les 2 fetch globaux ci-dessous
  // (activeMachinesByEnergieAndDate a besoin de portee usine complete, mais
  // jamais de plus de mois que necessaire) - bug reel confirme : Cout Reel
  // rapatriait l'historique COMPLET de production_rapports/carton_entries a
  // chaque ouverture de page, meme pour un seul article/periode (30+ sec).
  const moisUtilesTries = [...moisUtiles].sort();
  const dateRangeGlobal =
    moisUtilesTries.length > 0
      ? {
          from: `${moisUtilesTries[0]}-01`,
          toExclusive: nextMonthFirstDay(moisUtilesTries[moisUtilesTries.length - 1]),
        }
      : undefined;

  // Les lectures "toute l'usine" (electricite partagee, charge generale) sont
  // les plus longues et ne dependent que de moisUtiles : lancees tout de
  // suite, en meme temps que le cout des matieres ci-dessous, attendues plus bas.
  // Electricite partagee : le diviseur des machines Energie (voir
  // computeEnergieShareCout) a une portee volontairement GLOBALE (toute
  // l'usine, pas juste cet article).
  const lecturesUsine = Promise.all([
    fetchAllRapportsForEnergie(dateRangeGlobal),
    fetchCartonEntriesTemps(undefined, dateRangeGlobal),
    fetchPrixMoisMap(moisUtiles),
    lireChargeGenerale(nature === "fini" ? moisUtiles : [], dateRangeGlobal),
  ]);

  // Cout vrac/conditionnement REEL = ratio de la recette (deja base sur les
  // vrais prix MP moyens ponderes) x quantite REELLEMENT produite - pas la
  // quantite theorique du lot (decision actee avec l'utilisateur). Calcule
  // aussi un cout PAR UNITE (kg ou carton, vrac+conditionnement combines)
  // pour pouvoir l'attribuer au mois de chaque entree reelle dans
  // detailParMois juste apres.
  let coutVracReel: number | null = null;
  let coutConditionnementReel: number | null = null;
  let coutParUnite: number | null = null;
  let partVrac: PartMatiere | null = null;
  let partConditionnement: PartMatiere | null = null;

  const entriesPourTrace = entries.map((e) => ({
    programme_ligne_id: e.programme_ligne_id,
    code: e.code,
    quantite: Number(e.quantite ?? 0),
  }));

  if (nature === "vrac") {
    // trace et recup sont independantes l'une de l'autre - parallelisees.
    const [trace, recup] = await Promise.all([
      fetchCoutReelTraceParStage(entriesPourTrace, "pesage"),
      computeCoutTransfereRecuperation(rapportsPertinents, articleId),
    ]);
    const { qtRecupereTotal, coutTransfereTotal, incertaines: incertainesRecup } = recup;
    lignesIncertaines.push(...incertainesRecup);

    // La partie non tracee (systeme trop ancien, aucune reservation
    // retrouvee) se rabat sur l'estimation FEFO - jamais la partie deja
    // tracee, qui reste au vrai cout retrouve par code.
    const quantiteFraiche = Math.max(0, trace.quantiteNonTracee - qtRecupereTotal);
    const coutVrac = trace.quantiteNonTracee > 0 ? await fetchCoutVracParKg(articleId, quantiteFraiche) : { coutParKg: null };
    const coutVracFallback = coutVrac.coutParKg !== null ? coutVrac.coutParKg * quantiteFraiche : null;

    coutVracReel =
      trace.quantiteTracee > 0 || coutVracFallback !== null || coutTransfereTotal > 0
        ? trace.coutTotal + (coutVracFallback ?? 0) + coutTransfereTotal
        : null;
    coutParUnite = coutVracReel !== null && quantiteTotaleProduite > 0 ? coutVracReel / quantiteTotaleProduite : null;
    partVrac = {
      quantiteTracee: trace.quantiteTracee,
      coutTrace: trace.coutTotal,
      quantiteEstimee: trace.quantiteNonTracee,
      coutEstime: coutVracFallback,
      coutRecupere: coutTransfereTotal,
      sansPrix: trace.certainesSansPrix,
    };
    if (trace.quantiteNonTracee > 0 && coutVrac.coutParKg === null) {
      lignesIncertaines.push({
        ligneId: 0,
        code: "",
        motifs: ["Cout par kg du vrac inconnu pour une partie non tracee (aucun lot MP avec un prix connu pour cette recette)."],
      });
    }
    if (trace.certainesSansPrix) {
      lignesIncertaines.push({ ligneId: 0, code: "", motifs: ["Certaines matieres tracees n'ont pas de prix connu - cout partiel."] });
    }
  } else {
    // traceConditionnement, ratiosConditionnement, traceVracPrecurseur et
    // recupVrac sont 4 lectures mutuellement independantes (aucune n'a
    // besoin du resultat d'une autre) - avant, enchainees une par une en
    // sequence ; parallelisees ici. Les 2 dernieres restent conditionnees a
    // vracArticleId (deja connu, plus besoin de resolveVracArticleId).
    const [traceConditionnement, ratiosConditionnement, traceVracPrecurseur, recupVrac] = await Promise.all([
      fetchCoutReelTraceParStage(entriesPourTrace, "salle_conditionnement"),
      fetchRatiosConditionnement(article, quantiteTotaleProduite),
      vracArticleId ? fetchCoutReelTraceParStage(entriesPourTrace, "pesage") : Promise.resolve(null),
      vracArticleId ? computeCoutTransfereRecuperation(rapportsPertinents, vracArticleId) : Promise.resolve(null),
    ]);
    const { coutConditionnementParCarton, qtVracParCarton, lignesSansPrixConditionnement } = ratiosConditionnement;

    const coutConditionnementFallback =
      traceConditionnement.quantiteNonTracee > 0 && coutConditionnementParCarton !== null
        ? coutConditionnementParCarton * traceConditionnement.quantiteNonTracee
        : null;
    coutConditionnementReel =
      traceConditionnement.quantiteTracee > 0 || coutConditionnementFallback !== null
        ? traceConditionnement.coutTotal + (coutConditionnementFallback ?? 0)
        : null;
    partConditionnement = {
      quantiteTracee: traceConditionnement.quantiteTracee,
      coutTrace: traceConditionnement.coutTotal,
      quantiteEstimee: traceConditionnement.quantiteNonTracee,
      coutEstime: coutConditionnementFallback,
      coutRecupere: 0,
      sansPrix: traceConditionnement.certainesSansPrix || lignesSansPrixConditionnement,
    };
    if (traceConditionnement.quantiteNonTracee > 0 && coutConditionnementParCarton === null) {
      lignesIncertaines.push({
        ligneId: 0,
        code: "",
        motifs: ["Cout de conditionnement inconnu pour une partie non tracee (quantite_recette_base non renseignee)."],
      });
    } else if (lignesSansPrixConditionnement || traceConditionnement.certainesSansPrix) {
      lignesIncertaines.push({
        ligneId: 0,
        code: "",
        motifs: ["Certains articles de conditionnement n'ont pas de prix connu - cout partiel."],
      });
    }

    let coutVracParCarton: number | null = null;
    if (vracArticleId && traceVracPrecurseur && recupVrac) {
      // Vrac recupere reutilise (voir computeCoutTransfereRecuperation) :
      // n'est jamais de la MP neuve pour CE code, deduit de la quantite a
      // chiffrer en frais - son cout (deja paye a la fabrication SOURCE) est
      // transfere tel quel plutot que recalcule.
      const { qtRecupereTotal, coutTransfereTotal, incertaines: incertainesRecup } = recupVrac;
      lignesIncertaines.push(...incertainesRecup);

      // Seule la portion NON tracee (par code) a besoin d'une estimation FEFO
      // - convertie en kg de vrac via le meme ratio theorique que la
      // recette, applique uniquement au nombre de cartons non traces.
      const qtVracFallbackBrute =
        qtVracParCarton !== null ? qtVracParCarton * traceVracPrecurseur.quantiteNonTracee : undefined;
      const qtVracReelleNecessaire =
        qtVracFallbackBrute !== undefined ? Math.max(0, qtVracFallbackBrute - qtRecupereTotal) : undefined;

      const coutVrac =
        traceVracPrecurseur.quantiteNonTracee > 0
          ? await fetchCoutVracParKg(vracArticleId, qtVracReelleNecessaire)
          : { coutParKg: null };
      const coutVracFallback =
        coutVrac.coutParKg !== null && qtVracReelleNecessaire !== undefined
          ? coutVrac.coutParKg * qtVracReelleNecessaire
          : null;
      coutVracReel =
        traceVracPrecurseur.quantiteTracee > 0 || coutVracFallback !== null || coutTransfereTotal > 0
          ? traceVracPrecurseur.coutTotal + (coutVracFallback ?? 0) + coutTransfereTotal
          : null;
      coutVracParCarton =
        coutVracReel !== null && quantiteTotaleProduite > 0 ? coutVracReel / quantiteTotaleProduite : null;
      partVrac = {
        quantiteTracee: traceVracPrecurseur.quantiteTracee,
        coutTrace: traceVracPrecurseur.coutTotal,
        quantiteEstimee: traceVracPrecurseur.quantiteNonTracee,
        coutEstime: coutVracFallback,
        coutRecupere: coutTransfereTotal,
        sansPrix: traceVracPrecurseur.certainesSansPrix,
      };
      if (traceVracPrecurseur.quantiteNonTracee > 0 && (coutVrac.coutParKg === null || qtVracParCarton === null)) {
        lignesIncertaines.push({
          ligneId: 0,
          code: "",
          motifs: ["Cout du vrac utilise inconnu pour une partie non tracee (prix MP ou quantite de vrac necessaire manquants)."],
        });
      }
      if (traceVracPrecurseur.certainesSansPrix) {
        lignesIncertaines.push({ ligneId: 0, code: "", motifs: ["Certaines matieres du vrac tracees n'ont pas de prix connu - cout partiel."] });
      }
    }

    coutParUnite =
      coutConditionnementParCarton !== null || coutVracParCarton !== null
        ? (coutConditionnementParCarton ?? 0) + (coutVracParCarton ?? 0)
        : null;
  }

  for (const entry of entries) {
    const quantite = Number(entry.quantite ?? 0);
    const mois = moisDe(entry.date_jour);
    const current = detailParMoisMap.get(mois) ?? { quantite: 0, coutTotal: 0 };
    current.quantite += quantite;
    current.coutTotal += coutParUnite !== null ? coutParUnite * quantite : 0;
    detailParMoisMap.set(mois, current);
  }

  // Electricite + journaliers : uniquement pour les lots (programme_ligne,
  // code) qui ont reellement produit sur la periode (codeKeys/rapportsPertinents,
  // cartonEntriesPertinents/emballageEntriesPertinentes et allMachines deja
  // calcules tout en haut, en parallele avec le reste).
  const [rapportsEnergie, cartonEntriesEnergieGlobal, prixMoisByKey, lecturesChargeGenerale] = await lecturesUsine;
  const intervalsByEnergie = buildIntervalsByEnergie(
    rapportsEnergie,
    cartonEntriesEnergieGlobal,
    chaineByLigneIdGlobal,
    machineByName
  );

  let coutElectricite = 0;
  let coutJournaliers = 0;
  const partElectricite = { courant: 0, gazGasoil: 0, partagee: 0, heuresFabrication: 0, heuresConditionnement: 0 };
  const partJournaliers = {
    fabrication: { heures: 0, cout: 0 },
    conditionnement: { heures: 0, cout: 0 },
    emballage: { heures: 0, cout: 0 },
  };

  for (const rapport of rapportsPertinents) {
    const anneeRef = rapport.date_fabrication_conditionnement
      ? Number(rapport.date_fabrication_conditionnement.slice(0, 4))
      : new Date().getFullYear();
    const prixMois = rapport.date_fabrication_conditionnement
      ? prixMoisByKey.get(moisDe(rapport.date_fabrication_conditionnement))
      : undefined;
    const motifs: string[] = [];
    let coutRapportCourant = 0;

    // Poste Fabrication (temps "JJ/MM HH:MM" - peut s'etaler sur plusieurs
    // jours). Temps machine = tout l'intervalle Debut preparation -> Vidange
    // (decision actee, y compris l'attente du test labo).
    if (rapport.temps_debut_preparation && rapport.temps_vidange) {
      const minutes = ddmmHhmmDiffMinutes(rapport.temps_debut_preparation, rapport.temps_vidange, anneeRef);
      if (minutes === null) {
        motifs.push("Temps de fabrication invalide.");
      } else {
        const heures = minutes / 60;
        const machine = rapport.machine ? machineByName.get(normalizeMachineName(rapport.machine)) : null;
        if (!machine) {
          motifs.push(`Machine de fabrication "${rapport.machine || "-"}" introuvable.`);
        } else {
          partElectricite.heuresFabrication += heures;
          if (machine.consommation_electrique_kw === null) {
            motifs.push(`Machine de fabrication "${rapport.machine}" sans kW renseigne.`);
          } else if (!prixMois || prixMois.prix_kwh === null) {
            motifs.push("Prix electricite (par kWh) non renseigne pour ce mois.");
          } else {
            const cout = machine.consommation_electrique_kw * heures * prixMois.prix_kwh;
            coutElectricite += cout;
            coutRapportCourant += cout;
            partElectricite.courant += cout;
          }
          // Conso gaz/gasoil PROPRE a la machine (independante d'une machine
          // Energie liee, voir computeEnergieShareCout plus bas).
          if (machine.consommation_gaz_litres_heure !== null && prixMois?.prix_gaz != null) {
            const cout = machine.consommation_gaz_litres_heure * heures * prixMois.prix_gaz;
            coutElectricite += cout;
            coutRapportCourant += cout;
            partElectricite.gazGasoil += cout;
          }
          if (machine.consommation_gasoil_litres_heure !== null && prixMois?.prix_gasoil != null) {
            const cout = machine.consommation_gasoil_litres_heure * heures * prixMois.prix_gasoil;
            coutElectricite += cout;
            coutRapportCourant += cout;
            partElectricite.gazGasoil += cout;
          }
        }

        // Part de machine Energie partagee (voir computeEnergieShareCout) -
        // independante du kW propre de la machine ci-dessus, s'y ajoute.
        const ownIntervalFab = ddmmHhmmToInterval(rapport.temps_debut_preparation, rapport.temps_vidange, anneeRef);
        const energieCoutFab = computeEnergieShareCout(
          machine,
          ownIntervalFab,
          prixMois,
          energieMachineById,
          intervalsByEnergie,
          motifs
        );
        if (energieCoutFab > 0) {
          coutElectricite += energieCoutFab;
          coutRapportCourant += energieCoutFab;
          partElectricite.partagee += energieCoutFab;
        }

        if (rapport.nb_journaliers_fabrication === null) {
          motifs.push("Nombre de journaliers Fabrication non renseigne.");
        } else if (!prixMois || prixMois.prix_heure_journalier === null) {
          motifs.push("Prix de l'heure journaliere non renseigne pour ce mois.");
        } else {
          const cout = rapport.nb_journaliers_fabrication * heures * prixMois.prix_heure_journalier;
          coutJournaliers += cout;
          coutRapportCourant += cout;
          partJournaliers.fabrication.heures += rapport.nb_journaliers_fabrication * heures;
          partJournaliers.fabrication.cout += cout;
        }
      }
    }

    if (motifs.length > 0) {
      lignesIncertaines.push({ ligneId: rapport.programme_ligne_id, code: rapport.code, motifs });
    }

    if (rapport.date_fabrication_conditionnement && coutRapportCourant > 0) {
      const mois = moisDe(rapport.date_fabrication_conditionnement);
      const current = detailParMoisMap.get(mois) ?? { quantite: 0, coutTotal: 0 };
      current.coutTotal += coutRapportCourant;
      detailParMoisMap.set(mois, current);
    }
  }

  // Poste Conditionnement (temps "HH:MM" simple) - une fournee reelle a la
  // fois (production_carton_entries), jamais l'ancien champ partage sur
  // production_rapports (obsolete depuis add_conditionnement_fields_to_carton_entries.sql,
  // voir types CartonEntryTempsRow plus haut). Machine rapprochee via
  // programme_lignes.chaine (pas de champ machine libre pour ce poste).
  for (const entry of cartonEntriesPertinents) {
    if (!entry.temps_demarage_lot || !entry.temps_arret_batch) continue;

    const prixMois = prixMoisByKey.get(moisDe(entry.date_jour));
    const motifs: string[] = [];
    let coutEntreeCourant = 0;

    const minutes = hhmmDiffMinutes(entry.temps_demarage_lot, entry.temps_arret_batch);
    const heures = minutes / 60;
    const chaine = entry.chaine || chaineByLigneId.get(entry.programme_ligne_id);
    const machine = chaine ? machineByName.get(normalizeMachineName(chaine)) : null;
    if (!machine) {
      motifs.push(`Machine de conditionnement "${chaine || "-"}" introuvable.`);
    } else {
      partElectricite.heuresConditionnement += heures;
      if (machine.consommation_electrique_kw === null) {
        motifs.push(`Machine de conditionnement "${chaine}" sans kW renseigne.`);
      } else if (!prixMois || prixMois.prix_kwh === null) {
        motifs.push("Prix electricite (par kWh) non renseigne pour ce mois.");
      } else {
        const cout = machine.consommation_electrique_kw * heures * prixMois.prix_kwh;
        coutElectricite += cout;
        coutEntreeCourant += cout;
        partElectricite.courant += cout;
      }
      // Conso gaz/gasoil PROPRE a la machine (independante d'une machine
      // Energie liee, voir computeEnergieShareCout plus bas).
      if (machine.consommation_gaz_litres_heure !== null && prixMois?.prix_gaz != null) {
        const cout = machine.consommation_gaz_litres_heure * heures * prixMois.prix_gaz;
        coutElectricite += cout;
        coutEntreeCourant += cout;
        partElectricite.gazGasoil += cout;
      }
      if (machine.consommation_gasoil_litres_heure !== null && prixMois?.prix_gasoil != null) {
        const cout = machine.consommation_gasoil_litres_heure * heures * prixMois.prix_gasoil;
        coutElectricite += cout;
        coutEntreeCourant += cout;
        partElectricite.gazGasoil += cout;
      }
    }

    // Part de machine Energie partagee (voir computeEnergieShareCout) -
    // independante du kW propre de la machine ci-dessus, s'y ajoute.
    const ownIntervalCond = hhmmToInterval(entry.date_jour, entry.temps_demarage_lot, entry.temps_arret_batch);
    const energieCoutCond = computeEnergieShareCout(
      machine,
      ownIntervalCond,
      prixMois,
      energieMachineById,
      intervalsByEnergie,
      motifs
    );
    if (energieCoutCond > 0) {
      coutElectricite += energieCoutCond;
      coutEntreeCourant += energieCoutCond;
      partElectricite.partagee += energieCoutCond;
    }

    if (entry.nb_journaliers_conditionnement === null) {
      motifs.push("Nombre de journaliers Conditionnement non renseigne.");
    } else if (!prixMois || prixMois.prix_heure_journalier === null) {
      motifs.push("Prix de l'heure journaliere non renseigne pour ce mois.");
    } else {
      const cout = entry.nb_journaliers_conditionnement * heures * prixMois.prix_heure_journalier;
      coutJournaliers += cout;
      coutEntreeCourant += cout;
      partJournaliers.conditionnement.heures += entry.nb_journaliers_conditionnement * heures;
      partJournaliers.conditionnement.cout += cout;
    }

    if (motifs.length > 0) {
      lignesIncertaines.push({ ligneId: entry.programme_ligne_id, code: entry.code, motifs });
    }

    if (coutEntreeCourant > 0) {
      const mois = moisDe(entry.date_jour);
      const current = detailParMoisMap.get(mois) ?? { quantite: 0, coutTotal: 0 };
      current.coutTotal += coutEntreeCourant;
      detailParMoisMap.set(mois, current);
    }
  }

  // Poste Emballage (temps "HH:MM" simple, meme motif que Conditionnement
  // ci-dessus) - journaliers uniquement, pas d'electricite (pas de machine
  // tracee pour ce poste).
  for (const entry of emballageEntriesPertinentes) {
    if (!entry.emballage_temps_demarrer || !entry.emballage_temps_arret) continue;

    const prixMois = prixMoisByKey.get(moisDe(entry.date_jour));
    const motifs: string[] = [];
    let coutEntreeCourant = 0;

    const minutes = hhmmDiffMinutes(entry.emballage_temps_demarrer, entry.emballage_temps_arret);
    const heures = minutes / 60;

    if (entry.nb_journaliers_emballage === null) {
      motifs.push("Nombre de journaliers Emballage non renseigne.");
    } else if (!prixMois || prixMois.prix_heure_journalier === null) {
      motifs.push("Prix de l'heure journaliere non renseigne pour ce mois.");
    } else {
      const cout = entry.nb_journaliers_emballage * heures * prixMois.prix_heure_journalier;
      coutJournaliers += cout;
      coutEntreeCourant += cout;
      partJournaliers.emballage.heures += entry.nb_journaliers_emballage * heures;
      partJournaliers.emballage.cout += cout;
    }

    if (motifs.length > 0) {
      lignesIncertaines.push({ ligneId: entry.programme_ligne_id, code: entry.code, motifs });
    }

    if (coutEntreeCourant > 0) {
      const mois = moisDe(entry.date_jour);
      const current = detailParMoisMap.get(mois) ?? { quantite: 0, coutTotal: 0 };
      current.coutTotal += coutEntreeCourant;
      detailParMoisMap.set(mois, current);
    }
  }

  // Charge generale (electricite/gaz/gasoil/essence non attribues a une
  // machine tracee + embauche/cadre/depense usine), repartie par jour
  // travaille puis par carton produit ce jour - uniquement pour les produits
  // finis (le vrac n'a pas de notion de "carton"). Voir
  // computeChargeGeneraleParJourCarton pour le detail du calcul.
  let coutChargeGenerale = 0;
  const chargeParMois = new Map<string, MoisChargeGenerale>();
  if (nature === "fini") {
    const detailMois = new Map<string, MoisCharge>();
    const chargeGeneraleParJourCarton = computeChargeGeneraleParJourCarton(
      moisUtiles,
      rapportsEnergie,
      cartonEntriesEnergieGlobal,
      chaineByLigneIdGlobal,
      machineByName,
      energieMachineById,
      intervalsByEnergie,
      prixMoisByKey,
      lecturesChargeGenerale,
      detailMois
    );

    for (const entry of entries) {
      const quantite = Number(entry.quantite ?? 0);
      const mois = moisDe(entry.date_jour);
      const ligneMois = chargeParMois.get(mois) ?? {
        ...(detailMois.get(mois) ?? { factureEnergie: 0, dejaAuxMachines: 0, chargesFixes: 0, joursTravail: 0, parJour: 0 }),
        mois,
        cartons: 0,
        cout: 0,
      };
      ligneMois.cartons += quantite;
      chargeParMois.set(mois, ligneMois);
      const tauxJour = chargeGeneraleParJourCarton.get(entry.date_jour);
      if (tauxJour === undefined) continue;
      const cout = tauxJour * quantite;
      coutChargeGenerale += cout;
      ligneMois.cout += cout;
      const current = detailParMoisMap.get(mois) ?? { quantite: 0, coutTotal: 0 };
      current.coutTotal += cout;
      detailParMoisMap.set(mois, current);
    }
  }

  const coutTotal =
    (coutVracReel ?? 0) + (coutConditionnementReel ?? 0) + coutElectricite + coutJournaliers + coutChargeGenerale;

  const coutParCarton =
    nature === "fini" && quantiteTotaleProduite > 0 ? coutTotal / quantiteTotaleProduite : null;
  const coutParPiece =
    coutParCarton !== null && article.piece_par_carton ? coutParCarton / article.piece_par_carton : null;
  const coutParGramme =
    nature === "vrac"
      ? quantiteTotaleProduite > 0
        ? coutTotal / (quantiteTotaleProduite * 1000)
        : null
      : coutParPiece !== null && article.contenance
        ? coutParPiece / (article.contenance * 1000)
        : null;

  // Prix de vente au gramme + marge - meme decoupage carton -> piece ->
  // gramme que le cout, a partir du prix de vente standard de l'article
  // (articles.prix_vente, prix du CARTON pour un produit fini).
  const prixVenteParPiece =
    nature === "fini" && article.prix_vente && article.piece_par_carton
      ? article.prix_vente / article.piece_par_carton
      : null;
  const prixVenteParGramme =
    nature === "vrac"
      ? null
      : prixVenteParPiece !== null && article.contenance
        ? prixVenteParPiece / (article.contenance * 1000)
        : null;
  const margeParGramme =
    prixVenteParGramme !== null && coutParGramme !== null ? prixVenteParGramme - coutParGramme : null;
  const margeTotale =
    nature === "fini" && article.prix_vente && quantiteTotaleProduite > 0
      ? article.prix_vente * quantiteTotaleProduite - coutTotal
      : null;

  // Grammes dans une unite produite (1 kg de vrac, ou 1 carton) - meme
  // decoupage que "Cout par gramme" plus haut.
  const grammesParUnite =
    nature === "vrac"
      ? 1000
      : article.piece_par_carton && article.contenance
        ? article.piece_par_carton * article.contenance * 1000
        : null;

  const detailParMois = [...detailParMoisMap.entries()]
    .map(([mois, v]) => {
      const vente = nature === "fini" && article.prix_vente ? v.quantite * article.prix_vente : null;
      const marge = vente !== null ? vente - v.coutTotal : null;
      return {
        mois,
        quantite: round(v.quantite, 2),
        coutTotal: Math.round(v.coutTotal),
        // Un mois a 0 FCFA est un mois sans prix saisis, pas un produit gratuit : rien d'affiche.
        coutParGramme: grammesParUnite && v.quantite > 0 && v.coutTotal > 0 ? v.coutTotal / (v.quantite * grammesParUnite) : null,
        vente: vente !== null ? Math.round(vente) : null,
        marge: marge !== null ? Math.round(marge) : null,
      };
    })
    .sort((a, b) => a.mois.localeCompare(b.mois));

  const jours = entries.map((e) => e.date_jour).sort();
  const detailCalcul: DetailCalcul = {
    saisies: entries.length,
    premierJour: jours[0] ?? null,
    dernierJour: jours[jours.length - 1] ?? null,
    piecesParCarton: article.piece_par_carton || null,
    grammesParPiece: article.contenance ? article.contenance * 1000 : null,
    prixVenteCarton: article.prix_vente || null,
    vrac: partVrac,
    conditionnement: partConditionnement,
    electricite: partElectricite,
    journaliers: partJournaliers,
    chargeGenerale: [...chargeParMois.values()].sort((a, b) => a.mois.localeCompare(b.mois)),
  };

  return {
    detailCalcul,
    articleId,
    nomArticle: article.nom_article,
    nature,
    quantiteTotaleProduite: round(quantiteTotaleProduite, 2),
    uniteQuantite,
    coutVracReel: coutVracReel !== null ? Math.round(coutVracReel) : null,
    coutConditionnementReel: coutConditionnementReel !== null ? Math.round(coutConditionnementReel) : null,
    coutElectricite: Math.round(coutElectricite),
    coutJournaliers: Math.round(coutJournaliers),
    coutChargeGenerale: Math.round(coutChargeGenerale),
    coutTotal: Math.round(coutTotal),
    coutParCarton,
    coutParPiece,
    coutParGramme,
    prixVenteParGramme,
    margeParGramme,
    margeTotale: margeTotale !== null ? Math.round(margeTotale) : null,
    detailParMois,
    lignesIncertaines,
  };
}
