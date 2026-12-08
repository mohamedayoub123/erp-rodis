// Les codes de lot generes par un Dispatch restent « en attente » (pending_article_code_updates) jusqu'a ce que
// le programme soit confirme : « Code par article » ne doit montrer que des codes reellement utilises, pas un
// Dispatch qui pourrait encore etre abandonne ou refait.
import { supabaseServer } from "@/lib/supabase-server";
import { extractTrailingNumber } from "@/lib/article-code-family";

export type AllArticleCodeRow = {
  id: number;
  nom_article: string;
  gamme: string | null;
  code_manu: string | null;
  code_auto: string | null;
};

// Le code actuel de chaque article (base de la generation des codes suivants).
export async function fetchAllArticleCodeRows(): Promise<AllArticleCodeRow[]> {
  const rows: AllArticleCodeRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("articles")
      .select("id, nom_article, gamme, code_manu, code_auto")
      .range(from, from + pageSize - 1);

    if (error) break;

    const chunk = (data as AllArticleCodeRow[] | null) ?? [];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

// Au Dispatch : met de cote le nouveau code de chaque article, sans effacer l'autre champ (manuel / automatique)
// deja en attente pour ce programme.
export async function upsertPendingArticleCodeUpdates(
  groupeId: number,
  updates: Map<number, { code_manu?: string; code_auto?: string }>
): Promise<void> {
  const articleIds = [...updates.keys()];

  const { data: existingRows, error: fetchError } = await supabaseServer
    .from("pending_article_code_updates")
    .select("article_id, code_manu, code_auto")
    .eq("groupe_id", groupeId)
    .in("article_id", articleIds);

  if (fetchError) {
    throw new Error(fetchError.message);
  }

  const existingByArticleId = new Map(
    ((existingRows as { article_id: number; code_manu: string | null; code_auto: string | null }[] | null) ?? []).map(
      (row) => [row.article_id, row]
    )
  );

  const mergedRows = articleIds.map((articleId) => {
    const existing = existingByArticleId.get(articleId);
    const update = updates.get(articleId)!;
    return {
      groupe_id: groupeId,
      article_id: articleId,
      code_manu: update.code_manu ?? existing?.code_manu ?? null,
      code_auto: update.code_auto ?? existing?.code_auto ?? null,
    };
  });

  const { error: upsertError } = await supabaseServer
    .from("pending_article_code_updates")
    .upsert(mergedRows, { onConflict: "groupe_id,article_id" });

  if (upsertError) {
    throw new Error(upsertError.message);
  }
}

// A la confirmation du programme : les codes en attente passent sur les articles.
// Plusieurs programmes en attente (cas normal du Save « Toutes les zones ») peuvent avoir chacun un code pour le
// MEME article : le numero le plus grand l'emporte. La comparaison se fait aussi avec le code ACTUEL de
// l'article, sinon confirmer un vieux Dispatch ecrasait une correction faite entre-temps sur « Code par
// article » avec un numero plus ancien (bug remonte : « je change le code mais ca reprend toujours le dernier
// fait avant »).
export async function applyPendingArticleCodeUpdates(groupeIds: number[]): Promise<void> {
  if (groupeIds.length === 0) return;

  const { data: pendingRows, error: fetchError } = await supabaseServer
    .from("pending_article_code_updates")
    .select("article_id, code_manu, code_auto")
    .in("groupe_id", groupeIds);

  if (fetchError) {
    throw new Error(fetchError.message);
  }

  const rows =
    (pendingRows as { article_id: number; code_manu: string | null; code_auto: string | null }[] | null) ?? [];

  if (rows.length > 0) {
    const articleIds = [...new Set(rows.map((row) => row.article_id))];

    const { data: currentArticleRows, error: currentFetchError } = await supabaseServer
      .from("articles")
      .select("id, code_manu, code_auto")
      .in("id", articleIds);

    if (currentFetchError) {
      throw new Error(currentFetchError.message);
    }

    const bestByArticleId = new Map<number, { code_manu: string | null; code_auto: string | null }>();

    for (const row of (currentArticleRows as { id: number; code_manu: string | null; code_auto: string | null }[] | null) ?? []) {
      bestByArticleId.set(row.id, { code_manu: row.code_manu, code_auto: row.code_auto });
    }

    for (const row of rows) {
      const current = bestByArticleId.get(row.article_id) ?? { code_manu: null, code_auto: null };

      const currentManuNum = current.code_manu ? extractTrailingNumber(current.code_manu) : null;
      const rowManuNum = row.code_manu ? extractTrailingNumber(row.code_manu) : null;
      if (rowManuNum !== null && (currentManuNum === null || rowManuNum > currentManuNum)) {
        current.code_manu = row.code_manu;
      }

      const currentAutoNum = current.code_auto ? extractTrailingNumber(current.code_auto) : null;
      const rowAutoNum = row.code_auto ? extractTrailingNumber(row.code_auto) : null;
      if (rowAutoNum !== null && (currentAutoNum === null || rowAutoNum > currentAutoNum)) {
        current.code_auto = row.code_auto;
      }

      bestByArticleId.set(row.article_id, current);
    }

    const { error: applyError } = await supabaseServer.rpc("articles_bulk_update_codes", {
      p_updates: [...bestByArticleId.entries()].map(([articleId, update]) => ({
        id: articleId,
        code_manu: update.code_manu,
        code_auto: update.code_auto,
      })),
    });

    if (applyError) {
      throw new Error(applyError.message);
    }
  }

  const { error: deleteError } = await supabaseServer
    .from("pending_article_code_updates")
    .delete()
    .in("groupe_id", groupeIds);

  if (deleteError) {
    throw new Error(deleteError.message);
  }
}
