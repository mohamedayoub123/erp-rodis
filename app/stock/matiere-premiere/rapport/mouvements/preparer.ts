// Rapport des mouvements matiere premiere : lectures et calculs.

import { fetchAllRowsParallel } from "@/lib/fetch-all-rows-parallel";
import { supabaseServer } from "@/lib/supabase-server";
import { getMonthKey } from "@/lib/dates";
import type { YearMonthRow } from "@/app/_components/entree-sortie-chart";

type SortieRow = {
  id: number;
  article_id: number | null;
  date_jour: string | null;
  qte_sortie: number;
  articles_matiere_premiere: {
    nom_article: string;
    categorie: string | null;
    gamme: string | null;
  } | null;
};

type ArticleStatsRow = {
  article_id: number | null;
  nom_article: string;
  categorie: string | null;
  gamme: string | null;
  total_sorti: number;
  by_month: Record<string, number>;
  stock_actuel: number;
  sortie_6_mois: number;
  sortie_12_mois: number;
};

type ArticleMpRow = { id: number; nom_article: string; categorie: string | null; gamme: string | null };

type StockActuelRow = { article_id: number; stock_actuel: number };

// Stock actuel calcule directement en base (fonction stock_actuel_mp_rows,
// voir scripts/sql/add_stock_actuel_rpcs.sql) - meme fonction/meme
// pagination que la page Stock Actuel MP, pour rester coherent.
async function fetchStockActuelMp(): Promise<StockActuelRow[]> {
  const pageSize = 1000;
  const rows: StockActuelRow[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await supabaseServer.rpc("stock_actuel_mp_rows").range(from, from + pageSize - 1);
    if (error) return rows;
    const chunk = (data ?? []) as StockActuelRow[];
    rows.push(...chunk);
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

export const PAGE_SIZE = 100;

export async function preparerRapport({ articleQ, from, to }: { articleQ: string; from: number; to: number }) {
  // Tous les articles MP (id, nom, categorie, gamme) : PostgREST plafonne chaque requete a ~1000 lignes, donc
  // toutes les pages partent en parallele (compte exact d'abord) via fetchAllRowsParallel. Sert aux suggestions
  // du filtre ET a retrouver les articles qui correspondent a ce qui est tape.
  const allArticlesData = await fetchAllRowsParallel<ArticleMpRow>(
    () => supabaseServer.from("articles_matiere_premiere").select("id", { count: "exact", head: true }),
    (from, to) =>
      supabaseServer
        .from("articles_matiere_premiere")
        .select("id, nom_article, categorie, gamme")
        .order("nom_article", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to)
  );

  // Filtre article : si le texte est EXACTEMENT le nom d'un article (ce qu'on obtient en le choisissant dans la
  // liste), on ne montre QUE cet article - pas les autres articles dont le nom contient ce texte. Sinon (texte
  // partiel), tous les articles dont le nom, la categorie ou la gamme contient ce texte.
  const articleQLower = articleQ.toLowerCase();
  const articlesExacts = articleQ
    ? allArticlesData.filter((article) => article.nom_article.trim().toLowerCase() === articleQLower)
    : [];
  const matchingArticleIds: number[] = !articleQ
    ? []
    : articlesExacts.length > 0
      ? articlesExacts.map((article) => article.id)
      : allArticlesData
          .filter((article) =>
            [article.nom_article, article.categorie, article.gamme].some((valeur) =>
              (valeur || "").toLowerCase().includes(articleQLower)
            )
          )
          .map((article) => article.id);
  const matchingArticleIdSet = new Set(matchingArticleIds);

  // PostgREST plafonne chaque requete a son max-rows interne (~1000) peu
  // importe le .range() demande - il faut paginer, sinon la plupart des
  // sorties sont silencieusement absentes des statistiques. Sans filtre
  // article, cette table a 40 000+ lignes de sortie (~41 pages) : une
  // pagination SEQUENTIELLE (une page apres l'autre) prenait a elle seule
  // 50 sec+ - toutes les pages partent maintenant en parallele (compte exact
  // d'abord, puis chaque .range() lance d'un coup) via fetchAllRowsParallel.
  function buildSortiesQuery(from: number, to: number) {
    let query = supabaseServer
      .from("lots_stock_matiere_premiere")
      .select(
        "id, article_id, date_jour, qte_sortie, articles_matiere_premiere!inner(nom_article, categorie, gamme)"
      )
      .gt("qte_sortie", 0)
      .order("date_jour", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);

    if (articleQ) {
      query = matchingArticleIds.length === 0 ? query.eq("article_id", -1) : query.in("article_id", matchingArticleIds);
    }

    return query;
  }

  function buildSortiesCountQuery() {
    let query = supabaseServer
      .from("lots_stock_matiere_premiere")
      .select("id", { count: "exact", head: true })
      .gt("qte_sortie", 0);

    if (articleQ) {
      query = matchingArticleIds.length === 0 ? query.eq("article_id", -1) : query.in("article_id", matchingArticleIds);
    }

    return query;
  }

  const today = new Date().toISOString().slice(0, 10);
  const sixMonthsAgo = new Date();
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
  const sixMonthsAgoIso = sixMonthsAgo.toISOString().slice(0, 10);
  const twelveMonthsAgo = new Date();
  twelveMonthsAgo.setMonth(twelveMonthsAgo.getMonth() - 12);
  const twelveMonthsAgoIso = twelveMonthsAgo.toISOString().slice(0, 10);

  // sortiesResult/stockActuelRows sont totalement independants - partis en parallele plutot qu'en cascade.
  const [sortiesResult, stockActuelRows] = await Promise.all([
    (async (): Promise<{ rows: SortieRow[]; fetchError: { message: string } | null }> => {
      try {
        const rows = await fetchAllRowsParallel<SortieRow>(buildSortiesCountQuery, (from, to) =>
          buildSortiesQuery(from, to).then(
            (res) => res as unknown as { data: SortieRow[] | null; error: { message: string } | null }
          )
        );
        return { rows, fetchError: null };
      } catch (e) {
        return { rows: [], fetchError: { message: e instanceof Error ? e.message : "Erreur inconnue." } };
      }
    })(),
    fetchStockActuelMp(),
  ]);

  const rows = sortiesResult.rows;
  const error = sortiesResult.fetchError;
  const articleSuggestions = allArticlesData.map((article) => article.nom_article);
  const stockActuelByArticleId = new Map(stockActuelRows.map((row) => [row.article_id, row.stock_actuel]));

  const statsMap = new Map<string, ArticleStatsRow>();
  // Base = TOUS les articles MP (pas seulement ceux qui ont deja une
  // sortie) - un article jamais sorti apparait quand meme, avec des
  // colonnes a 0, plutot que d'etre completement invisible.
  for (const article of allArticlesData) {
    statsMap.set(String(article.id), {
      article_id: article.id,
      nom_article: article.nom_article,
      categorie: article.categorie,
      gamme: article.gamme,
      total_sorti: 0,
      by_month: {},
      stock_actuel: stockActuelByArticleId.get(article.id) ?? 0,
      sortie_6_mois: 0,
      sortie_12_mois: 0,
    });
  }
  const sortie6MoisByArticleId = new Map<string, number>();
  const sortie12MoisByArticleId = new Map<string, number>();
  const monthSet = new Set<string>();

  for (const row of rows) {
    const monthKey = getMonthKey(row.date_jour);
    if (!monthKey) continue;

    monthSet.add(monthKey);

    const articleKey = String(row.article_id ?? `na-${row.articles_matiere_premiere?.nom_article || row.id}`);
    const qteSortie = Number(row.qte_sortie ?? 0);
    if (row.date_jour && row.date_jour >= twelveMonthsAgoIso && row.date_jour <= today) {
      sortie12MoisByArticleId.set(articleKey, (sortie12MoisByArticleId.get(articleKey) ?? 0) + qteSortie);
      if (row.date_jour >= sixMonthsAgoIso) {
        sortie6MoisByArticleId.set(articleKey, (sortie6MoisByArticleId.get(articleKey) ?? 0) + qteSortie);
      }
    }
    const current =
      statsMap.get(articleKey) ??
      ({
        article_id: row.article_id,
        nom_article: row.articles_matiere_premiere?.nom_article || "-",
        categorie: row.articles_matiere_premiere?.categorie || null,
        gamme: row.articles_matiere_premiere?.gamme || null,
        total_sorti: 0,
        by_month: {},
        stock_actuel: row.article_id ? (stockActuelByArticleId.get(row.article_id) ?? 0) : 0,
        sortie_6_mois: 0,
        sortie_12_mois: 0,
      } satisfies ArticleStatsRow);

    current.total_sorti += Number(row.qte_sortie ?? 0);
    current.by_month[monthKey] =
      Number(current.by_month[monthKey] ?? 0) + Number(row.qte_sortie ?? 0);

    statsMap.set(articleKey, current);
  }

  // Sortie 6/12 mois attachees apres coup (les 2 maps se remplissent au fil
  // de la meme boucle que by_month/total_sorti juste au-dessus).
  for (const [articleKey, statRow] of statsMap.entries()) {
    statRow.sortie_6_mois = sortie6MoisByArticleId.get(articleKey) ?? 0;
    statRow.sortie_12_mois = sortie12MoisByArticleId.get(articleKey) ?? 0;
  }

  const monthColumns = [...monthSet].sort().reverse().slice(0, 12).reverse();
  // Avec un filtre article, seuls les articles qui correspondent sont listes (avant : les 100 premiers articles
  // de toute la base apparaissaient aussi, vides, sous le bon article).
  const allStatsRows = [...statsMap.values()]
    .filter((row) => !articleQ || (row.article_id !== null && matchingArticleIdSet.has(row.article_id)))
    .sort((a, b) => b.sortie_12_mois - a.sortie_12_mois);
  const pagedRows = allStatsRows.slice(from, to + 1);
  const totalRows = allStatsRows.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / PAGE_SIZE));
  const totalSortiVisible = pagedRows.reduce((sum, row) => sum + Number(row.total_sorti ?? 0), 0);
  const effectiveError = error;
  const showChartOnly = articleQ.length > 0;

  // Entree ET sortie, par annee et par mois, pour chaque article affiche
  // ci-dessous dans la vue detaillee (showChartOnly) - la table de synthese
  // plus haut reste volontairement sortie-seule, ce graphique/tableau
  // croise couvre les 2 mouvements avec plusieurs annees comparables.
  const yearMonthRowsByArticle = new Map<number, YearMonthRow[]>();
  if (showChartOnly && pagedRows.length > 0) {
    const chartArticleIds = pagedRows
      .map((row) => row.article_id)
      .filter((id): id is number => id !== null);

    if (chartArticleIds.length > 0) {
      type MovementRow = { article_id: number | null; date_jour: string | null; qte_entree: number; qte_sortie: number };
      const movementRows = await fetchAllRowsParallel<MovementRow>(
        () =>
          supabaseServer
            .from("lots_stock_matiere_premiere")
            .select("id", { count: "exact", head: true })
            .in("article_id", chartArticleIds),
        (from, to) =>
          supabaseServer
            .from("lots_stock_matiere_premiere")
            .select("article_id, date_jour, qte_entree, qte_sortie")
            .in("article_id", chartArticleIds)
            .order("id", { ascending: true })
            .range(from, to)
      );

      const byArticleYearMonth = new Map<number, Map<string, { entree: number; sortie: number }>>();
      for (const row of movementRows) {
        if (!row.article_id || !row.date_jour) continue;
        const [yearStr, monthStr] = row.date_jour.split("-");
        const key = `${yearStr}-${monthStr}`;
        const byYearMonth = byArticleYearMonth.get(row.article_id) ?? new Map();
        const current = byYearMonth.get(key) ?? { entree: 0, sortie: 0 };
        current.entree += Number(row.qte_entree ?? 0);
        current.sortie += Number(row.qte_sortie ?? 0);
        byYearMonth.set(key, current);
        byArticleYearMonth.set(row.article_id, byYearMonth);
      }

      for (const [articleId, byYearMonth] of byArticleYearMonth.entries()) {
        const list: YearMonthRow[] = [...byYearMonth.entries()].map(([key, totals]) => {
          const [year, month] = key.split("-");
          return { year: Number(year), month: Number(month), entree: totals.entree, sortie: totals.sortie };
        });
        yearMonthRowsByArticle.set(articleId, list);
      }
    }
  }

  return {
    today,
    articleSuggestions,
    monthColumns,
    pagedRows,
    totalRows,
    totalPages,
    totalSortiVisible,
    effectiveError,
    showChartOnly,
    yearMonthRowsByArticle,
  };
}
