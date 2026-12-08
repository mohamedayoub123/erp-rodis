// Lectures completes (page par page) des tables matiere premiere, partagees par les pages, les rapports et les actions.
// Chaque appelant dit les colonnes dont il a besoin et le tri. En cas d'erreur, les lignes deja lues sont rendues avec elle.
import { supabaseServer } from "@/lib/supabase-server";
import { lireToutesLesLignes } from "@/lib/lire-toutes-les-lignes";

function lireTable<T>(table: string, colonnes: string, tri: string | null) {
  return lireToutesLesLignes<T>((from, to) => {
    const requete = supabaseServer.from(table).select(colonnes);
    return (tri ? requete.order(tri, { ascending: true }) : requete).range(from, to);
  });
}

export function lireArticlesMp<T>(colonnes: string, tri: "id" | "nom_article" | null) {
  return lireTable<T>("articles_matiere_premiere", colonnes, tri);
}

// Lignes des bons de commande matiere premiere.
export function lireLignesBc<T>(colonnes: string, tri: "id" | null) {
  return lireTable<T>("bons_commande_matiere_premiere", colonnes, tri);
}

// Quantites deja importees sur les lignes de bon de commande.
export function lireImportsBc<T>(colonnes: string, tri: "id" | null) {
  return lireTable<T>("bons_commande_mp_imports", colonnes, tri);
}

export function lireStatutsDossiers<T>() {
  return lireTable<T>("dossiers_import_mp_statut", "n_doss_4d, n_doss_erp, statut, date_prevue_reception", null);
}

// Les noms des articles matiere premiere, par ordre alphabetique, pour les listes de choix.
export async function lireNomsArticlesMp(): Promise<string[]> {
  const { rows } = await lireArticlesMp<{ nom_article: string }>("nom_article", "nom_article");
  return rows.map((row) => row.nom_article);
}
