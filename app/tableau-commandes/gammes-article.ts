// Les gammes (familles du Tableau de commandes : White Secret, Precious Perfect, Elixir...) telles que la page Stock restant les propose.
// Meme regle que le Tableau de commandes : la famille la plus precise qui correspond a la gamme de l'article (family-lib.ts), et une gamme
// qu'aucune famille ne couvre devient sa propre famille (nom = la gamme telle quelle).

import { FAMILY_ORDER, resolveFamilyForGamme, trouverFamillesDynamiques } from "./family-lib";

export const SANS_GAMME = "__sans_gamme__";

type ArticleAvecGamme = { id: number; nom_article: string | null; nature: string | null; gamme: string | null };

// La gamme de chaque article (cle = id), la valeur SANS_GAMME quand l'article n'a aucune gamme
export function gammesDesArticles(articles: ArticleAvecGamme[]): Map<number, string> {
  const familles = [...FAMILY_ORDER, ...trouverFamillesDynamiques(articles)];
  const parArticle = new Map<number, string>();
  for (const article of articles) {
    const gamme = String(article.gamme || "").trim();
    parArticle.set(article.id, gamme ? (resolveFamilyForGamme(gamme, String(article.nom_article || ""), familles) ?? SANS_GAMME) : SANS_GAMME);
  }
  return parArticle;
}

export function libelleGamme(cle: string): string {
  return cle === SANS_GAMME ? "Sans gamme" : cle;
}
