import { supabaseServer } from "@/lib/supabase-server";
import {
  estUnRegroupement,
  groupesDuProgramme,
  partsDuCode,
  vracDOrigine,
  type ArticleRegroupement,
  type GroupeDuCode,
  type LigneProgramme,
  type Parts,
} from "@/lib/regroupement-shared";

// Lectures du regroupement des codes (voir lib/regroupement-shared.ts). Aucune ecriture.

export async function lireArticlesDesLignes(
  lignes: Pick<LigneProgramme, "article_id">[]
): Promise<{ articles: ArticleRegroupement[]; erreur: string | null }> {
  const ids = [...new Set(lignes.map((l) => l.article_id).filter((id): id is number => id !== null))];
  const articles: ArticleRegroupement[] = [];
  for (let debut = 0; debut < ids.length; debut += 150) {
    const { data, error } = await supabaseServer
      .from("articles")
      .select("id, nom_article, contenance, piece_par_carton, vrac_article_id")
      .in("id", ids.slice(debut, debut + 150));
    if (error) return { articles: [], erreur: error.message };
    articles.push(...((data ?? []) as ArticleRegroupement[]));
  }
  return { articles, erreur: null };
}

export async function lireProgramme(
  groupeId: number
): Promise<{ lignes: LigneProgramme[]; articles: ArticleRegroupement[]; erreur: string | null }> {
  const { data, error } = await supabaseServer.from("programme_lignes").select("*").eq("groupe_id", groupeId).order("id", { ascending: true });
  if (error) return { lignes: [], articles: [], erreur: error.message };
  const lignes = (data ?? []) as LigneProgramme[];
  const { articles, erreur } = await lireArticlesDesLignes(lignes);
  return { lignes, articles, erreur };
}

export type PartsDeLaLigne = {
  groupes: GroupeDuCode[];
  // code -> ce que la ligne fabrique pour elle (propre) et pour d'autres produits (autres)
  parts: Map<string, Parts>;
  erreur: string | null;
};

// Pour UNE ligne : la part de vrac de chacun de ses codes. Une ligne sans programme (ou sans regroupement) : aucune part.
export async function partsDeLaLigne(ligne: { id: number; groupe_id: number | null }): Promise<PartsDeLaLigne> {
  const parts = new Map<string, Parts>();
  if (ligne.groupe_id === null) return { groupes: [], parts, erreur: null };
  const { lignes, articles, erreur } = await lireProgramme(ligne.groupe_id);
  if (erreur) return { groupes: [], parts, erreur };
  const groupes = groupesDuProgramme(lignes, articles).filter((g) => g.membres.some((m) => m.ligne.id === ligne.id));
  for (const groupe of groupes) {
    const siennes = partsDuCode(groupe.membres.map((m) => m.produit)).get(ligne.id);
    if (siennes) parts.set(groupe.code, siennes);
  }
  return { groupes, parts, erreur: null };
}

export const MESSAGE_CODE_REGROUPE_AU_DISPATCH =
  "Ce code est fabrique en UN seul ordre pour plusieurs produits : le Dispatch garde le vrac de chaque produit. " +
  "Pour changer sa quantite, utilise le bouton Modifier du Dashboard (sinon le total a fabriquer serait faux).";

// Vrai si ce code est fabrique en un seul ordre pour plusieurs produits (regroupement). Le Dispatch montre alors le vrac de CHAQUE produit alors que
// la ligne de programme porte le total : une quantite changee depuis le Dispatch fausserait le total fabrique, elle se change depuis le Dashboard.
export async function codeEstRegroupe(ligne: { id: number; groupe_id: number | null }, code: string): Promise<boolean> {
  const { groupes } = await partsDeLaLigne(ligne);
  const groupe = groupes.find((g) => g.code === code);
  return !!groupe && estUnRegroupement(groupe.membres.map((m) => m.produit));
}

// Copier un programme : les lignes regroupees retrouvent le vrac de leur propre produit (ligne -> vrac d'origine)
export async function lireVracDOrigine(lignes: LigneProgramme[]): Promise<Map<number, number>> {
  const { articles, erreur } = await lireArticlesDesLignes(lignes);
  if (erreur) throw new Error(erreur);
  return vracDOrigine(lignes, articles);
}
