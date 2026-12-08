import { supabaseServer } from "@/lib/supabase-server";
import {
  FAMILY_SUBGAMMES,
  getFamilySubGamme,
  matchesFamilyGamme,
  ilikePatternForFamily,
} from "./family-lib";
import { remarqueTableauDisponible } from "@/lib/remarque-tableau-commande";
import { getBaseProforma } from "@/lib/commandes";
import {
  type LotsByArticleId,
  fetchLotsByArticleId,
  computeStocksForArticles,
  fetchArticleStocksFromStockPage,
  normalizeArticle,
  indexArticleIdsByKey,
} from "./stock-articles";
import { fetchQtEnCoursConditionnementByArticle } from "./qt-en-cours";

// Donnees du Tableau de commande (une famille = un tableau). Code deplace
// depuis page.tsx pour pouvoir etre reutilise par l'export Excel de toutes
// les familles (une page Next.js ne peut pas exporter autre chose que la page).

export type CommandColumn = {
  key: string;
  // Id de la 1ere commande du groupe (une colonne peut regrouper plusieurs
  // lignes "commandes" - meme camion/proforma partage) - sert d'ancrage pour
  // la note libre, exactement comme client/statut/numero_proforma qui sont
  // deja lus depuis cette 1ere commande du groupe.
  id: number;
  client: string;
  nombre_camion: number | null;
  mode_chargement: string;
  type_tc: string;
  numero_proforma: string;
  statut: string;
  date_ecriture: string | null;
  note: string;
  // Remarque libre (ligne "Remarque", avant "Date commande") ; null = la colonne n'existe pas encore en base (SQL pas execute) : la
  // ligne n'est alors pas affichee
  remarque: string | null;
};

export const EMPTY_TABLE_FAMILIES = new Set<string>([]);

// Some families group their table by article TYPE (Lait, Gel, Pommade,
// EDC...) instead of by a brand/scent sub-gamme.
export const TYPE_GROUPED_FAMILIES = new Set(["SOOPURE"]);
export const TYPE_GROUP_BANNER_CLASS = "bg-[#a6a6a6] text-white";

export function getArticleTypeLabel(article: string) {
  switch (getWhiteSecretArticleRank(article)) {
    case 1:
      return "LAIT";
    case 2:
      return "CREME";
    case 3:
      return "DSR";
    case 4:
      return "HUILE";
    case 5:
      return "SERUM";
    case 6:
      return "SAVON";
    case 7:
      return "GEL";
    case 8:
      return "EDC";
    case 9:
      return "POMMADE";
    case 10:
      return "TALC";
    default:
      return null;
  }
}

export function buildCommandeKey(row: {
  client: string | null;
  mode_chargement: string | null;
  numero_proforma: string | null;
}) {
  const numero = getBaseProforma(String(row.numero_proforma || "").trim());
  if (numero) return `proforma::${numero}`;

  return [
    String(row.client || "").trim(),
    "",
    String(row.mode_chargement || "").trim(),
    numero,
  ].join("||");
}

export function getStatusLabel(statusValue: string | null | undefined) {
  const status = String(statusValue || "").toUpperCase();
  if (status === "STAND") return "STAND";
  if (status === "BL_TRANSFORME") return "BL TRANSFORME";
  return "EN COURS";
}

export function getWhiteSecretArticleRank(article: string) {
  // Strip accents first ("Crème".toUpperCase() is "CRÈME", not "CREME") so
  // accented article names still match their type group instead of falling
  // through to the generic bucket at the end.
  const value = article
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();

  if (value.endsWith("S-H")) return 99;
  if (value.startsWith("LAIT ")) return 1;
  if (value.startsWith("CREME ")) return 2;
  if (value.startsWith("DSR ")) return 3;
  if (value.startsWith("HUILE ")) return 4;
  if (value.startsWith("SERUM ")) return 5;
  if (value.startsWith("SAVON ")) return 6;
  if (value.startsWith("GEL DOUCHE ")) return 7;
  if (value.startsWith("EDC ")) return 8;
  if (value.startsWith("POMMADE ")) return 9;
  if (value.startsWith("TALC ")) return 10;

  return 50;
}

export function getWhiteSecretContenance(article: string) {
  const value = article.toUpperCase();
  const match = value.match(/(\d+(?:[.,]\d+)?)\s*(KG|GRS|G|ML|L)\b/);

  if (!match) return 0;

  const amount = Number(String(match[1]).replace(",", ".")) || 0;
  const unit = match[2];

  if (unit === "L") return amount * 1000;
  if (unit === "KG") return amount * 1000;
  if (unit === "G" || unit === "GRS") return amount;
  return amount;
}

// ---------------------------------------------------------------------------
// Donnees d'UNE famille (ce que le tableau affiche) - utilisees par la page
// d'une famille ET par l'export Excel de toutes les familles, pour que les
// deux restent strictement identiques.
// ---------------------------------------------------------------------------

export type SubGammeInfo = { label: string; bannerClass: string };

export type FamilyTableData = {
  articleRows: string[];
  commandColumns: CommandColumn[];
  quantitiesByArticle: Map<string, Map<string, number>>;
  stockByArticle: Map<string, number>;
  qtEnCoursByArticleKey: Map<string, number>;
  subGammeByArticleKey?: Map<string, SubGammeInfo>;
  // ids des articles finis de la famille, par nom normalise (comme les autres maps) : sert aux colonnes articles de conditionnement
  articleIdsByKey: Map<string, number[]>;
};

type ArticleRowAll = { id: number; nom_article: string | null; gamme: string | null; nature: string | null };

type CommandeAvecLignes = {
  id: number;
  client: string | null;
  statut: string | null;
  mode_chargement: string | null;
  type_tc: string | null;
  numero_proforma: string | null;
  commande_lignes:
    | {
        quantite_demandee: number | null;
        articles:
          | { nom_article: string | null; gamme: string | null }
          | { nom_article: string | null; gamme: string | null }[]
          | null;
      }[]
    | null;
};

type CommandeColonneRow = {
  id: number;
  client: string | null;
  statut: string | null;
  mode_chargement: string | null;
  type_tc: string | null;
  numero_proforma: string | null;
  note_tableau_commande: string | null;
  // Absent de la reponse tant que le SQL de la remarque n'est pas execute
  remarque_tableau_commande?: string | null;
  created_at: string | null;
};

// Tout ce qui ne depend pas de la famille : lu une seule fois, que l'on
// affiche une famille ou qu'on les exporte toutes.
export type SharedFamilyData = {
  articles: ArticleRowAll[];
  commandesAvecLignes: CommandeAvecLignes[];
  commandesColonnes: CommandeColonneRow[];
  qtEnCoursByArticleKey: Map<string, number>;
  // Lots de stock de tous les articles produit fini, si on calcule plusieurs
  // familles (sinon chaque famille lit ses propres lots).
  lotsByArticleId?: LotsByArticleId;
  // Premiere erreur de lecture rencontree (la page l'ignore comme avant ;
  // l'export Excel la remonte pour ne jamais sortir un fichier incomplet).
  error: string | null;
};

// Lecture paginee et ordonnee (PostgREST plafonne une reponse a 1000 lignes ;
// sans ordre fixe une page pouvait sauter ou doubler des articles).
async function fetchAllArticlesRows(): Promise<{ rows: ArticleRowAll[]; error: string | null }> {
  const rows: ArticleRowAll[] = [];
  const pageSize = 1000;
  let from = 0;

  while (true) {
    const { data, error } = await supabaseServer
      .from("articles")
      .select("id, nom_article, gamme, nature")
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) return { rows, error: error.message };

    const chunk = (data as ArticleRowAll[] | null) ?? [];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return { rows, error: null };
}

export async function loadSharedFamilyData(options?: { withLots?: boolean }): Promise<SharedFamilyData> {
  // La remarque n'est lue que si sa colonne existe (SQL de la remarque execute) : une colonne absente ferait echouer toute la lecture
  const avecRemarque = await remarqueTableauDisponible();
  const [articlesResult, commandesAvecLignesResult, commandesColonnesResult, qtEnCoursByArticleKey] =
    await Promise.all([
      fetchAllArticlesRows(),
      supabaseServer
        .from("commandes")
        .select(
          "id, client, statut, mode_chargement, type_tc, numero_proforma, commande_lignes(quantite_demandee, articles(nom_article, gamme))"
        )
        .neq("statut", "LIVREE")
        .order("created_at", { ascending: true }),
      supabaseServer
        .from("commandes")
        .select(
          `id, client, statut, mode_chargement, type_tc, numero_proforma, note_tableau_commande${avecRemarque ? ", remarque_tableau_commande" : ""}, created_at`
        )
        .neq("statut", "LIVREE")
        .order("created_at", { ascending: true }),
      fetchQtEnCoursConditionnementByArticle(),
    ]);

  const articles = articlesResult.rows;
  let lotsByArticleId: LotsByArticleId | undefined;
  if (options?.withLots) {
    const ids = [...new Set(articles.filter((row) => row.nature !== "vrac").map((row) => Number(row.id)))].filter(
      (id) => id > 0
    );
    lotsByArticleId = await fetchLotsByArticleId(ids);
  }

  return {
    articles,
    commandesAvecLignes: (commandesAvecLignesResult.data as CommandeAvecLignes[] | null) ?? [],
    commandesColonnes: (commandesColonnesResult.data as CommandeColonneRow[] | null) ?? [],
    qtEnCoursByArticleKey,
    lotsByArticleId,
    error: articlesResult.error ?? commandesAvecLignesResult.error?.message ?? commandesColonnesResult.error?.message ?? null,
  };
}

// Equivalent du filtre SQL ILIKE '%motif%' utilise avant pour lire les articles
// d'une famille (une gamme vide/NULL ne correspond jamais).
function gammeMatchesIlikePattern(gamme: string | null, pattern: string) {
  if (gamme === null || gamme === undefined) return false;
  const inner = pattern.replace(/^%+/, "").replace(/%+$/, "").toLowerCase();
  return String(gamme).toLowerCase().includes(inner);
}

function buildAllActiveCommandColumns(rows: CommandeColonneRow[]) {
  const columns: CommandColumn[] = [];
  const keySet = new Set<string>();

  for (const commande of rows) {
    const key = buildCommandeKey(commande);
    if (keySet.has(key)) continue;
    keySet.add(key);

    columns.push({
      key,
      id: commande.id,
      client: String(commande.client || "").trim(),
      nombre_camion: Number(commande.type_tc) || 1,
      mode_chargement: String(commande.mode_chargement || "").trim(),
      type_tc: String(commande.type_tc || "").trim(),
      numero_proforma: String(commande.numero_proforma || "").trim(),
      statut: String(commande.statut || "EN_COURS").trim(),
      date_ecriture: commande.created_at,
      note: String(commande.note_tableau_commande || ""),
      // absent de la reponse = colonne pas encore creee en base (null) ; present mais vide = "" (remarque a ecrire)
      remarque: commande.remarque_tableau_commande === undefined ? null : String(commande.remarque_tableau_commande || ""),
    });
  }

  return columns;
}

export async function loadFamilyTableData(
  selectedFamille: string,
  sharedInput?: SharedFamilyData
): Promise<FamilyTableData> {
  const shared = sharedInput ?? (await loadSharedFamilyData());
  const commandColumns = buildAllActiveCommandColumns(shared.commandesColonnes);

  async function stockFor(articles: { id: number | null; nom_article: string | null }[]) {
    return shared.lotsByArticleId
      ? computeStocksForArticles(articles, shared.lotsByArticleId)
      : await fetchArticleStocksFromStockPage(articles);
  }

  if (selectedFamille === "White Secret") {
    const whiteSecretArticles = shared.articles
      .filter((row) => gammeMatchesIlikePattern(row.gamme, "%White Secret%"))
      // Le vrac (matiere non conditionnee) ne se commande jamais - meme
      // regle que le tableau de dispatch camion des autres gammes.
      .filter((row) => row.nature !== "vrac");

    const whiteSecretQuantitiesByArticle = new Map<string, Map<string, number>>();

    for (const commande of shared.commandesAvecLignes) {
      const lignes = (commande.commande_lignes ?? []).filter((ligne) => {
        const relation = ligne.articles;
        const article = Array.isArray(relation) ? relation[0] : relation;
        return String(article?.gamme || "")
          .toLowerCase()
          .includes("white secret");
      });

      if (lignes.length === 0) continue;

      const key = buildCommandeKey(commande);

      // Chaque camion du meme proforma est une ligne "commandes" separee -
      // il faut additionner la quantite de TOUS les camions, pas seulement
      // du premier rencontre.
      for (const ligne of lignes) {
        const relation = ligne.articles;
        const article = Array.isArray(relation) ? relation[0] : relation;
        const articleName = String(article?.nom_article || "").trim();
        const articleKey = normalizeArticle(articleName);
        if (!articleName || !articleKey) continue;

        const rowMap = whiteSecretQuantitiesByArticle.get(articleKey) ?? new Map<string, number>();
        rowMap.set(key, Number(rowMap.get(key) ?? 0) + Number(ligne.quantite_demandee ?? 0));
        whiteSecretQuantitiesByArticle.set(articleKey, rowMap);
      }
    }

    const whiteSecretBodyRows = [
      ...[
        ...new Set(
          whiteSecretArticles
            .map((row) => String(row.nom_article || "").replace(/ /g, "").trim())
            .filter((value) => value.length > 0 && /[A-Za-z0-9]/.test(value))
        ),
      ].sort((a, b) => {
        const rankDiff = getWhiteSecretArticleRank(a) - getWhiteSecretArticleRank(b);
        if (rankDiff !== 0) return rankDiff;

        const contenanceDiff = getWhiteSecretContenance(b) - getWhiteSecretContenance(a);
        if (contenanceDiff !== 0) return contenanceDiff;

        return a.localeCompare(b, "fr", { sensitivity: "base" });
      }),
      "BL TRANSFORME",
      "PRODUCTION EN COURS",
      "STAND(faire les articles commun)",
    ];

    return {
      articleRows: whiteSecretBodyRows,
      commandColumns,
      quantitiesByArticle: whiteSecretQuantitiesByArticle,
      stockByArticle: await stockFor(whiteSecretArticles),
      qtEnCoursByArticleKey: shared.qtEnCoursByArticleKey,
      subGammeByArticleKey: undefined,
      articleIdsByKey: indexArticleIdsByKey(whiteSecretArticles).idsByArticleKey,
    };
  }

  // Famille generique (ni White Secret, ni vide).
  const pattern = ilikePatternForFamily(selectedFamille);
  const genericFamilyArticles = shared.articles
    .filter((row) => gammeMatchesIlikePattern(row.gamme, pattern))
    .filter((row) =>
      matchesFamilyGamme(String(row.gamme || ""), String(row.nom_article || ""), selectedFamille)
    )
    // Le vrac (matiere non conditionnee) n'a pas sa place dans le tableau
    // de dispatch camion - seuls les articles finis/emballes s'y
    // commandent et s'y chargent.
    .filter((row) => row.nature !== "vrac");

  const genericFamilyQuantitiesByArticle = new Map<string, Map<string, number>>();

  for (const commande of shared.commandesAvecLignes) {
    const key = buildCommandeKey(commande);
    const lignes = (commande.commande_lignes ?? []).filter((ligne) => {
      const relation = ligne.articles;
      const article = Array.isArray(relation) ? relation[0] : relation;

      return matchesFamilyGamme(
        String(article?.gamme || ""),
        String(article?.nom_article || ""),
        selectedFamille
      );
    });

    if (lignes.length === 0) continue;

    for (const ligne of lignes) {
      const relation = ligne.articles;
      const article = Array.isArray(relation) ? relation[0] : relation;
      const articleName = String(article?.nom_article || "").trim();
      const articleKey = normalizeArticle(articleName);
      if (!articleKey) continue;

      const rowMap = genericFamilyQuantitiesByArticle.get(articleKey) ?? new Map<string, number>();
      rowMap.set(key, Number(rowMap.get(key) ?? 0) + Number(ligne.quantite_demandee ?? 0));
      genericFamilyQuantitiesByArticle.set(articleKey, rowMap);
    }
  }

  // For parent-family buttons that cover several real gammes (see
  // FAMILY_SUBGAMMES), remember which sub-gamme each article belongs to so
  // the table can show a colored banner between groups.
  const genericFamilySubGammeByArticleKey = new Map<string, SubGammeInfo>();

  if (TYPE_GROUPED_FAMILIES.has(selectedFamille)) {
    for (const row of genericFamilyArticles) {
      const articleName = String(row.nom_article || "").replace(/ /g, "").trim();
      const typeLabel = getArticleTypeLabel(articleName);
      if (!typeLabel) continue;

      const articleKey = normalizeArticle(articleName);
      if (articleKey) {
        genericFamilySubGammeByArticleKey.set(articleKey, {
          label: typeLabel,
          bannerClass: TYPE_GROUP_BANNER_CLASS,
        });
      }
    }
  } else if (FAMILY_SUBGAMMES[selectedFamille]) {
    for (const row of genericFamilyArticles) {
      const subGamme = getFamilySubGamme(selectedFamille, String(row.gamme || ""));
      if (!subGamme) continue;

      const articleKey = normalizeArticle(String(row.nom_article || "").replace(/ /g, "").trim());
      if (articleKey) {
        genericFamilySubGammeByArticleKey.set(articleKey, subGamme);
      }
    }
  }

  const genericFamilyArticleRows = [
    ...new Set(
      genericFamilyArticles
        .map((row) => String(row.nom_article || "").replace(/ /g, "").trim())
        .filter((value) => value.length > 0 && /[A-Za-z0-9]/.test(value))
    ),
  ].sort((a, b) => {
    const subGammeOrder = FAMILY_SUBGAMMES[selectedFamille];
    if (subGammeOrder) {
      const labelA = genericFamilySubGammeByArticleKey.get(normalizeArticle(a))?.label;
      const labelB = genericFamilySubGammeByArticleKey.get(normalizeArticle(b))?.label;
      const indexA = labelA ? subGammeOrder.findIndex((entry) => entry.label === labelA) : 99;
      const indexB = labelB ? subGammeOrder.findIndex((entry) => entry.label === labelB) : 99;
      if (indexA !== indexB) return indexA - indexB;
    }

    const rankDiff = getWhiteSecretArticleRank(a) - getWhiteSecretArticleRank(b);
    if (rankDiff !== 0) return rankDiff;

    const contenanceDiff = getWhiteSecretContenance(b) - getWhiteSecretContenance(a);
    if (contenanceDiff !== 0) return contenanceDiff;

    return a.localeCompare(b, "fr", { sensitivity: "base" });
  });

  return {
    articleRows: genericFamilyArticleRows,
    commandColumns,
    quantitiesByArticle: genericFamilyQuantitiesByArticle,
    stockByArticle: await stockFor(genericFamilyArticles),
    qtEnCoursByArticleKey: shared.qtEnCoursByArticleKey,
    subGammeByArticleKey: genericFamilySubGammeByArticleKey,
    articleIdsByKey: indexArticleIdsByKey(genericFamilyArticles).idsByArticleKey,
  };
}
