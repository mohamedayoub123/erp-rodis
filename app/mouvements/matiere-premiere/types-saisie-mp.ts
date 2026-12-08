// Les types de la saisie des entrees et sorties de matiere premiere.

// Liste d'articles proposee : seulement les premiers resultats sont dessines (2 700 boutons a chaque frappe
// rendaient les ecrans Entree / Sortie lents) ; un message invite a preciser la recherche pour voir la suite.
export const LIMITE_ARTICLES_AFFICHES = 120;

export type ArticleMpOption = {
  id: number;
  label: string;
  unite: string;
};

export type LotMpOption = {
  id: number;
  articleLabel: string;
  numeroLot: string;
  unite: string;
  stock: number;
};

export type LotBalanceMpOption = {
  article_id: number;
  numero_lot: string;
  stock: number;
};

export type PendingEntreeMp = {
  article_id: number;
  article_label: string;
  date_reception: string;
  quantite: number;
  unite: string;
  numero_lot: string;
  date_fabrication: string;
  date_expiration: string;
  fournisseur: string;
  n_doss_erp: string;
  n_doss_4d: string;
  emplacement: string;
  note: string;
};

export type PendingSortieMp = {
  article_id: number;
  article_label: string;
  numero_lot: string;
  date_sortie: string;
  quantite: number;
  client: string;
  n_doss_erp: string;
  n_doss_4d: string;
  note: string;
  admin: boolean;
};
