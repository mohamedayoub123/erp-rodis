// Les lectures faites au moment d'enregistrer une commande : articles, quantites deja reservees, stock disponible.

import { supabaseServer } from "@/lib/supabase-server";
import { monthsBetween } from "@/lib/dates";

type StockSummaryRow = {
  article_id: number;
  article_normalise: string;
  stock_total: number;
  stock_2_mois: number;
  stock_4_mois: number;
  stock_6_mois: number;
};

type LotAvailabilityRow = {
  id: number;
  article_id: number;
  numero_lot: string | null;
  code_normalise: string | null;
  date_jour: string | null;
  chambre: string | null;
  stock_restant: number;
  date_fabrication: string | null;
  code_pays?: string | null;
  qte_entree?: number | null;
  qte_sortie?: number | null;
};

type ReservedArticleRow = {
  article_id: number;
  quantite_chargee: number;
};

export async function getReservedByArticle(excludeCommandeId?: number) {
  const rows: ReservedArticleRow[] = [];
  let from = 0;
  const pageSize = 1000;

  // PostgREST plafonne chaque requete a ~1000 lignes quel que soit le
  // nombre demande - sans cette boucle, le stock reserve au-dela de la
  // 1000e ligne etait ignore, ce qui pouvait entrainer une survente.
  while (true) {
    let query = supabaseServer
      .from("fifo_resultats")
      .select("article_id, quantite_chargee, commandes!inner(statut)")
      .neq("commandes.statut", "LIVREE")
      // Sans ordre explicite, la pagination range() peut sauter des lignes
      // entre 2 pages sur une table active (meme correctif que dans
      // app/commandes/[id]/page.tsx, confirme responsable d'un stock
      // "disponible" affiche a tort) - ici ca pourrait faire calculer un
      // stock reserve trop bas et donc surallouer du stock au dispatch FIFO.
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);

    if (excludeCommandeId) {
      query = query.neq("commande_id", excludeCommandeId);
    }

    const { data, error } = await query;

    if (error) {
      throw new Error(error.message);
    }

    const chunk = (data as ReservedArticleRow[] | null) ?? [];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  const reservedMap = new Map<number, number>();

  for (const row of rows) {
    reservedMap.set(
      row.article_id,
      (reservedMap.get(row.article_id) ?? 0) + Number(row.quantite_chargee ?? 0)
    );
  }

  return reservedMap;
}

async function fetchLotsStockRows<T>(
  selectClause: string,
  articleIds?: number[]
): Promise<T[]> {
  const rows: T[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    let query = supabaseServer
      .from("lots_stock")
      .select(selectClause)
      .order("date_jour", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);

    if (articleIds && articleIds.length > 0) {
      query = query.in("article_id", articleIds);
    }

    const { data, error } = await query;

    if (error) {
      throw new Error(error.message);
    }

    const currentRows = (data as T[] | null) ?? [];
    rows.push(...currentRows);

    if (currentRows.length < pageSize) {
      break;
    }

    from += pageSize;
  }

  return rows;
}

// Le solde d'un lot (article_id + code_normalise/numero_lot) doit etre calcule
// en additionnant TOUTES ses lignes avant de regarder son age - sinon une
// grosse entree ancienne (ex: solde d'ouverture importe en vrac, date
// factice) et ses sorties recentes (date_fabrication recente) finissent
// dans des tranches d'age differentes et faussent completement le calcul
// (une tranche peut meme devenir negative). Regle "plus ancienne date
// gagne" pour la date representative du lot, comme partout ailleurs.
export async function getArticleAvailabilityMap(articleIds?: number[]) {
  const data = await fetchLotsStockRows<LotAvailabilityRow>(
    "article_id, numero_lot, code_normalise, date_fabrication, qte_entree, qte_sortie",
    articleIds
  );

  const lotBalances = new Map<
    string,
    { article_id: number; qty: number; date_fabrication: string | null }
  >();

  for (const row of data) {
    if (!row.article_id) continue;

    const key = buildLotAvailabilityKey(row.article_id, row.code_normalise || row.numero_lot);
    const current = lotBalances.get(key) ?? {
      article_id: row.article_id,
      qty: 0,
      date_fabrication: row.date_fabrication,
    };

    current.qty += Number(row.qte_entree ?? 0) - Number(row.qte_sortie ?? 0);

    if (
      row.date_fabrication &&
      (!current.date_fabrication ||
        new Date(row.date_fabrication).getTime() < new Date(current.date_fabrication).getTime())
    ) {
      current.date_fabrication = row.date_fabrication;
    }

    lotBalances.set(key, current);
  }

  const today = new Date();
  const stockMap = new Map<number, StockSummaryRow>();

  for (const lot of lotBalances.values()) {
    if (lot.qty <= 0) continue;

    const current = stockMap.get(lot.article_id) ?? {
      article_id: lot.article_id,
      article_normalise: "",
      stock_total: 0,
      stock_2_mois: 0,
      stock_4_mois: 0,
      stock_6_mois: 0,
    };

    current.stock_total += lot.qty;

    if (lot.date_fabrication) {
      const ageMonths = monthsBetween(new Date(lot.date_fabrication), today);

      if (ageMonths <= 2) current.stock_2_mois += lot.qty;
      if (ageMonths <= 4) current.stock_4_mois += lot.qty;
      if (ageMonths <= 6) current.stock_6_mois += lot.qty;
    }

    stockMap.set(lot.article_id, current);
  }

  return stockMap;
}

function buildLotAvailabilityKey(articleId: number | null, codeOrLot: string | null | undefined) {
  return `${articleId ?? 0}::${String(codeOrLot || "").trim().toUpperCase()}`;
}

export async function fetchAllArticlesForCreateManualCommande() {
  const rows: { id: number; nom_article: string; article_normalise: string }[] = [];
  let from = 0;
  const pageSize = 1000;

  // PostgREST plafonne chaque requete a ~1000 lignes quel que soit le
  // nombre demande - sans cette boucle, les articles au-dela du 1000e
  // etaient introuvables lors de la creation manuelle d'une commande.
  while (true) {
    const { data, error } = await supabaseServer
      .from("articles")
      .select("id, nom_article, article_normalise")
      .range(from, from + pageSize - 1);

    if (error) return { data: rows, error };

    const chunk = (data ?? []) as { id: number; nom_article: string; article_normalise: string }[];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return { data: rows, error: null };
}

export async function fetchAllArticlesForUpdateManualCommande() {
  const rows: { id: number; article_normalise: string }[] = [];
  let from = 0;
  const pageSize = 1000;

  // PostgREST plafonne chaque requete a ~1000 lignes quel que soit le
  // nombre demande - sans cette boucle, les articles au-dela du 1000e
  // etaient introuvables lors de la modification d'une commande.
  while (true) {
    const { data, error } = await supabaseServer
      .from("articles")
      .select("id, article_normalise")
      .range(from, from + pageSize - 1);

    if (error) return { data: rows, error };

    const chunk = (data ?? []) as { id: number; article_normalise: string }[];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return { data: rows, error: null };
}
