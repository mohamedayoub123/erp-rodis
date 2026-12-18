// Lecture de la base, page par page.

import { supabaseServer } from "@/lib/supabase-server";

type ArticleLu = { id: number; nom_article: string | null; nature: string | null; type_article: string | null; gamme: string | null };

export async function lireArticles(): Promise<{ rows: ArticleLu[]; error: string | null }> {
  const rows: ArticleLu[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabaseServer
      .from("articles")
      .select("id, nom_article, nature, type_article, gamme")
      .order("id", { ascending: true })
      .range(from, from + 999);
    if (error) return { rows, error: error.message };
    const page = (data ?? []) as ArticleLu[];
    rows.push(...page);
    if (page.length < 1000) break;
  }
  return { rows, error: null };
}
