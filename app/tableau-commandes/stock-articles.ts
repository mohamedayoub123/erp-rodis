// Le stock produit fini par article, compte comme la page Stock mais pour le Depot A SEULEMENT (demande du 2026-12-09 : le stock
// des produits finis est celui du Depot A). Le depot d'un mouvement est son depot_id, sinon le depot par defaut de son article
// (meme regle que la page du depot et que stock_by_article_depot_mp). Un mouvement sans depot, sur un article sans depot par
// defaut, n'est dans aucun depot : il ne compte pas.

import { supabaseServer } from "@/lib/supabase-server";
import { decouper } from "@/lib/decouper";

export const DEPOT_PRODUIT_FINI = "Depot A";

export function normalizeArticle(value: string) {
  return (value || "").replace(/\u00a0/g, "").trim().toUpperCase();
}

export type StockPageRawRow = {
  id: number;
  article_id: number | null;
  numero_lot: string | null;
  date_jour: string | null;
  qte_entree: number | null;
  qte_sortie: number | null;
  depot_id?: number | null;
};

export function computeCurrentStockLikeStockPage(rows: StockPageRawRow[]) {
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

  const sortedAscending = [...displaySourceRows].sort((a, b) => {
    const dateA = a.date_jour ? new Date(a.date_jour).getTime() : 0;
    const dateB = b.date_jour ? new Date(b.date_jour).getTime() : 0;

    if (dateA !== dateB) {
      return dateA - dateB;
    }

    return a.id - b.id;
  });

  // Single ascending pass with a running per-article total: the cumulative
  // value after processing the last (most recent) row is the current stock,
  // equivalent to sorting descending and reading the top row but in O(n).
  const runningByArticle = new Map<number, number>();
  let latestStock = 0;

  for (const row of sortedAscending) {
    const previousArticle = row.article_id ? runningByArticle.get(row.article_id) ?? 0 : 0;
    const mouvement = Number(row.qte_entree ?? 0) - Number(row.qte_sortie ?? 0);
    const stockArticle = previousArticle + mouvement;

    if (row.article_id) {
      runningByArticle.set(row.article_id, stockArticle);
    }

    latestStock = stockArticle;
  }

  return Number(latestStock ?? 0);
}

// ---------------------------------------------------------------------------
// Stock actuel par article (meme calcul que la page Stock) - decoupe en deux
// etapes (lire les lots, puis calculer) pour pouvoir lire les lots UNE seule
// fois quand on calcule plusieurs familles d'un coup (export de toutes les
// familles).
// ---------------------------------------------------------------------------

export type LotsByArticleId = Map<number, StockPageRawRow[]>;

export function indexArticleIdsByKey(articleRows: { id: number | null; nom_article: string | null }[]) {
  const normalizedTargets = [
    ...new Set(
      articleRows
        .map((row) => normalizeArticle(String(row.nom_article || "")))
        .filter((value) => value.length > 0)
    ),
  ];

  const idsByArticleKey = new Map<string, number[]>();
  for (const row of articleRows) {
    const articleKey = normalizeArticle(String(row.nom_article || ""));
    const articleId = Number(row.id ?? 0);

    if (!articleKey || articleId <= 0) continue;

    const currentIds = idsByArticleKey.get(articleKey) ?? [];
    currentIds.push(articleId);
    idsByArticleKey.set(articleKey, currentIds);
  }

  return { normalizedTargets, idsByArticleKey };
}

// Numero du depot des produits finis, et depot par defaut de chaque article demande (lus par paquets : une liste .in() trop longue
// echoue sans bruit). Une erreur de lecture est levee : jamais un stock a 0 qui ferait croire a un manque.
async function lireDepotProduitFini(unionIds: number[]): Promise<{ depotId: number; depotParDefaut: Map<number, number | null> }> {
  const { data: depot, error: erreurDepot } = await supabaseServer.from("depots").select("id").eq("nom", DEPOT_PRODUIT_FINI).maybeSingle();
  if (erreurDepot) throw new Error(erreurDepot.message);
  const depotId = (depot as { id: number } | null)?.id;
  if (!depotId) throw new Error(`Depot "${DEPOT_PRODUIT_FINI}" introuvable`);

  const depotParDefaut = new Map<number, number | null>();
  for (const paquet of decouper(unionIds, 500)) {
    const { data, error } = await supabaseServer.from("articles").select("id, depot_id").in("id", paquet);
    if (error) throw new Error(error.message);
    for (const ligne of (data as { id: number; depot_id: number | null }[] | null) ?? []) depotParDefaut.set(Number(ligne.id), ligne.depot_id ?? null);
  }
  return { depotId, depotParDefaut };
}

export async function fetchLotsByArticleId(unionIds: number[]): Promise<LotsByArticleId> {
  const lotsByArticleId: LotsByArticleId = new Map();
  if (unionIds.length === 0) return lotsByArticleId;
  const { depotId, depotParDefaut } = await lireDepotProduitFini(unionIds);

  // Pour un rapport toutes-familles, unionIds couvre quasiment tous les
  // articles PF - le nombre de lignes lots_stock correspondantes peut
  // depasser 15 000-20 000 (confirme en pratique), soit 15-20 pages. Les
  // recuperer une par une (boucle while sequentielle) faisait un
  // aller-retour reseau apres l'autre - mesure : ~5s a lui seul, l'essentiel
  // du temps de chargement de la page "Article manquant". Les pages sont
  // independantes (chaque article est re-trie individuellement plus bas par
  // computeCurrentStockLikeStockPage, donc l'ordre d'arrivee entre pages
  // n'a aucune importance) : on demande d'abord le nombre total de lignes
  // (requete "count" tres legere, sans transfert de donnees), puis on tire
  // toutes les pages en parallele.
  const pageSize = 1000;
  const { count: totalLotsCount, error: countError } = await supabaseServer
    .from("lots_stock")
    .select("id", { count: "exact", head: true })
    .in("article_id", unionIds);

  if (countError) {
    throw new Error(countError.message);
  }

  const pageCount = Math.max(1, Math.ceil((totalLotsCount ?? 0) / pageSize));

  const pages = await Promise.all(
    Array.from({ length: pageCount }, (_, pageIndex) => {
      const from = pageIndex * pageSize;
      return supabaseServer
        .from("lots_stock")
        .select("id, article_id, numero_lot, date_jour, qte_entree, qte_sortie, depot_id")
        .in("article_id", unionIds)
        .order("date_jour", { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + pageSize - 1);
    })
  );

  // Group once by article_id instead of re-scanning the whole lots list per
  // article (that was O(articles x lots), very slow once there are a few
  // hundred distinct articles across all families).
  for (const { data, error } of pages) {
    if (error) {
      throw new Error(error.message);
    }
    for (const row of (data as StockPageRawRow[] | null) ?? []) {
      const articleId = Number(row.article_id ?? 0);
      if (!articleId) continue;
      // Seul le Depot A compte : le depot du mouvement, sinon celui de l'article
      if ((row.depot_id ?? depotParDefaut.get(articleId) ?? null) !== depotId) continue;
      const list = lotsByArticleId.get(articleId) ?? [];
      list.push(row);
      lotsByArticleId.set(articleId, list);
    }
  }

  return lotsByArticleId;
}

export function computeStocksForArticles(
  articleRows: { id: number | null; nom_article: string | null }[],
  lotsByArticleId: LotsByArticleId
) {
  const { normalizedTargets, idsByArticleKey } = indexArticleIdsByKey(articleRows);
  const stockByArticle = new Map<string, number>();

  for (const articleKey of normalizedTargets) {
    const ids = idsByArticleKey.get(articleKey) ?? [];
    const relevantRows = ids.flatMap((id) => lotsByArticleId.get(id) ?? []);
    stockByArticle.set(articleKey, computeCurrentStockLikeStockPage(relevantRows));
  }

  return stockByArticle;
}

export async function fetchArticleStocksFromStockPage(
  articleRows: { id: number | null; nom_article: string | null }[]
) {
  const { idsByArticleKey } = indexArticleIdsByKey(articleRows);
  const unionIds = [...new Set([...idsByArticleKey.values()].flat().filter((value) => value > 0))];
  const lotsByArticleId = await fetchLotsByArticleId(unionIds);
  return computeStocksForArticles(articleRows, lotsByArticleId);
}
