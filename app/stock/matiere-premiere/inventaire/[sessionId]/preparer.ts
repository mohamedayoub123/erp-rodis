// Une session d'inventaire matiere premiere : ses lignes et son perimetre.

import { supabaseServer } from "@/lib/supabase-server";
import {
  fetchArticleNomsParId,
  libellePerimetre,
  compterLotsPerimetre,
  fetchCategorieCounts,
  fetchGammeCounts,
  fetchAllLotBalances,
} from "../lib";

export type LigneRow = {
  id: number;
  article_id: number;
  numero_lot: string;
  lot_numero: number;
  stock_systeme: number;
  compte_1: number | null;
  compte_2: number | null;
  compte_3: number | null;
  nombre_comptages: number;
  statut: "a_compter" | "bon" | "ecart_confirme" | "regularise" | "ecart_ignore";
  compte_par: string | null;
  regularise_par: string | null;
  ignore_par: string | null;
};

export type ArticleInfo = { nom_article: string; unite: string | null };

export type SessionRow = {
  id: number;
  statut: "en_cours" | "termine" | "annule";
  taille_lot: number;
  cree_par: string | null;
  created_at: string;
  termine_at: string | null;
  categories_filtre: string[] | null;
  gammes_filtre: string[] | null;
  // Colonne ajoutee par scripts/sql/add_inventaire_mp_articles_filtre.sql (absente avant : traitee comme vide).
  articles_filtre?: number[] | null;
};

export async function lireDetailSession({ session, sessionId }: { session: SessionRow; sessionId: number }) {
  // Numero "Inventaire N" = rang chronologique de creation (pas l'id brut,
  // qui a des trous des qu'une session est supprimee de l'historique).
  const { data: allSessionsData } = await supabaseServer
    .from("inventaire_mp_sessions")
    .select("id")
    .order("created_at", { ascending: true });
  const rank =
    ((allSessionsData as { id: number }[] | null) ?? []).findIndex((s) => s.id === session.id) + 1 || session.id;

  const { data: lignesData } = await supabaseServer
    .from("inventaire_mp_lignes")
    .select(
      "id, article_id, numero_lot, lot_numero, stock_systeme, compte_1, compte_2, compte_3, nombre_comptages, statut, compte_par, regularise_par, ignore_par"
    )
    .eq("session_id", sessionId)
    .order("lot_numero", { ascending: true })
    .order("id", { ascending: true });
  const lignes = (lignesData as LigneRow[] | null) ?? [];

  const articleIds = [...new Set(lignes.map((l) => l.article_id))];
  const { data: articlesData } = articleIds.length
    ? await supabaseServer.from("articles_matiere_premiere").select("id, nom_article, unite").in("id", articleIds)
    : { data: [] };
  const articleById = new Map(
    ((articlesData as { id: number; nom_article: string; unite: string | null }[] | null) ?? []).map((a) => [
      a.id,
      { nom_article: a.nom_article, unite: a.unite } as ArticleInfo,
    ])
  );

  const totalBon = lignes.filter((l) => l.statut === "bon").length;
  const totalEcarts = lignes.filter((l) => l.statut === "ecart_confirme" || l.statut === "regularise").length;
  const pendingCount = lignes.filter((l) => l.statut === "a_compter").length;

  const hasCategorieFiltre = !!session.categories_filtre && session.categories_filtre.length > 0;
  const hasGammeFiltre = !!session.gammes_filtre && session.gammes_filtre.length > 0;
  const articlesFiltre = session.articles_filtre ?? [];
  const hasArticleFiltre = articlesFiltre.length > 0;
  const nomsArticlesFiltre = hasArticleFiltre ? await fetchArticleNomsParId(articlesFiltre) : new Map<number, string>();
  const scopeLabel = libellePerimetre(
    session.categories_filtre,
    session.gammes_filtre,
    articlesFiltre.map((id) => nomsArticlesFiltre.get(id) ?? `Article ${id}`)
  );

  // Total de lots dans le PERIMETRE de cette session (pas seulement ce qui
  // lui a deja ete distribue par lots de N) - demande explicite : savoir
  // "sur combien au total" pour une session limitee a une categorie/gamme,
  // pas juste le compteur du lot de travail courant.
  let totalLotsScope: number;
  if (hasArticleFiltre) {
    totalLotsScope = await compterLotsPerimetre({
      categories: session.categories_filtre,
      gammes: session.gammes_filtre,
      articles: articlesFiltre,
    });
  } else if (hasCategorieFiltre || hasGammeFiltre) {
    const [categorieCounts, gammeCounts] = await Promise.all([fetchCategorieCounts(), fetchGammeCounts()]);
    const catSet = hasCategorieFiltre ? new Set(session.categories_filtre) : null;
    const gamSet = hasGammeFiltre ? new Set(session.gammes_filtre) : null;
    const fromCat = catSet
      ? categorieCounts.filter((c) => catSet.has(c.categorie)).reduce((sum, c) => sum + c.count, 0)
      : 0;
    const fromGamme = gamSet ? gammeCounts.filter((g) => gamSet.has(g.gamme)).reduce((sum, g) => sum + g.count, 0) : 0;
    totalLotsScope = catSet && gamSet ? Math.max(fromCat, fromGamme) : fromCat || fromGamme;
  } else {
    totalLotsScope = (await fetchAllLotBalances()).length;
  }

  return {
    rank,
    lignes,
    articleById,
    totalBon,
    totalEcarts,
    pendingCount,
    scopeLabel,
    totalLotsScope,
  };
}
