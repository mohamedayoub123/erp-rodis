// Statistique matiere premiere : les lectures en base.

import { supabaseServer } from "@/lib/supabase-server";
import {
  type LiveAggregates,
  computeLiveAggregates,
  type RapportRow,
  matchedArticleIdsForRows,
  mapRapportRowsToLive,
} from "./calculs";
import type { RapportRowWithLive } from "./rapport-table";

// Pagine (offset/limit) au lieu d'un simple select().in(...) sans limite -
// Supabase plafonne une reponse a 1000 lignes par defaut, ce qui tronque
// silencieusement le resultat des qu'un article a beaucoup de lignes liees.
// IMPORTANT : .order("id") est obligatoire ici - sans tri stable, Postgres
// ne garantit pas le meme ordre de lignes entre deux requetes .range()
// separees, ce qui peut faire apparaitre la MEME ligne sur 2 pages a la
// fois (doublon silencieux). C'est ce qui causait un stock faux (calcule 2
// a 3x trop grand/negatif) des qu'une gamme depassait 1000 lignes de stock
// cumulees sur tous ses articles (ex: BASE RED GRAPE 338454 sur WHITE
// SECRET, confirme par comparaison avec une requete directe sans .in()).
// Recupere la 1ere page + le compte total (count: "exact", filtre inclus),
// puis toutes les pages restantes EN PARALLELE (Promise.all) au lieu d'une
// boucle sequentielle qui attend chaque page avant de demander la
// suivante - une gamme avec beaucoup de mouvements de stock (ex: MP COSM)
// peut avoir 8-10 pages, ce qui prenait 8-10 allers-retours l'un apres
// l'autre (source principale de lenteur a l'ouverture de la page).
export async function fetchAllRows<T>(
  table: string,
  columns: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  applyFilters: (query: any) => any = (query) => query
): Promise<T[]> {
  const pageSize = 1000;

  const first = await applyFilters(supabaseServer.from(table).select(columns, { count: "exact" }))
    .order("id", { ascending: true })
    .range(0, pageSize - 1);
  if (first.error || !first.data) return [];

  const rows: T[] = [...(first.data as T[])];
  const total = first.count ?? rows.length;
  if (rows.length < pageSize || total <= pageSize) return rows;

  const remainingPages = Math.ceil((total - pageSize) / pageSize);
  const pageResults = await Promise.all(
    Array.from({ length: remainingPages }, (_, i) => {
      const from = pageSize * (i + 1);
      return applyFilters(supabaseServer.from(table).select(columns))
        .order("id", { ascending: true })
        .range(from, from + pageSize - 1);
    })
  );
  for (const { data, error } of pageResults) {
    if (error || !data) continue;
    rows.push(...(data as T[]));
  }

  return rows;
}

export type ArticleMpRow = {
  id: number;
  nom_article: string;
  categorie: string | null;
  unite: string | null;
  gamme: string | null;
  gamme_statistique: string | null;
  min_stock: number | null;
  max_stock: number | null;
};

const ARTICLES_MP_COLUMNS = "id, nom_article, categorie, unite, gamme, gamme_statistique, min_stock, max_stock";

export async function fetchAllArticlesMp() {
  const pageSize = 1000;

  const first = await supabaseServer
    .from("articles_matiere_premiere")
    .select(ARTICLES_MP_COLUMNS, { count: "exact" })
    .order("nom_article", { ascending: true })
    .range(0, pageSize - 1);

  if (first.error) {
    return { rows: [] as ArticleMpRow[], error: first.error };
  }

  const rows: ArticleMpRow[] = [...((first.data ?? []) as ArticleMpRow[])];
  const total = first.count ?? rows.length;

  // Pages restantes EN PARALLELE (meme technique que fetchAllRows) au lieu
  // d'une boucle sequentielle - cette liste d'articles est chargee a
  // CHAQUE ouverture de la page.
  if (rows.length >= pageSize && total > pageSize) {
    const remainingPages = Math.ceil((total - pageSize) / pageSize);
    const pageResults = await Promise.all(
      Array.from({ length: remainingPages }, (_, i) => {
        const from = pageSize * (i + 1);
        return supabaseServer
          .from("articles_matiere_premiere")
          .select(ARTICLES_MP_COLUMNS)
          .order("nom_article", { ascending: true })
          .range(from, from + pageSize - 1);
      })
    );
    for (const { data, error } of pageResults) {
      if (error) return { rows, error };
      rows.push(...((data ?? []) as ArticleMpRow[]));
    }
  }

  return { rows, error: null };
}

export type LotRow = { article_id: number | null; qte_entree: number; qte_sortie: number; date_jour: string | null };

export type BcLigneRow = {
  id: number;
  article_id: number | null;
  code: string;
  quantite: number | null;
  date_jour: string | null;
  statut: string | null;
  n_doss_4d: string | null;
  n_doss_erp: string | null;
};

export type ImportRow = {
  bc_ligne_id: number;
  quantite_importee: number;
  n_doss_4d_import: string | null;
  n_doss_erp_import: string | null;
  lot_stock_id: number | null;
};

// Charge lots/BC/import pour un ensemble d'article ids donne - un seul jeu
// de requetes pour les articles de la gamme selectionnee.
async function fetchLiveAggregatesForArticles(
  articleIds: number[],
  statutByDossier: Map<string, { statut: string; datePrevueReception: string | null }>
): Promise<LiveAggregates> {
  if (articleIds.length === 0) {
    return {
      stockByArticleId: new Map(),
      conso12MoisByArticleId: new Map(),
      consoMoisDernierByArticleId: new Map(),
      openBcLignesByArticleId: new Map(),
      open4dByArticleId: new Map(),
    };
  }

  // Un seul article peut avoir des centaines de lignes lots_stock - pagine
  // chaque requete (offset/limit) au lieu d'un simple .in(...) sans limite :
  // Supabase plafonne une reponse a 1000 lignes par defaut, un .in(...) sur
  // beaucoup d'articles peut a lui seul depasser ca et tronquer
  // silencieusement le stock calcule (meme bug que celui corrige sur le
  // sync des articles MP).
  const [lotsRows, bcLignes] = await Promise.all([
    fetchAllRows<LotRow>(
      "lots_stock_matiere_premiere",
      "article_id, qte_entree, qte_sortie, date_jour",
      (query) => query.in("article_id", articleIds)
    ),
    fetchAllRows<BcLigneRow>(
      "bons_commande_matiere_premiere",
      "id, article_id, code, quantite, date_jour, statut, n_doss_4d, n_doss_erp",
      (query) => query.in("article_id", articleIds)
    ),
  ]);

  const bcLigneIds = bcLignes.map((ligne) => ligne.id);
  const importData = bcLigneIds.length > 0
    ? await fetchAllRows<ImportRow>(
        "bons_commande_mp_imports",
        "bc_ligne_id, quantite_importee, n_doss_4d_import, n_doss_erp_import, lot_stock_id",
        (query) => query.in("bc_ligne_id", bcLigneIds)
      )
    : [];

  return computeLiveAggregates(lotsRows, bcLignes, importData, statutByDossier);
}

// Construit les lignes + donnees live d'UNE gamme (utilise pour l'affichage
// d'une seule gamme selectionnee).
export async function buildRapportRowsWithLive(
  gammeKey: string,
  articleByNormalizedName: Map<string, ArticleMpRow>,
  articleById: Map<number, ArticleMpRow>,
  statutByDossier: Map<string, { statut: string; datePrevueReception: string | null }>
): Promise<RapportRowWithLive[]> {
  const { data } = await supabaseServer
    .from("rapport_gamme_statistique_mp")
    .select("id, ordre, ordre_updated_at, designation, categorie, donnees")
    .eq("gamme_statistique", gammeKey)
    .order("ordre", { ascending: true })
    .order("ordre_updated_at", { ascending: true, nullsFirst: true })
    .order("id", { ascending: true });
  const rapportRows = (data ?? []) as RapportRow[];

  const matchedArticleIds = matchedArticleIdsForRows(rapportRows, articleByNormalizedName);
  const aggregates = await fetchLiveAggregatesForArticles(matchedArticleIds, statutByDossier);
  return mapRapportRowsToLive(rapportRows, gammeKey, articleByNormalizedName, articleById, aggregates);
}
