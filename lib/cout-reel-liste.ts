// Cout reel COMPLET de tous les articles d'un coup (liste) : la production de l'usine est lue une
// seule fois puis repartie par article. Memes calculs que la fiche d'un article (cout-reel-lignes.ts,
// charge generale, matieres), mais les recettes et les lots de matiere sont lus en groupe - et pas
// du tout tant qu'aucun lot de matiere n'a de prix (les matieres valent alors 0 partout).

import { supabaseServer } from "@/lib/supabase-server";
import { normalizeMachineName } from "@/lib/machine-match";
import {
  fetchCartonEntriesTemps,
  fetchChargesUsineMap,
  fetchEmballageEntriesTemps,
  fetchMachinesCout,
  fetchPrixMoisMap,
  fetchRapportsCout,
  lirePages,
} from "@/lib/cout-reel-lectures";
import { buildOccupation, computeChargeGeneraleParJourCarton, reglerGazSurLesAchats } from "@/lib/cout-reel-energie";
import { type ContexteCout, coutConditionnement, coutEmballage, coutFabrication, totalPoste } from "@/lib/cout-reel-lignes";
import { computeCoutTransfereRecuperation } from "@/lib/cout-reel-recuperation";
import {
  chiffrerRecetteVrac,
  computeRecetteCost,
  fetchCoutsReelsDepuisReservationBatch,
  fetchCoutsReelsMpDepotB,
  type LotsMpCache,
} from "@/lib/prix-revient";
import { fetchLotsAllDepotsBatch } from "@/app/depots/transfer-order/stock-lots";
import { matchesPeriode, moisDe, periodeAvecMarge } from "@/lib/cout-reel-periode";
import { round } from "@/lib/arrondi";

export type ArticleListe = {
  id: number;
  nom_article: string;
  nature: string | null;
  prix_vente: number | null;
  gamme: string | null;
  code_manu: string | null;
  code_auto: string | null;
  vrac_article_id: number | null;
  vrac_quantite_recette: number | null;
  quantite_recette_base: number | null;
  contenance: number | null;
  piece_par_carton: number | null;
};

export type CoutReelListe = {
  moisDisponibles: string[];
  // mois affiches dont les prix (kWh, journaliers) ou les charges ne sont pas saisis : cout trop bas
  moisIncomplets: string[];
  lignes: { article: ArticleListe; quantite: number; coutTotal: number }[];
};

type LigneProgramme = { id: number; article_id: number | null; chaine: string | null; exclu_rapports: boolean | null };

function lireLignesProgramme(): Promise<LigneProgramme[]> {
  return lirePages<LigneProgramme>((de, a) =>
    supabaseServer.from("programme_lignes").select("id, article_id, chaine, exclu_rapports").order("id").range(de, a)
  );
}

async function lireArticles(ids: number[]): Promise<ArticleListe[]> {
  const rows: ArticleListe[] = [];
  for (let de = 0; de < ids.length; de += 500) {
    const { data, error } = await supabaseServer
      .from("articles")
      .select(
        "id, nom_article, nature, prix_vente, gamme, code_manu, code_auto, vrac_article_id, vrac_quantite_recette, quantite_recette_base, contenance, piece_par_carton"
      )
      .in("id", ids.slice(de, de + 500));
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as ArticleListe[]));
  }
  return rows;
}

// Sorties de matieres reellement reservees, pour beaucoup de codes : par paquets de lignes (une
// liste trop longue de numeros fait echouer la lecture sans le dire).
async function sortiesParCode(codes: { programmeLigneId: number; code: string }[], stage: "pesage" | "salle_conditionnement") {
  const ligneIds = [...new Set(codes.map((c) => c.programmeLigneId))];
  const paquets: Set<number>[] = [];
  for (let de = 0; de < ligneIds.length; de += 200) paquets.push(new Set(ligneIds.slice(de, de + 200)));
  const resultats = await Promise.all(
    paquets.map((paquet) => fetchCoutsReelsDepuisReservationBatch(codes.filter((c) => paquet.has(c.programmeLigneId)), stage))
  );
  return new Map(resultats.flatMap((m) => [...m]));
}

type LigneRecette = { article_mp_id: number; quantite: number };

// Les articles de matiere qui ont au moins une entree de lot avec un prix.
async function lireMatieresAvecPrix(): Promise<number[]> {
  const ids = new Set<number>();
  for (let de = 0; ; de += 1000) {
    const { data, error } = await supabaseServer
      .from("lots_stock_matiere_premiere")
      .select("article_id")
      .gt("qte_entree", 0)
      .gt("prix_unitaire", 0)
      .order("id")
      .range(de, de + 999);
    if (error) throw new Error(error.message);
    for (const l of (data ?? []) as { article_id: number }[]) ids.add(l.article_id);
    if ((data ?? []).length < 1000) return [...ids];
  }
}

async function lireRecettes(ids: number[]): Promise<Map<number, LigneRecette[]>> {
  const map = new Map<number, LigneRecette[]>();
  for (let debut = 0; debut < ids.length; debut += 300) {
    for (let de = 0; ; de += 1000) {
      const { data, error } = await supabaseServer
        .from("recettes_pf")
        .select("article_pf_id, article_mp_id, quantite")
        .in("article_pf_id", ids.slice(debut, debut + 300))
        .order("article_pf_id")
        .order("article_mp_id")
        .range(de, de + 999);
      if (error) throw new Error(error.message);
      for (const l of (data ?? []) as (LigneRecette & { article_pf_id: number })[]) {
        const liste = map.get(l.article_pf_id) ?? [];
        liste.push({ article_mp_id: l.article_mp_id, quantite: l.quantite });
        map.set(l.article_pf_id, liste);
      }
      if ((data ?? []).length < 1000) break;
    }
  }
  return map;
}

type CodeListe = { programmeLigneId: number; code: string; articleId: number; quantite: number };

// Les lots de beaucoup d'articles de matiere, par paquets (meme raison que sortiesParCode).
async function lireLots(ids: number[]) {
  const paquets: number[][] = [];
  for (let de = 0; de < ids.length; de += 300) paquets.push(ids.slice(de, de + 300));
  const resultats = await Promise.all(paquets.map((paquet) => fetchLotsAllDepotsBatch("MP", paquet)));
  return new Map(resultats.flatMap((m) => [...m]));
}

// Matieres de chaque article, comme sur sa fiche : les sorties reellement reservees, sinon la recette
// pour les cartons sans sortie ; le vrac recupere garde le cout de sa fabrication d'origine.
async function ajouterMatieres(
  articles: ArticleListe[],
  quantites: Map<number, number>,
  codes: CodeListe[],
  rapportsParArticle: Map<number, Parameters<typeof computeCoutTransfereRecuperation>[0]>,
  matieresAvecPrix: number[],
  ajouter: (articleId: number, montant: number) => void
) {
  const vracIds = articles.map((a) => a.vrac_article_id).filter((id): id is number => !!id);
  const [sortiesPesage, sortiesConditionnement, recettes, vracs, lots] = await Promise.all([
    sortiesParCode(codes, "pesage"),
    sortiesParCode(codes, "salle_conditionnement"),
    lireRecettes([...new Set([...articles.map((a) => a.id), ...vracIds])]),
    lireArticles([...new Set(vracIds)]),
    lireLots(matieresAvecPrix),
  ]);
  const baseVracById = new Map(vracs.map((v) => [v.id, v.quantite_recette_base]));
  // Tous les lots utiles sont deja la : les calculs ci-dessous ne relisent plus la base.
  const lotCache: LotsMpCache = new Map(matieresAvecPrix.map((id) => [id, lots.get(id) ?? []]));
  const avecPrix = new Set(matieresAvecPrix);
  const utiles = (lignes: LigneRecette[] | undefined) => (lignes ?? []).filter((l) => avecPrix.has(l.article_mp_id));

  const codesParArticle = new Map<number, CodeListe[]>();
  for (const c of codes) codesParArticle.set(c.articleId, [...(codesParArticle.get(c.articleId) ?? []), c]);

  // Le vrac recupere se relit article par article : par groupes de 20 en meme temps.
  const aRecuperer = articles.filter((a) => a.vrac_article_id && utiles(recettes.get(a.vrac_article_id)).length > 0);
  const recups = new Map<number, Awaited<ReturnType<typeof computeCoutTransfereRecuperation>>>();
  for (let de = 0; de < aRecuperer.length; de += 20) {
    await Promise.all(
      aRecuperer.slice(de, de + 20).map(async (a) => {
        recups.set(a.id, await computeCoutTransfereRecuperation(rapportsParArticle.get(a.id) ?? [], a.vrac_article_id!));
      })
    );
  }

  for (const article of articles) {
    let nonTraceVrac = 0;
    let nonTraceConditionnement = 0;
    for (const c of codesParArticle.get(article.id) ?? []) {
      const cle = `${c.programmeLigneId}::${c.code}`;
      const pesage = article.vrac_article_id ? sortiesPesage.get(cle) : undefined;
      if (pesage && pesage.lotsUtilises.length > 0) ajouter(article.id, pesage.coutFcfa);
      else nonTraceVrac += c.quantite;
      const conditionnement = sortiesConditionnement.get(cle);
      if (conditionnement && conditionnement.lotsUtilises.length > 0) ajouter(article.id, conditionnement.coutFcfa);
      else nonTraceConditionnement += c.quantite;
    }

    const base = article.quantite_recette_base;
    const total = quantites.get(article.id) ?? 0;
    const lignesConditionnement = utiles(recettes.get(article.id));
    if (nonTraceConditionnement > 0 && total > 0 && lignesConditionnement.length > 0) {
      const ratio = base && base > 0 ? total / base : 1;
      const lignesEchelle = lignesConditionnement.map((l) => ({ article_mp_id: l.article_mp_id, quantite: l.quantite * ratio }));
      const couts = await fetchCoutsReelsMpDepotB(
        lignesEchelle.map((l) => ({ articleMpId: l.article_mp_id, quantite: l.quantite })),
        lotCache
      );
      ajouter(article.id, (computeRecetteCost(lignesEchelle, couts).coutTotal / total) * nonTraceConditionnement);
    }

    // sans recette de vrac avec un prix : rien a ajouter pour le vrac
    const recup = recups.get(article.id);
    if (!article.vrac_article_id || !recup) continue;
    ajouter(article.id, recup.coutTransfereTotal);
    const qtAuto =
      article.contenance && article.piece_par_carton ? round((base || 1) * article.piece_par_carton * article.contenance, 3) : null;
    const qtVrac = article.vrac_quantite_recette ?? qtAuto;
    const kg = base && base > 0 && qtVrac ? (qtVrac / base) * nonTraceVrac - recup.qtRecupereTotal : 0;
    if (kg > 0) {
      const recette = { quantiteBase: baseVracById.get(article.vrac_article_id) ?? null, lignes: recettes.get(article.vrac_article_id) ?? [] };
      // les matieres sans aucun prix restent vides dans le cache : comptees 0, sans relecture
      for (const l of recette.lignes) if (!lotCache.has(l.article_mp_id)) lotCache.set(l.article_mp_id, []);
      ajouter(article.id, (await chiffrerRecetteVrac(recette, kg, lotCache)).coutTotal);
    }
  }
}

export async function computeCoutReelListe(mois: string[]): Promise<CoutReelListe> {
  const periode = { months: mois };
  const [lignes, cartons, emballagesTemps, rapports, machines] = await Promise.all([
    lireLignesProgramme(),
    // les cartons servent a la fois aux quantites, aux heures et a la charge generale : lus une fois
    fetchCartonEntriesTemps(),
    fetchEmballageEntriesTemps(),
    fetchRapportsCout(),
    fetchMachinesCout(),
  ]);

  const chaineByLigneId = new Map(lignes.map((l) => [l.id, l.chaine]));
  const articleByLigneId = new Map<number, number>();
  for (const l of lignes) if (l.article_id && !l.exclu_rapports) articleByLigneId.set(l.id, l.article_id);
  const moisDisponibles = [...new Set(cartons.filter((e) => articleByLigneId.has(e.programme_ligne_id)).map((e) => moisDe(e.date_jour)))].sort();

  // Cartons fabriques sur la periode, par article puis par code
  const entrees = cartons.filter((e) => articleByLigneId.has(e.programme_ligne_id) && matchesPeriode(e.date_jour, periode));
  const quantites = new Map<number, number>();
  const codes = new Map<string, { programmeLigneId: number; code: string; articleId: number; quantite: number }>();
  for (const e of entrees) {
    const articleId = articleByLigneId.get(e.programme_ligne_id)!;
    const quantite = Number(e.quantite ?? 0);
    quantites.set(articleId, (quantites.get(articleId) ?? 0) + quantite);
    const cle = `${e.programme_ligne_id}::${e.code}`;
    const code = codes.get(cle) ?? { programmeLigneId: e.programme_ligne_id, code: e.code, articleId, quantite: 0 };
    code.quantite += quantite;
    codes.set(cle, code);
  }

  // Les prix et les charges se lisent par annee entiere : pas besoin d'attendre les articles.
  const tousLesMois = [...new Set([...cartons.map((e) => e.date_jour), ...rapports.map((r) => r.date_fabrication_conditionnement)])]
    .filter((d): d is string => !!d)
    .map(moisDe);
  const [articlesLus, prixSaisis, chargesByMois, matieresAvecPrix] = await Promise.all([
    lireArticles([...quantites.keys()].filter((id) => (quantites.get(id) ?? 0) > 0)),
    fetchPrixMoisMap(tousLesMois),
    fetchChargesUsineMap(tousLesMois),
    lireMatieresAvecPrix(),
  ]);
  const articles = articlesLus.filter((a) => a.nature !== "vrac");
  const retenus = new Set(articles.map((a) => a.id));
  const liste = [...codes.values()].filter((c) => retenus.has(c.articleId));

  const rapportsPertinents = rapports.filter((r) => codes.has(`${r.programme_ligne_id}::${r.code}`));
  const enPeriode = (e: { programme_ligne_id: number; date_jour: string }) =>
    matchesPeriode(e.date_jour, periode) && retenus.has(articleByLigneId.get(e.programme_ligne_id) ?? 0);
  const conditionnements = cartons.filter(enPeriode);
  const emballages = emballagesTemps.filter(enPeriode);

  const moisUtiles = [
    ...new Set(
      [
        ...rapportsPertinents.map((r) => r.date_fabrication_conditionnement).filter((d): d is string => !!d),
        ...conditionnements.map((e) => e.date_jour),
        ...entrees.map((e) => e.date_jour),
      ].map(moisDe)
    ),
  ].sort();
  const lecture = periodeAvecMarge(moisUtiles);
  const dansLesMois = (date: string | null) => !!date && !!lecture && date >= lecture.from && date < lecture.toExclusive;
  // les lignes marquees "erreur de saisie" ne prennent aucune part
  const enErreur = new Set(lignes.filter((l) => l.exclu_rapports).map((l) => l.id));
  const rapportsUsine = rapports.filter((r) => !enErreur.has(r.programme_ligne_id) && dansLesMois(r.date_fabrication_conditionnement));
  const cartonsTempsUsine = cartons.filter((e) => !enErreur.has(e.programme_ligne_id) && dansLesMois(e.date_jour));
  const emballagesUsine = emballagesTemps.filter((e) => !enErreur.has(e.programme_ligne_id) && dansLesMois(e.date_jour));

  const machineByName = new Map(machines.map((m) => [normalizeMachineName(m.nom), m]));
  const energieMachineById = new Map(machines.map((m) => [m.id, m]));
  const occupation = buildOccupation(rapportsUsine, cartonsTempsUsine, emballagesUsine, chaineByLigneId, machineByName);
  const prixMoisByKey = reglerGazSurLesAchats(
    rapportsUsine,
    cartonsTempsUsine,
    chaineByLigneId,
    machineByName,
    energieMachineById,
    occupation,
    prixSaisis,
    chargesByMois
  );
  const contexte: ContexteCout = { machineByName, energieMachineById, occupation, prixMoisByKey };

  const couts = new Map<number, number>();
  const ajouter = (articleId: number | undefined, montant: number) => {
    if (articleId !== undefined && retenus.has(articleId) && montant) couts.set(articleId, (couts.get(articleId) ?? 0) + montant);
  };

  // Electricite et journaliers
  for (const r of rapportsPertinents) ajouter(articleByLigneId.get(r.programme_ligne_id), totalPoste(coutFabrication(r, contexte)));
  for (const e of conditionnements) {
    ajouter(articleByLigneId.get(e.programme_ligne_id), totalPoste(coutConditionnement(e, chaineByLigneId.get(e.programme_ligne_id), contexte)));
  }
  for (const e of emballages) ajouter(articleByLigneId.get(e.programme_ligne_id), totalPoste(coutEmballage(e, contexte)));

  // Charge generale
  const chargeParJour = computeChargeGeneraleParJourCarton(
    moisUtiles,
    rapportsUsine,
    cartonsTempsUsine,
    chaineByLigneId,
    machineByName,
    contexte.energieMachineById,
    contexte.occupation,
    prixMoisByKey,
    [chargesByMois, cartons.filter((e) => dansLesMois(e.date_jour))]
  );
  for (const e of entrees) ajouter(articleByLigneId.get(e.programme_ligne_id), (chargeParJour.get(e.date_jour) ?? 0) * Number(e.quantite ?? 0));

  if (matieresAvecPrix.length > 0) {
    const rapportsParArticle = new Map<number, typeof rapportsPertinents>();
    for (const r of rapportsPertinents) {
      const articleId = articleByLigneId.get(r.programme_ligne_id);
      if (articleId !== undefined) rapportsParArticle.set(articleId, [...(rapportsParArticle.get(articleId) ?? []), r]);
    }
    await ajouterMatieres(articles, quantites, liste, rapportsParArticle, matieresAvecPrix, ajouter);
  }

  const moisIncomplets = [...new Set(entrees.filter((e) => retenus.has(articleByLigneId.get(e.programme_ligne_id)!)).map((e) => moisDe(e.date_jour)))]
    .filter((m) => prixMoisByKey.get(m)?.prix_kwh == null || prixMoisByKey.get(m)?.prix_heure_journalier == null || chargesByMois.get(m)?.gaz == null)
    .sort();

  return {
    moisDisponibles,
    moisIncomplets,
    lignes: articles.map((article) => ({ article, quantite: quantites.get(article.id) ?? 0, coutTotal: couts.get(article.id) ?? 0 })),
  };
}
