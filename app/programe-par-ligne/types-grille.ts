// Les types de la grille « Programme par ligne ».

export type LigneRow = {
  zone: string;
  chaine: string;
  // Machine Conditionnement reelle derriere cette ligne (voir
  // fetchConditionnementZoneGroups, page.tsx) - toujours fixe une fois la
  // grille affichee, comme zone/chaine.
  machineId: number;
  typeProduit: string[];
};

// Machine de Fabrication proposee dans le nouveau picker par ligne -
// "categorie" vient de machines.zone (Automatique/Manuel/Semi auto pour les
// machines Fabrication, PAS une vraie zone - voir page.tsx).
export type FabricationMachineOption = {
  id: number;
  nom: string;
  categorie: string | null;
  typeProduit: string[];
};

export type PrefillLigne = {
  zone: string;
  chaine: string;
  article_id: number | null;
  produit: string | null;
  type_article: string | null;
  qt_carton: number | null;
  vrac_a_fabriquer: number | null;
  plateforme: string | null;
  programe: string | null;
  machine_fabrication_id?: number | null;
  remarque?: string | null;
};

export type ArticleOption = {
  id: number;
  label: string;
  type: string;
  contenance: number | null;
  piecePerCarton: number | null;
  maxVracAuto: number | null;
  vracMaxManuel: number | null;
  // Article vrac (matiere en cuve) derriere ce produit fini - la capacite
  // Fabrication saisie produit par produit (machine_produits) est enregistree
  // sur CET article-la, pas sur l'article fini (voir lib/machine-capacite.ts).
  vracArticleId: number | null;
};

export type RowState = {
  zone: string;
  chaine: string;
  machineId: number;
  articleId: number | null;
  produit: string;
  // Texte de la case Produit (garde dans le brouillon, pas envoye au serveur)
  produitTexte: string;
  typeArticle: string;
  qtCarton: number | null;
  vracAFabriquer: number | null;
  plateforme: string;
  programe: string;
  machineFabricationId: number | null;
};

// Ce qui decide des quantites d'une ligne (porte par le tableau, reactif) : les articles d'une meme chaine se
// partagent ses 8 h, donc la quantite d'une ligne depend des autres lignes de la chaine.
export type EtatLigne = {
  machineId: number;
  articleId: number | null;
  // Texte du champ Vrac saisi ; ne compte que si vracManuel
  vracInput: string;
  vracManuel: boolean;
  machineFabricationId: number | null;
};
