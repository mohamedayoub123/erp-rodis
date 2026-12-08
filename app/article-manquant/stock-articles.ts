// Article manquant : le stock actuel de chaque article, compte comme sur la page Stock.

import { supabaseServer } from "@/lib/supabase-server";

type StockPageRawRow = {
  id: number;
  article_id: number | null;
  numero_lot: string | null;
  date_jour: string | null;
  qte_entree: number | null;
  qte_sortie: number | null;
};

export function normalizeArticle(value: string) {
  return String(value || "").replace(/\u00a0/g, "").trim().toUpperCase();
}

export function familyMatches(gamme: string, family: string) {
  const gammeLower = String(gamme || "").toLowerCase();
  if (family === "White Secret") {
    return gammeLower.includes("white secret");
  }
  return gammeLower.includes(family.toLowerCase());
}

function computeCurrentStockLikeStockPage(rows: StockPageRawRow[]) {
  const displaySourceRows = rows.flatMap((row) => {
    const splitRows: StockPageRawRow[] = [];

    if (Number(row.qte_entree ?? 0) > 0) {
      splitRows.push({
        ...row,
        qte_sortie: 0,
      });
    }

    if (Number(row.qte_sortie ?? 0) > 0) {
      splitRows.push({
        ...row,
        qte_entree: 0,
      });
    }

    if (splitRows.length === 0) {
      splitRows.push(row);
    }

    return splitRows;
  });

  const rowsWithStock = [...displaySourceRows]
    .sort((a, b) => {
      const dateA = a.date_jour ? new Date(a.date_jour).getTime() : 0;
      const dateB = b.date_jour ? new Date(b.date_jour).getTime() : 0;

      if (dateA !== dateB) {
        return dateA - dateB;
      }

      // A date egale, une entree precede toujours une sortie : sinon le
      // solde cumulatif peut passer par une valeur negative artificielle
      // le temps d'une seule journee, meme quand le stock reel ne l'a
      // jamais ete (l'id ne reflete pas l'ordre reel des mouvements).
      const entreeA = Number(a.qte_entree ?? 0) > 0 ? 0 : 1;
      const entreeB = Number(b.qte_entree ?? 0) > 0 ? 0 : 1;
      if (entreeA !== entreeB) return entreeA - entreeB;

      return a.id - b.id;
    })
    .reduce<Array<StockPageRawRow & { stock_article: number }>>((acc, row) => {
      const previousArticle = row.article_id
        ? acc.filter((item) => item.article_id === row.article_id).at(-1)?.stock_article ?? 0
        : 0;

      const mouvement = Number(row.qte_entree ?? 0) - Number(row.qte_sortie ?? 0);
      const stockArticle = previousArticle + mouvement;

      acc.push({
        ...row,
        stock_article: stockArticle,
      });

      return acc;
    }, [])
    .sort((a, b) => {
      const dateA = a.date_jour ? new Date(a.date_jour).getTime() : 0;
      const dateB = b.date_jour ? new Date(b.date_jour).getTime() : 0;

      if (dateB !== dateA) {
        return dateB - dateA;
      }

      return b.id - a.id;
    });

  return Number(rowsWithStock[0]?.stock_article ?? 0);
}

export async function fetchArticleStocksFromStockPage(articleRows: { id: number | null; nom_article: string | null }[]) {
  const normalizedTargets = [
    ...new Set(
      articleRows
        .map((row) => normalizeArticle(String(row.nom_article || "")))
        .filter((value) => value.length > 0)
    ),
  ];

  if (normalizedTargets.length === 0) {
    return new Map<string, number>();
  }

  const idsByArticleKey = new Map<string, number[]>();
  for (const row of articleRows) {
    const articleKey = normalizeArticle(String(row.nom_article || ""));
    const articleId = Number(row.id ?? 0);

    if (!articleKey || articleId <= 0) continue;

    const currentIds = idsByArticleKey.get(articleKey) ?? [];
    currentIds.push(articleId);
    idsByArticleKey.set(articleKey, currentIds);
  }

  const unionIds = [...new Set([...idsByArticleKey.values()].flat().filter((value) => value > 0))];

  if (unionIds.length === 0) {
    return new Map<string, number>(normalizedTargets.map((key) => [key, 0]));
  }

  const allLots: StockPageRawRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("lots_stock")
      .select("id, article_id, numero_lot, date_jour, qte_entree, qte_sortie")
      .in("article_id", unionIds)
      .order("date_jour", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) {
      throw new Error(error.message);
    }

    const chunk = (data as StockPageRawRow[] | null) ?? [];
    allLots.push(...chunk);

    if (chunk.length < pageSize) {
      break;
    }

    from += pageSize;
  }

  const stockByArticle = new Map<string, number>();

  for (const articleKey of normalizedTargets) {
    const ids = new Set(idsByArticleKey.get(articleKey) ?? []);
    const relevantRows = allLots.filter((row) => ids.has(Number(row.article_id ?? 0)));
    stockByArticle.set(articleKey, computeCurrentStockLikeStockPage(relevantRows));
  }

  return stockByArticle;
}
