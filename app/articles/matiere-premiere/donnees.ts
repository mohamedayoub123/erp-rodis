// Articles matiere premiere : la lecture de la liste.

import { supabaseServer } from "@/lib/supabase-server";

type ArticleMpRow = {
  id: number;
  nom_article: string;
  categorie: string | null;
  sous_famille: string | null;
  unite: string | null;
  gamme: string | null;
  gamme_statistique: string | null;
  utilisation: string | null;
  min_stock: number | null;
  max_stock: number | null;
  depot_id: number | null;
  // dimensions d'un colis en cm (scripts/sql/add_dimensions_poids_articles.sql), saisies a la reception d'un import ou sur la
  // fiche Produit : le volume est calcule a l'affichage, jamais enregistre
  longueur: number | null;
  largeur: number | null;
  hauteur: number | null;
  contenance?: number | null;
  conditionnement?: string | null;
};

const ARTICLES_MP_COLUMNS =
  "id, nom_article, categorie, sous_famille, unite, gamme, gamme_statistique, utilisation, min_stock, max_stock, depot_id, longueur, largeur, hauteur";

// PostgREST plafonne chaque requete a ~1000 lignes quel que soit le .range()
// demande - la table (~2200 lignes) a donc toujours besoin de plusieurs
// pages, mais elles peuvent etre demandees EN PARALLELE (une seule attente
// reseau au lieu d'une boucle sequentielle qui attend chaque page l'une
// apres l'autre), meme motif que Stock MP/PF avant leur passage en RPC.
export async function fetchAllArticlesMp(avecContenance: boolean, avecType: boolean) {
  const pageSize = 1000;
  const colonnes = `${ARTICLES_MP_COLUMNS}${avecContenance ? ", contenance" : ""}${avecType ? ", conditionnement" : ""}`;

  const { count, error: countError } = await supabaseServer
    .from("articles_matiere_premiere")
    .select("id", { count: "exact", head: true });

  if (countError) {
    return { rows: [] as ArticleMpRow[], error: countError };
  }

  const pageCount = Math.max(1, Math.ceil((count ?? 0) / pageSize));

  const pages = await Promise.all(
    Array.from({ length: pageCount }, (_, index) => {
      const from = index * pageSize;
      return supabaseServer
        .from("articles_matiere_premiere")
        .select(colonnes)
        .order("nom_article", { ascending: true })
        .range(from, from + pageSize - 1);
    })
  );

  const rows: ArticleMpRow[] = [];
  for (const page of pages) {
    if (page.error) {
      return { rows, error: page.error };
    }
    rows.push(...((page.data as unknown as ArticleMpRow[] | null) ?? []));
  }

  return { rows, error: null };
}
