// Statistique matiere premiere : les calculs des colonnes remplies en direct.

import type { LotRow, BcLigneRow, ImportRow, ArticleMpRow } from "./lectures";
import { dossierKey } from "@/lib/dossier-import-mp";
import { computeStatutBc } from "@/app/stock/matiere-premiere/bc/constants";
import type { RapportRowWithLive } from "./rapport-table";
import { GAMME_CONFIGS } from "./gamme-config";
import { formatDate } from "@/lib/format-date";

// Meme regle que la page Import MP (app/stock/matiere-premiere/commande) :
// un dossier reste "en cours d'achat 4D" tant qu'il n'a pas atteint le
// dernier statut de suivi.
const STATUT_DOSSIER_MP_TERMINE = "Receptionne Rodis";

export function normalizeArticleNameLoose(value: string | null | undefined): string {
  return String(value || "")
    .replace(/\s+/g, "")
    .trim()
    .toUpperCase();
}

export type RapportRow = {
  id: number;
  ordre: number;
  // Rempli uniquement quand l'ORDRE de cette ligne a ete change depuis
  // l'appli (voir saveRapportGammeStatistiqueAction) - sert de departage
  // pour les lignes qui partagent le meme ORDRE (la requete Supabase trie
  // dessus, NULL en premier) : NULL = jamais deplacee, une date = deplacee,
  // plus recente = deplacee plus tard.
  ordre_updated_at: string | null;
  designation: string;
  categorie: string | null;
  donnees: Record<string, string | number | null>;
};

export type LiveAggregates = {
  stockByArticleId: Map<number, number>;
  conso12MoisByArticleId: Map<number, number>;
  consoMoisDernierByArticleId: Map<number, number>;
  openBcLignesByArticleId: Map<
    number,
    { quantite: number; nDoss4d: string | null; nDossErp: string | null; date_jour: string | null }[]
  >;
  open4dByArticleId: Map<
    number,
    { quantite: number; nDoss4d: string | null; datePrevueReception: string | null }[]
  >;
};

// Calcule stock/BC en cours/4D en cours a partir des lignes brutes deja
// chargees - AUCUN appel reseau ici, pur calcul en memoire.
export function computeLiveAggregates(
  lotsRows: LotRow[],
  bcLignes: BcLigneRow[],
  importData: ImportRow[],
  statutByDossier: Map<string, { statut: string; datePrevueReception: string | null }>
): LiveAggregates {
  const stockByArticleId = new Map<number, number>();
  // Conso reelle 12mois = somme des vraies sorties de stock (qte_sortie) des
  // 12 derniers mois glissants - plus le snapshot Excel fige, calcule en
  // direct depuis les mouvements reels.
  const conso12MoisByArticleId = new Map<number, number>();
  const douzeMoisAvant = new Date();
  douzeMoisAvant.setDate(douzeMoisAvant.getDate() - 365);
  const douzeMoisAvantIso = douzeMoisAvant.toISOString().slice(0, 10);

  // Conso 1 mois (MP COSM, "rolling12mois" - voir gamme-config.ts) = les
  // vraies sorties de stock du DERNIER MOIS CALENDAIRE COMPLET (pas une
  // moyenne sur 12 mois glissants) - demande explicite, la moyenne ne
  // reflete pas assez vite un mois recent plus fort ou plus faible.
  const consoMoisDernierByArticleId = new Map<number, number>();
  const maintenant = new Date();
  const debutMoisCourantIso = new Date(maintenant.getFullYear(), maintenant.getMonth(), 1)
    .toISOString()
    .slice(0, 10);
  const debutMoisDernierIso = new Date(maintenant.getFullYear(), maintenant.getMonth() - 1, 1)
    .toISOString()
    .slice(0, 10);

  for (const lot of lotsRows) {
    if (!lot.article_id) continue;
    const mouvement = Number(lot.qte_entree ?? 0) - Number(lot.qte_sortie ?? 0);
    stockByArticleId.set(lot.article_id, (stockByArticleId.get(lot.article_id) ?? 0) + mouvement);

    if (lot.date_jour && lot.date_jour >= douzeMoisAvantIso) {
      conso12MoisByArticleId.set(
        lot.article_id,
        (conso12MoisByArticleId.get(lot.article_id) ?? 0) + Number(lot.qte_sortie ?? 0)
      );
    }

    if (lot.date_jour && lot.date_jour >= debutMoisDernierIso && lot.date_jour < debutMoisCourantIso) {
      consoMoisDernierByArticleId.set(
        lot.article_id,
        (consoMoisDernierByArticleId.get(lot.article_id) ?? 0) + Number(lot.qte_sortie ?? 0)
      );
    }
  }

  // "Qte importee" utilisee pour savoir si le BC est termine (voir
  // computeStatutBc) doit compter TOUS les evenements (receptionnes ou pas),
  // sinon un BC entierement receptionne retombe a "Qte importee=0"/statut
  // "Stand" (plus aucun evenement "encore ouvert" a sommer) - meme correctif
  // que sur bc/page.tsx et bc/[code]/page.tsx.
  const importeeByLigneId = new Map<number, number>();
  for (const evenement of importData) {
    importeeByLigneId.set(
      evenement.bc_ligne_id,
      (importeeByLigneId.get(evenement.bc_ligne_id) ?? 0) + Number(evenement.quantite_importee ?? 0)
    );
  }

  // "En cours d'achat 4D" : les evenements d'import PAS ENCORE receptionnes
  // (lot_stock_id null) ET pas encore au statut final "Receptionne Rodis" -
  // suivi independant du statut de la ligne BC elle-meme (meme logique que
  // la page Import MP). Contrairement a importeeByLigneId ci-dessus, ce
  // calcul-la doit rester filtre sur lot_stock_id null : il represente ce
  // qui reste reellement en attente, pas le total jamais importe.
  const articleIdByBcLigneId = new Map<number, number>();
  for (const ligne of bcLignes) {
    if (ligne.article_id) articleIdByBcLigneId.set(ligne.id, ligne.article_id);
  }
  const open4dByArticleAndDossier = new Map<
    string,
    { articleId: number; quantite: number; nDoss4d: string | null; datePrevueReception: string | null }
  >();
  for (const evenement of importData) {
    if (evenement.lot_stock_id !== null) continue;
    const articleId = articleIdByBcLigneId.get(evenement.bc_ligne_id);
    if (!articleId) continue;
    const key = dossierKey(evenement.n_doss_4d_import, evenement.n_doss_erp_import);
    const dossierInfo = statutByDossier.get(key);
    if (dossierInfo?.statut === STATUT_DOSSIER_MP_TERMINE) continue;
    const mapKey = `${articleId}::${key}`;
    const existing = open4dByArticleAndDossier.get(mapKey);
    if (existing) {
      existing.quantite += Number(evenement.quantite_importee ?? 0);
    } else {
      open4dByArticleAndDossier.set(mapKey, {
        articleId,
        quantite: Number(evenement.quantite_importee ?? 0),
        nDoss4d: evenement.n_doss_4d_import,
        datePrevueReception: dossierInfo?.datePrevueReception ?? null,
      });
    }
  }
  const open4dByArticleId = new Map<
    number,
    { quantite: number; nDoss4d: string | null; datePrevueReception: string | null }[]
  >();
  for (const entry of open4dByArticleAndDossier.values()) {
    const list = open4dByArticleId.get(entry.articleId) ?? [];
    list.push(entry);
    open4dByArticleId.set(entry.articleId, list);
  }

  const openBcLignesByArticleId = new Map<
    number,
    { quantite: number; nDoss4d: string | null; nDossErp: string | null; date_jour: string | null }[]
  >();
  for (const ligne of bcLignes) {
    if (!ligne.article_id) continue;
    const quantite = Number(ligne.quantite ?? 0);
    const quantiteImportee = importeeByLigneId.get(ligne.id) ?? 0;
    const statut = computeStatutBc(quantite, quantiteImportee, ligne.statut);
    if (statut === "Termine") continue;
    const list = openBcLignesByArticleId.get(ligne.article_id) ?? [];
    list.push({
      // Reste a recevoir, pas la quantite commandee brute : une ligne
      // partiellement receptionnee (encore "En cours", pas exclue
      // ci-dessus) affichait la quantite totale commandee au lieu de ce
      // qu'il reste reellement a recevoir (bug reel signale).
      quantite: Math.max(0, quantite - quantiteImportee),
      nDoss4d: ligne.n_doss_4d,
      nDossErp: ligne.n_doss_erp,
      date_jour: ligne.date_jour,
    });
    openBcLignesByArticleId.set(ligne.article_id, list);
  }

  return {
    stockByArticleId,
    conso12MoisByArticleId,
    consoMoisDernierByArticleId,
    openBcLignesByArticleId,
    open4dByArticleId,
  };
}

// Associe chaque ligne de rapport (une gamme) a ses donnees live, a partir
// des agregats deja calcules - pur calcul en memoire, aucun appel reseau.
export function mapRapportRowsToLive(
  rapportRows: RapportRow[],
  gammeKey: string,
  articleByNormalizedName: Map<string, ArticleMpRow>,
  articleById: Map<number, ArticleMpRow>,
  aggregates: LiveAggregates
): RapportRowWithLive[] {
  const gammeConfig = GAMME_CONFIGS[gammeKey];
  const {
    stockByArticleId,
    conso12MoisByArticleId,
    consoMoisDernierByArticleId,
    openBcLignesByArticleId,
    open4dByArticleId,
  } = aggregates;

  const liveDataByRapportRowId = new Map<number, RapportRowWithLive["live"]>();
  for (const row of rapportRows) {
    const article = articleByNormalizedName.get(normalizeArticleNameLoose(row.designation));
    if (!article) continue;
    const articleId = article.id;
    const openLignes = openBcLignesByArticleId.get(articleId) ?? [];
    const open4dLignes = open4dByArticleId.get(articleId) ?? [];
    const stock = stockByArticleId.get(articleId) ?? 0;
    const enCoursBc = openLignes.reduce((sum, ligne) => sum + ligne.quantite, 0);
    const enCours4d = open4dLignes.reduce((sum, ligne) => sum + ligne.quantite, 0);
    // Meme formule que le fichier Excel source, verifiee identique sur les
    // 193 lignes de MP COSM : (stock + en cours d'achat BC + en cour
    // d'achat 4D) - statistique 4D 6 mois (celle-ci reste saisie a la main,
    // donnees[...], pas une valeur live de cette page). La cle exacte de
    // cette "statistique" varie par gamme (espace ou non).
    const statistique4d6Mois = Number(row.donnees?.[gammeConfig?.statistiqueKey ?? ""] ?? 0);
    const conso12Mois = conso12MoisByArticleId.get(articleId) ?? 0;
    // conso 1/4/9 mois : deux formules possibles selon la gamme (voir
    // gamme-config.ts) - MP COSM se base sur les vraies sorties de stock du
    // dernier mois calendaire complet, ELIXIR sur sa propre formule Excel
    // (statistique 4D 6mois / 6), trouvee telle quelle dans son fichier
    // source.
    const conso1Mois =
      gammeConfig?.consoFormula === "excel6mois"
        ? statistique4d6Mois / 6
        : consoMoisDernierByArticleId.get(articleId) ?? 0;
    liveDataByRapportRowId.set(row.id, {
      gamme: article.gamme ?? null,
      stock,
      enCoursBc,
      qteBcEtDate: openLignes.map((ligne) => {
        const dossier = [ligne.nDoss4d, ligne.nDossErp].filter(Boolean).join(" / ");
        return { quantite: ligne.quantite, detail: `${dossier ? dossier + " " : ""}du ${formatDate(ligne.date_jour)}` };
      }),
      enCours4d,
      date4d: open4dLignes.map((ligne) => ({
        quantite: ligne.quantite,
        detail: `${ligne.nDoss4d || ""} ${
          ligne.datePrevueReception ? formatDate(ligne.datePrevueReception) : "date prevue non saisie"
        }`,
        datePrevueReception: ligne.datePrevueReception,
      })),
      aCommander: stock + enCoursBc + enCours4d - statistique4d6Mois,
      conso12Mois,
      conso1Mois,
      conso4Mois: conso1Mois * 4,
      conso9Mois: conso1Mois * 9,
      // Colonne informative demandee separement de "Statistique 4D 6 mois"
      // (qui reste manuelle et seule utilisee dans "A commander") - simple
      // moitie de conso12Mois (deja calcule sur les vraies sorties de
      // stock), pour que l'utilisateur analyse lui-meme.
      conso6MoisSysteme: conso12Mois / 2,
    });
  }

  return rapportRows.map((row) => ({
    id: row.id,
    ordre: row.ordre,
    designation: row.designation,
    categorie: row.categorie,
    donnees: row.donnees,
    live: liveDataByRapportRowId.get(row.id) ?? null,
  }));
}

// Options du champ "Ajouter un article" - tous les articles MP dont le nom
// n'est pas deja utilise par une ligne de CE rapport (evite de proposer un
// article deja present, la meme comparaison nom-normalise que le
// rapprochement live plus haut).
export function articleOptionsForGamme(allArticles: ArticleMpRow[], existingRows: RapportRowWithLive[]) {
  const usedNames = new Set(existingRows.map((row) => normalizeArticleNameLoose(row.designation)));
  return allArticles
    .filter((article) => !usedNames.has(normalizeArticleNameLoose(article.nom_article)))
    .map((article) => ({ value: String(article.id), label: article.nom_article }));
}

// Article ids matches par au moins une ligne de rapport donnee (nom
// normalise) - sert a restreindre les requetes lots/BC/import a ce qui est
// reellement utile, que ce soit pour une seule gamme ou l'union de toutes.
export function matchedArticleIdsForRows(
  rapportRows: RapportRow[],
  articleByNormalizedName: Map<string, ArticleMpRow>
): number[] {
  const ids = new Set<number>();
  for (const row of rapportRows) {
    const article = articleByNormalizedName.get(normalizeArticleNameLoose(row.designation));
    if (article) ids.add(article.id);
  }
  return [...ids];
}
