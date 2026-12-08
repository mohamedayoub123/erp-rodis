// Capacite de conditionnement : les lectures en base.

import { supabaseServer } from "@/lib/supabase-server";
import type { RecetteLigneRow } from "./capacite-lib";

export type ArticlePfRow = {
  id: number;
  nom_article: string;
  gamme: string | null;
  quantite_recette_base: number | null;
};

type LigneCountRow = {
  article_pf_id: number;
};

export async function fetchArticlesFini() {
  const rows: ArticlePfRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("articles")
      .select("id, nom_article, gamme, quantite_recette_base")
      .neq("nature", "vrac")
      .range(from, from + pageSize - 1);

    if (error) return { rows, error };

    const chunk = (data ?? []) as ArticlePfRow[];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return { rows, error: null };
}

export async function fetchLigneCounts() {
  const rows: LigneCountRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("recettes_pf")
      .select("article_pf_id")
      .range(from, from + pageSize - 1);

    if (error) return { rows, error };

    const chunk = (data ?? []) as LigneCountRow[];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return { rows, error: null };
}

export async function fetchRecetteLignesPour(articlePfIds: number[]) {
  if (articlePfIds.length === 0) return { rows: [] as RecetteLigneRow[], error: null };

  const rows: RecetteLigneRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("recettes_pf")
      .select("id, article_pf_id, article_mp_id, quantite")
      .in("article_pf_id", articlePfIds)
      .range(from, from + pageSize - 1);

    if (error) return { rows, error };

    const chunk = (data ?? []) as RecetteLigneRow[];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return { rows, error: null };
}
