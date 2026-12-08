// Un dossier de commande matiere premiere : les lectures en base.

import { supabaseServer } from "@/lib/supabase-server";

type ImportRow = {
  id: number;
  bc_ligne_id: number;
  quantite_importee: number;
  numero_lot: string | null;
  date_fabrication: string | null;
  date_expiration: string | null;
  date_import: string | null;
  lot_stock_id: number | null;
  contenance?: number | null;
  conditionnement?: string | null;
};

type BcLigneRow = {
  id: number;
  article_id: number | null;
  code: string;
  article_label: string | null;
  statut: string | null;
  prix_unitaire: number | null;
  devise: string | null;
  taux_change: number | null;
};

export async function fetchImportsForDossier(nDoss4d: string | null, nDossErp: string | null, avecContenance: boolean, avecType: boolean) {
  let query = supabaseServer
    .from("bons_commande_mp_imports")
    .select(
      `id, bc_ligne_id, quantite_importee, numero_lot, date_fabrication, date_expiration, date_import, lot_stock_id${
        avecContenance ? ", contenance" : ""
      }${avecType ? ", conditionnement" : ""}`
    )
    .order("date_import", { ascending: false });

  query = nDoss4d ? query.eq("n_doss_4d_import", nDoss4d) : query.is("n_doss_4d_import", null);
  query = nDossErp ? query.eq("n_doss_erp_import", nDossErp) : query.is("n_doss_erp_import", null);

  const { data, error } = await query;

  return { rows: (data ?? []) as unknown as ImportRow[], error };
}

export async function fetchBcLignes(ligneIds: number[]) {
  if (ligneIds.length === 0) return [] as BcLigneRow[];

  const { data } = await supabaseServer
    .from("bons_commande_matiere_premiere")
    .select("id, article_id, code, article_label, statut, prix_unitaire, devise, taux_change")
    .in("id", ligneIds);

  return (data ?? []) as BcLigneRow[];
}

type ArticleContenance = {
  contenance: number | null;
  conditionnement: string | null;
  unite: string | null;
  longueur: number | null;
  largeur: number | null;
  hauteur: number | null;
};

// Contenance habituelle (nombre en kg ou en pieces + type) et dimensions du colis (cm) de chaque article du dossier, proposees
// dans le formulaire de reception ; l'unite de l'article (pcs -> pieces) decide de l'unite de la contenance. Les dimensions sont
// lues meme quand la contenance n'existe pas encore (SQL pas execute) : le volume d'un colis n'en depend pas.
export async function fetchContenancesArticles(articleIds: number[], avecContenance: boolean, avecType: boolean) {
  if (articleIds.length === 0) return new Map<number, ArticleContenance>();

  const { data } = await supabaseServer
    .from("articles_matiere_premiere")
    .select(`id, unite, longueur, largeur, hauteur${avecContenance ? ", contenance" : ""}${avecType ? ", conditionnement" : ""}`)
    .in("id", articleIds);

  return new Map(
    ((data ?? []) as unknown as (Partial<ArticleContenance> & { id: number })[]).map((row) => [
      row.id,
      {
        contenance: row.contenance ?? null,
        conditionnement: row.conditionnement ?? null,
        unite: row.unite ?? null,
        longueur: row.longueur ?? null,
        largeur: row.largeur ?? null,
        hauteur: row.hauteur ?? null,
      },
    ])
  );
}

type LotPriceInfo = { prix_unitaire: number | null; devise: string | null; taux_change: number | null };

// Le prix REEL d'une reception vit sur la ligne de stock qu'elle a creee
// (lots_stock_matiere_premiere.prix_unitaire), pas sur l'evenement d'import
// lui-meme - petite requete a part pour l'afficher dans "Historique des
// receptions" sans dupliquer le prix a 2 endroits.
export async function fetchLotPrices(lotIds: number[]) {
  if (lotIds.length === 0) return new Map<number, LotPriceInfo>();

  const { data } = await supabaseServer
    .from("lots_stock_matiere_premiere")
    .select("id, prix_unitaire, devise, taux_change")
    .in("id", lotIds);

  return new Map(
    ((data ?? []) as (LotPriceInfo & { id: number })[]).map((row) => [
      row.id,
      { prix_unitaire: row.prix_unitaire, devise: row.devise, taux_change: row.taux_change },
    ])
  );
}
