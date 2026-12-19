// Alerte stock matiere premiere : les lectures et la couleur d'une ligne.

import type { TransferOrderEnCours } from "@/lib/transfer-orders-en-cours";
import { lireArticlesMp, lireLignesBc, lireImportsBc } from "../lectures";
import { supabaseServer } from "@/lib/supabase-server";

type ArticleMpRow = {
  id: number;
  nom_article: string;
  categorie: string | null;
  sous_famille: string | null;
  unite: string | null;
  min_stock: number | null;
  max_stock: number | null;
  utilisation: string | null;
};

export type AlerteRow = {
  article_id: number;
  nom_article: string;
  categorie: string | null;
  sous_famille: string | null;
  unite: string | null;
  // Stock du Depot E MOINS ce que les Transfer Orders (TO) partis du Depot E vont encore en sortir
  stock_actuel: number;
  stock_depot_e: number;
  to_deduits: number;
  tos: TransferOrderEnCours[];
  // Couleur de la case Article (voir couleurAlerte) : null = la case ne s'allume pas
  couleur: CouleurAlerte | null;
  // Le stock suffit pour combien de jours : stock x 365 / consommation des 12 derniers mois (meme formule que le rapport Rotation de Stock MP) ;
  // null = aucune consommation sur 12 mois
  jours_stock: number | null;
  min_stock: number;
  consommation_1_mois: number;
  consommation_3_mois: number;
  consommation_6_mois: number;
  consommation_12_mois: number;
  entree_12_mois: number;
  entree_3_mois: number;
  utilisation_produit: string | null;
  bcRefs: BcRef[];
  importRefs: DossierRef[];
};

type BcLigneRow = {
  id: number;
  article_id: number | null;
  code: string;
  n_doss_4d: string | null;
  n_doss_erp: string | null;
  quantite: number | null;
  statut: string | null;
  // date de la commande (BC)
  date_jour: string | null;
};

type ImportEvenementRow = {
  bc_ligne_id: number;
  n_doss_4d_import: string | null;
  n_doss_erp_import: string | null;
  quantite_importee: number;
  lot_stock_id: number | null;
};

type DossierStatutRow = {
  n_doss_4d: string | null;
  n_doss_erp: string | null;
  statut: string | null;
  date_prevue_reception: string | null;
};

export type BcRef = {
  code: string;
  date: string | null;
  nDoss4d: string | null;
  nDossErp: string | null;
  quantite: number;
};

export type DossierRef = {
  nDoss4d: string | null;
  nDossErp: string | null;
  qteImportee: number;
  datePrevueReception: string | null;
};

export const fetchAllArticlesMp = () => lireArticlesMp<ArticleMpRow>("id, nom_article, categorie, sous_famille, unite, min_stock, max_stock, utilisation", "id");

export const fetchAllBcLignes = () => lireLignesBc<BcLigneRow>("id, article_id, code, n_doss_4d, n_doss_erp, quantite, statut, date_jour", "id");

export const fetchAllImportEvenements = () => lireImportsBc<ImportEvenementRow>("bc_ligne_id, n_doss_4d_import, n_doss_erp_import, quantite_importee, lot_stock_id", "id");

export async function fetchAllDossierStatuts() {
  const { data, error } = await supabaseServer
    .from("dossiers_import_mp_statut")
    .select("n_doss_4d, n_doss_erp, statut, date_prevue_reception");

  if (error) return { rows: [] as DossierStatutRow[], error };

  return { rows: (data ?? []) as DossierStatutRow[], error: null };
}

// Couleur de la case ARTICLE (pas toute la ligne) :
//  - JAUNE  : une commande (BC) et PAS d'import - toujours, meme si le stock depasse la consommation des 3 derniers mois (demande de l'utilisateur) ;
//  - VERT   : un import est en cours, et le stock (Depot E moins TO) est egal ou inferieur a la consommation des 3 derniers mois ;
//  - ORANGE : ni commande (BC) ni import, avec un stock egal ou inferieur a cette consommation.
// Sinon la case reste blanche.
export type CouleurAlerte = "jaune" | "vert" | "orange";

// Ordre des couleurs dans chaque sous-famille : le plus urgent d'abord (rien de commande, puis commande sans import, puis import en cours),
// les articles non allumes a la fin
export const ORDRE_COULEURS = { orange: 0, jaune: 1, vert: 2, blanc: 3 } as const;

// Ordre des CATEGORIES (BASE, MP cosmetique, colorant cosmetique...) et des sous-familles : voir lib/ordre-categories-mp.ts, le meme que
// Proposition de Commande MP.

export function couleurAlerte(stock: number, consommation3Mois: number, aUnBc: boolean, aUnImport: boolean): CouleurAlerte | null {
  if (aUnBc && !aUnImport) return "jaune";
  if (!(stock <= consommation3Mois)) return null;
  return aUnImport ? "vert" : "orange";
}
