import { supabaseServer } from "@/lib/supabase-server";

// Les articles qui ont deja une recette (listes Recette fabrication et Recette conditionnement).

export type RecetteLigneRow = {
  article_pf_id: number;
};

export async function fetchLigneCounts() {
  const rows: RecetteLigneRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("recettes_pf")
      .select("article_pf_id")
      .range(from, from + pageSize - 1);

    if (error) return { rows, error };

    const chunk = (data ?? []) as RecetteLigneRow[];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return { rows, error: null };
}
