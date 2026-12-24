// Rotation du stock matiere premiere : lectures, calculs et classement.

import { fetchAllArticlesMp, fetchAgregatsMouvements, type RotationRow, type NiveauRotation } from "./donnees";
import {
  arrondirRotation,
  niveauRotationMp,
  SEUIL_ROTATION_FORTE,
  SEUIL_ROTATION_MOYENNE,
  SEUIL_ROTATION_FAIBLE,
} from "@/lib/rotation-mp-article";
import { matchesArticleSearch } from "@/lib/article-search";
import { separerUtilisations } from "@/lib/utilisation-article";

// Classification par la rotation par an (seuils dans lib/rotation-mp-article.ts, les memes que la carte Entree / Sortie MP) :
// Forte = 2 ou plus ; Moyenne = de 1 a moins de 2 ; Faible = de 0,5 a moins de 1 ; Dormant = moins de 0,5 (0 compris).
// Pas de classification si la rotation n'a pas de sens (stock moyen a 0).
export const CLASSIFICATIONS: NiveauRotation[] = ["FORTE", "MOYENNE", "FAIBLE", "DORMANT"];

// Nombre au format francais, sans zeros inutiles (0,5 / 2)
// Tri du tableau : par defaut la rotation (du plus rapide au plus lent) ; on peut aussi classer par QUANTITE (stock actuel ou
// consommation), du plus grand au plus petit (ou l'inverse).
export type CleTri = "rotation" | "stock" | "conso12" | "conso1";

export function formatSeuil(valeur: number) {
  return valeur.toLocaleString("fr-FR", { maximumFractionDigits: 2 });
}

export async function preparerRotation({ articleFilter, categorieFilter, gammeFilter, gammeStatistiqueFilter, niveauFilter, tri, ordre }: { articleFilter: string; categorieFilter: string; gammeFilter: string; gammeStatistiqueFilter: string; niveauFilter: "" | NiveauRotation; tri: CleTri; ordre: "desc" | "asc" }) {
  // Stock actuel = somme entree-sortie de tous les mouvements de l'article
  // (meme calcul que Stock Actuel MP / Stock Alert MP). Consommation 12 mois
  // = sortie des 12 derniers mois seulement (date_jour, meme convention
  // "AAAA-MM-JJ" que le reste de l'appli). Consommation dernier mois =
  // sortie reelle du dernier mois (pas le total 12 mois divise par 12 - une
  // vraie fenetre glissante d'un mois, meme logique que "Consommation
  // dernier mois" sur Stock Alert MP). Stock avant 12 mois = solde des
  // mouvements anterieurs au debut de la periode - sert a calculer un stock
  // moyen sur la periode plutot que le seul stock du jour.
  const twelveMonthsAgo = new Date();
  twelveMonthsAgo.setMonth(twelveMonthsAgo.getMonth() - 12);
  const twelveMonthsAgoIso = twelveMonthsAgo.toISOString().slice(0, 10);

  const oneMonthAgo = new Date();
  oneMonthAgo.setMonth(oneMonthAgo.getMonth() - 1);
  const oneMonthAgoIso = oneMonthAgo.toISOString().slice(0, 10);

  const [{ rows: articles, error: articlesError }, { rows: agregats, error: agregatsError, depotEPret }] =
    await Promise.all([fetchAllArticlesMp(), fetchAgregatsMouvements(twelveMonthsAgoIso, oneMonthAgoIso)]);

  const error = articlesError || agregatsError;

  const stockByArticle = new Map<number, number>();
  const stockAvant12MoisByArticle = new Map<number, number>();
  const consommation12MoisByArticle = new Map<number, number>();
  const consommation1MoisByArticle = new Map<number, number>();
  for (const row of agregats) {
    stockByArticle.set(row.article_id, Number(row.stock ?? 0));
    stockAvant12MoisByArticle.set(row.article_id, Number(row.stock_avant_12_mois ?? 0));
    consommation12MoisByArticle.set(row.article_id, Number(row.consommation_12_mois ?? 0));
    consommation1MoisByArticle.set(row.article_id, Number(row.consommation_1_mois ?? 0));
  }

  // Rotation = consommation des 12 derniers mois / stock MOYEN sur la
  // periode (moyenne entre le stock d'il y a 12 mois et le stock actuel) -
  // formule standard du taux de rotation, plus precise que de diviser par
  // le seul stock du jour (qui peut avoir beaucoup varie sur la periode).
  // Jours de couverture reste base sur le stock actuel : c'est bien "avec
  // ce qu'il reste aujourd'hui, combien de jours ca tient" a la vitesse
  // actuelle. Les deux restent "-" quand le calcul n'a pas de sens.
  const rotationRowsSansClassification: RotationRow[] = articles
    .map((article) => {
      const stockActuel = stockByArticle.get(article.id) ?? 0;
      const stockAvant12Mois = stockAvant12MoisByArticle.get(article.id) ?? 0;
      const stockMoyen = (stockAvant12Mois + stockActuel) / 2;
      const consommation = consommation12MoisByArticle.get(article.id) ?? 0;
      const consommation1Mois = consommation1MoisByArticle.get(article.id) ?? 0;
      // arrondie a 2 decimales : la valeur affichee, triee, exportee et classee est la meme (0,4957 = 0,5 = Faible)
      const rotation = stockMoyen > 0 ? arrondirRotation(consommation / stockMoyen) : null;

      return {
        article_id: article.id,
        nom_article: article.nom_article,
        categorie: article.categorie,
        gamme: article.gamme,
        gamme_statistique: article.gamme_statistique,
        unite: article.unite,
        utilisations: separerUtilisations(article.utilisation),
        stock_actuel: stockActuel,
        stock_avant_12_mois: stockAvant12Mois,
        stock_moyen: stockMoyen,
        consommation_12_mois: consommation,
        consommation_par_mois: consommation1Mois,
        rotation,
        jours_couverture: consommation > 0 ? (stockActuel * 365) / consommation : null,
        niveau: niveauRotationMp(rotation),
      };
    })
    .filter((row) => !articleFilter || matchesArticleSearch(row.nom_article, articleFilter))
    .filter((row) => !categorieFilter || (row.categorie || "").toLowerCase().includes(categorieFilter))
    .filter((row) => !gammeFilter || (row.gamme || "").toLowerCase().includes(gammeFilter))
    .filter(
      (row) => !gammeStatistiqueFilter || (row.gamme_statistique || "").toLowerCase().includes(gammeStatistiqueFilter)
    );

  // Tableau "Repartition par classification" : suit les filtres Article / Categorie / Gamme mais PAS le filtre de classification
  // (sinon il n'afficherait plus que la classification choisie). Les articles sans rotation calculable (stock moyen a 0) sont
  // comptes a part, jamais dans une des 4 classifications.
  const nombreParClassification = new Map<NiveauRotation, number>(CLASSIFICATIONS.map((item) => [item, 0]));
  let nombreSansRotation = 0;
  for (const row of rotationRowsSansClassification) {
    if (row.niveau === null) nombreSansRotation += 1;
    else nombreParClassification.set(row.niveau, (nombreParClassification.get(row.niveau) ?? 0) + 1);
  }
  const totalArticles = rotationRowsSansClassification.length;
  const pourcentageDuTotal = (nombre: number) =>
    totalArticles > 0
      ? `${((nombre / totalArticles) * 100).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`
      : "-";
  const seuilClassification: Record<NiveauRotation, string> = {
    FORTE: `≥ ${formatSeuil(SEUIL_ROTATION_FORTE)}`,
    MOYENNE: `${formatSeuil(SEUIL_ROTATION_MOYENNE)} ≤ r < ${formatSeuil(SEUIL_ROTATION_FORTE)}`,
    FAIBLE: `${formatSeuil(SEUIL_ROTATION_FAIBLE)} ≤ r < ${formatSeuil(SEUIL_ROTATION_MOYENNE)}`,
    DORMANT: `< ${formatSeuil(SEUIL_ROTATION_FAIBLE)} ou = 0`,
  };
  const fondClassification: Record<NiveauRotation, string> = {
    FORTE: "bg-white",
    MOYENNE: "bg-yellow-200",
    FAIBLE: "bg-orange-100",
    DORMANT: "bg-rose-200",
  };
  const libelleClassification: Record<NiveauRotation, string> = {
    FORTE: "Forte",
    MOYENNE: "Moyenne",
    FAIBLE: "Faible",
    DORMANT: "Dormant",
  };

  const rotationRows: RotationRow[] = rotationRowsSansClassification
    .filter((row) => !niveauFilter || row.niveau === niveauFilter)
    .sort((a, b) => {
      const valeur = (row: RotationRow): number | null =>
        tri === "stock"
          ? row.stock_actuel
          : tri === "conso12"
            ? row.consommation_12_mois
            : tri === "conso1"
              ? row.consommation_par_mois
              : row.rotation;
      const va = valeur(a);
      const vb = valeur(b);
      // Sans valeur (rotation non calculable) : toujours a la fin, quel que soit l'ordre
      if (va === null && vb === null) return a.nom_article.localeCompare(b.nom_article, "fr", { sensitivity: "base" });
      if (va === null) return 1;
      if (vb === null) return -1;
      const ecart = ordre === "desc" ? vb - va : va - vb;
      return ecart !== 0 ? ecart : a.nom_article.localeCompare(b.nom_article, "fr", { sensitivity: "base" });
    });

  const articleOptions = [...new Set(articles.map((article) => article.nom_article))].map(
    (label, index) => ({ id: index, label })
  );
  const categorieOptions = (
    [...new Set(articles.map((article) => article.categorie).filter(Boolean))] as string[]
  ).map((label, index) => ({ id: index, label }));
  const gammeOptions = ([...new Set(articles.map((article) => article.gamme).filter(Boolean))] as string[])
    .sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }))
    .map((label, index) => ({ id: index, label }));

  return {
    articles,
    depotEPret,
    error,
    nombreParClassification,
    nombreSansRotation,
    totalArticles,
    pourcentageDuTotal,
    seuilClassification,
    fondClassification,
    libelleClassification,
    rotationRows,
    articleOptions,
    categorieOptions,
    gammeOptions,
  };
}
