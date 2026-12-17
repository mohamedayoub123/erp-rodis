// Lectures de la page "Liste" des articles produit fini (contenance et poids saisis au Conditionnement).
import { supabaseServer } from "@/lib/supabase-server";
import { decouper } from "@/lib/decouper";
import type { PoidsSaisi } from "@/lib/ecart-contenance";

const PAGE = 1000;

export type ArticleListe = {
  id: number;
  nom_article: string;
  type_article: string | null;
  marque: string | null;
  gamme: string | null;
  contenance: number | null;
};

// Sans les articles vrac : ils n'ont jamais de contenance
export async function lireArticlesFinis() {
  const articles: ArticleListe[] = [];
  for (let debut = 0; ; debut += PAGE) {
    const { data, error } = await supabaseServer
      .from("articles")
      .select("id, nom_article, type_article, marque, gamme, contenance")
      .or("nature.is.null,nature.neq.vrac")
      .order("id", { ascending: true })
      .range(debut, debut + PAGE - 1);
    if (error) throw new Error(error.message);
    articles.push(...((data ?? []) as ArticleListe[]));
    if ((data ?? []).length < PAGE) return articles;
  }
}

type Fournee = { programme_ligne_id: number; poids_reel: number; date_jour: string | null };

// Poids saisis (grammes) de toutes les fournees de Conditionnement, ranges par article
export async function lirePoidsParArticle() {
  const fournees: Fournee[] = [];
  for (let debut = 0; ; debut += PAGE) {
    const { data, error } = await supabaseServer
      .from("production_carton_entries")
      .select("programme_ligne_id, poids_reel, date_jour")
      .gt("poids_reel", 0)
      .order("id", { ascending: true })
      .range(debut, debut + PAGE - 1);
    if (error) throw new Error(error.message);
    fournees.push(...((data ?? []) as Fournee[]));
    if ((data ?? []).length < PAGE) break;
  }

  // Par paquets : des milliers de numeros dans une seule requete la font echouer
  const articleParLigne = new Map<number, number>();
  for (const paquet of decouper([...new Set(fournees.map((f) => f.programme_ligne_id))], 500)) {
    const { data, error } = await supabaseServer.from("programme_lignes").select("id, article_id").in("id", paquet);
    if (error) throw new Error(error.message);
    for (const ligne of (data ?? []) as { id: number; article_id: number | null }[]) {
      if (ligne.article_id) articleParLigne.set(ligne.id, ligne.article_id);
    }
  }

  const parArticle = new Map<number, PoidsSaisi[]>();
  for (const fournee of fournees) {
    const articleId = articleParLigne.get(fournee.programme_ligne_id);
    if (!articleId) continue;
    const saisies = parArticle.get(articleId) ?? [];
    saisies.push({ grammes: Number(fournee.poids_reel), date: fournee.date_jour });
    parArticle.set(articleId, saisies);
  }
  return parArticle;
}
