// Une session d'inventaire produit fini : ses lignes et son perimetre.

import { supabaseServer } from "@/lib/supabase-server";
import { fetchCategorieCounts, fetchGammeCounts, fetchTotalDistribuableLotCount } from "../lib";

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

export type SessionRow = {
  id: number;
  statut: "en_cours" | "termine" | "annule";
  taille_lot: number;
  cree_par: string | null;
  created_at: string;
  termine_at: string | null;
  categories_filtre: string[] | null;
  gammes_filtre: string[] | null;
};

export async function lireDetailSession({ session, sessionId }: { session: SessionRow; sessionId: number }) {
  // Numero "Inventaire N" = rang chronologique de creation (pas l'id brut,
  // qui a des trous des qu'une session est supprimee de l'historique).
  const { data: allSessionsData } = await supabaseServer
    .from("inventaire_pf_sessions")
    .select("id")
    .order("created_at", { ascending: true });
  const rank =
    ((allSessionsData as { id: number }[] | null) ?? []).findIndex((s) => s.id === session.id) + 1 || session.id;

  const { data: lignesData } = await supabaseServer
    .from("inventaire_pf_lignes")
    .select(
      "id, article_id, numero_lot, lot_numero, stock_systeme, compte_1, compte_2, compte_3, nombre_comptages, statut, compte_par, regularise_par, ignore_par"
    )
    .eq("session_id", sessionId)
    .order("lot_numero", { ascending: true })
    .order("id", { ascending: true });
  const lignes = (lignesData as LigneRow[] | null) ?? [];

  const articleIds = [...new Set(lignes.map((l) => l.article_id))];
  const { data: articlesData } = articleIds.length
    ? await supabaseServer.from("articles").select("id, nom_article").in("id", articleIds)
    : { data: [] };
  const articleById = new Map(
    ((articlesData as { id: number; nom_article: string }[] | null) ?? []).map((a) => [a.id, a.nom_article])
  );

  const totalBon = lignes.filter((l) => l.statut === "bon").length;
  const totalEcarts = lignes.filter((l) => l.statut === "ecart_confirme" || l.statut === "regularise").length;
  const pendingCount = lignes.filter((l) => l.statut === "a_compter").length;

  const hasCategorieFiltre = !!session.categories_filtre && session.categories_filtre.length > 0;
  const hasGammeFiltre = !!session.gammes_filtre && session.gammes_filtre.length > 0;
  const scopeLabel =
    [
      hasCategorieFiltre ? session.categories_filtre!.join(", ") : null,
      hasGammeFiltre ? session.gammes_filtre!.join(", ") : null,
    ]
      .filter(Boolean)
      .join(" / ") || "tout le PF";

  // Total de lots dans le PERIMETRE de cette session (pas seulement ce qui
  // lui a deja ete distribue par lots de N) - demande explicite : savoir
  // "sur combien au total" pour une session limitee a une categorie/gamme,
  // pas juste le compteur du lot de travail courant. Meme calcul que cote
  // MP.
  let totalLotsScope: number;
  if (hasCategorieFiltre || hasGammeFiltre) {
    const [categorieCounts, gammeCounts] = await Promise.all([fetchCategorieCounts(), fetchGammeCounts()]);
    const catSet = hasCategorieFiltre ? new Set(session.categories_filtre) : null;
    const gamSet = hasGammeFiltre ? new Set(session.gammes_filtre) : null;
    const fromCat = catSet
      ? categorieCounts.filter((c) => catSet.has(c.categorie)).reduce((sum, c) => sum + c.count, 0)
      : 0;
    const fromGamme = gamSet ? gammeCounts.filter((g) => gamSet.has(g.gamme)).reduce((sum, g) => sum + g.count, 0) : 0;
    totalLotsScope = catSet && gamSet ? Math.max(fromCat, fromGamme) : fromCat || fromGamme;
  } else {
    totalLotsScope = await fetchTotalDistribuableLotCount();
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
