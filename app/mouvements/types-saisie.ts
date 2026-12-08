// Les types de la saisie des entrees et sorties de produit fini.

export type ArticleOption = {
  id: number;
  label: string;
};

export type LotBatchOption = {
  id: number;
  dateFabrication: string;
};

export type LotOption = {
  id: number;
  articleId: number;
  articleLabel: string;
  numeroLot: string;
  chambre: string;
  codePays: string;
  datePeremption: string;
  stock: number;
  batches: LotBatchOption[];
};

export type PendingEntree = {
  article_id: number;
  article_label: string;
  numero_lot: string;
  date_fabrication: string;
  date_peremption: string;
  quantite: number;
  chambre: string;
  code_pays: string;
  note: string;
};

export type PendingSortie = {
  lot_id: number;
  lot_label: string;
  quantite: number;
  code: string;
  livre_pour: string;
  numero_bl: string;
  preparateur: string;
  remarque: string;
  numero_proforma: string;
};
