// Supprimer les lignes cochees et changer l'article d'une ligne.

import { supabaseServer } from "@/lib/supabase-server";
import type { ArticleType } from "./stock-lots";
import { parseArticleType } from "./saisie";

// Remplace la repartition par lot de TOUTES les lignes d'un coup, depuis un
// seul tableau/un seul bouton "Enregistrer" (ligne_id[], numero_lot[],
// quantite[] - meme convention getAll() indexee que partout ailleurs dans
// l'appli) - le numero de lot reste modifiable a la main (pas fige aux lots
// deja connus). Chaque quantite est replafonnee ici au stock REELLEMENT
// disponible pour cet article/lot dans le depot source (jamais fait
// confiance au seul "max" du champ HTML, qui ne suit pas forcement le lot
// choisi si le lot a ete change dans la liste) - impossible de transferer
// plus que ce qui existe vraiment.
// Ligne(s) cochees "Supprimer" dans le mode Modifier - supprimees avant tout
// le reste (leurs lots avec, ON DELETE CASCADE cote table
// transfer_order_ligne_lots... verifie explicitement ici quand meme pour ne
// pas dependre silencieusement du schema).
export async function deleteFlaggedLignes(formData: FormData): Promise<Set<number>> {
  const ids = formData
    .getAll("supprimer_ligne_id")
    .map((raw) => Number(raw || "0"))
    .filter((id) => id > 0);

  if (ids.length === 0) return new Set();

  const { error: lotsError } = await supabaseServer
    .from("transfer_order_ligne_lots")
    .delete()
    .in("transfer_order_ligne_id", ids);
  if (lotsError) throw new Error(lotsError.message);

  const { error: lignesError } = await supabaseServer.from("transfer_order_lignes").delete().in("id", ids);
  if (lignesError) throw new Error(lignesError.message);

  return new Set(ids);
}

// Changement d'article sur une ligne existante (mode Modifier) - les lots
// deja choisis appartenaient a l'ancien article, donc invalides pour le
// nouveau : supprimes ici, l'utilisateur doit rouvrir Modifier pour choisir
// un lot du nouvel article (pas de rafraichissement en direct cote client
// pour rester simple).
export async function applyArticleChanges(formData: FormData, skipIds: Set<number>) {
  const ligneIds = formData.getAll("article_change_ligne_id").map((raw) => Number(raw || "0"));
  const newTypes = formData.getAll("new_article_type");
  const newArticleIds = formData.getAll("new_article_id");

  const candidateIds = ligneIds.filter(
    (id, index) => id > 0 && !skipIds.has(id) && Number(newArticleIds[index] || "0") > 0
  );
  if (candidateIds.length === 0) return;

  // Chaque ligne envoie toujours sa selection actuelle (meme si elle n'a pas
  // ete touchee) - compare contre l'article DEJA enregistre pour ne
  // reellement traiter (et donc effacer les lots) que les lignes ou
  // l'article a vraiment change, pas a chaque Enregistrer.
  const { data: currentLignesData } = await supabaseServer
    .from("transfer_order_lignes")
    .select("id, article_type, article_id")
    .in("id", candidateIds);
  const currentById = new Map(
    ((currentLignesData ?? []) as { id: number; article_type: ArticleType; article_id: number }[]).map((l) => [
      l.id,
      l,
    ])
  );

  for (let index = 0; index < ligneIds.length; index += 1) {
    const ligneId = ligneIds[index];
    const articleId = Number(newArticleIds[index] || "0");
    const articleType = parseArticleType(newTypes[index]);
    if (ligneId <= 0 || articleId <= 0 || skipIds.has(ligneId)) continue;

    const current = currentById.get(ligneId);
    if (!current || (current.article_type === articleType && current.article_id === articleId)) continue;

    const { error: updateError } = await supabaseServer
      .from("transfer_order_lignes")
      .update({ article_type: articleType, article_id: articleId })
      .eq("id", ligneId);
    if (updateError) throw new Error(updateError.message);

    const { error: clearLotsError } = await supabaseServer
      .from("transfer_order_ligne_lots")
      .delete()
      .eq("transfer_order_ligne_id", ligneId);
    if (clearLotsError) throw new Error(clearLotsError.message);
  }
}
