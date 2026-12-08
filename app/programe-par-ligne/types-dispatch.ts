// Les types partages par l'enregistrement et le Dispatch d'un programme.

export type PendingProgrammeRow = {
  zone: string;
  chaine: string;
  // Machine Conditionnement/Fabrication reellement choisies pour cette
  // ligne (voir ligne-programme.tsx). Le Dispatch differe depuis
  // l'Historique (dispatchExistingProgrammeLigneGroupAction) ne connait que la
  // machine Fabrication, enregistree sur la ligne.
  machine_id?: number | null;
  machine_fabrication_id?: number | null;
  article_id: number | null;
  produit: string;
  type_article: string;
  qt_carton: number | null;
  vrac_a_fabriquer: number | null;
  plateforme: string;
  programe: string;
  // Note propre a la ligne (planification automatique) : remplace alors la remarque generale du programme
  remarque?: string | null;
};

export type ArticleFullInfo = {
  id: number;
  gamme: string | null;
  type_article: string | null;
  code_manu: string | null;
  code_auto: string | null;
  contenance: number | null;
  piece_par_carton: number | null;
  max_vrac_auto: number | null;
  vrac_max_manuel: number | null;
  min_vrac: number | null;
  // Article vrac derriere l'article fini - voir lib/machine-capacite.ts,
  // c'est sur cet id que la capacite Fabrication est normalement saisie.
  vrac_article_id: number | null;
};

// Une ligne dispatcher = un lot physique reel (apres decoupage du vrac
// selon le max autorise) - "Programme par ligne" garde le vrac total tel
// quel, seul "Programme Dispatcher" voit les lots decoupes.
// batchKey identifie le lot LOGIQUE dont vient cette ligne : quand la meme
// FAMILLE (gamme+forme - ex: toutes les contenances/variantes de "Gel
// Douche Dermatone", clarifiant et exfoliant confondus) est repartie sur
// plusieurs chaines et que leur besoin combine depasse le max, un lot
// logique peut etre partage entre 2 chaines/contenances (ex: chaine 1 =
// 4500, chaine 2 = 4500, max = 3000 -> 3 lots de 3000, le 2eme lot etant
// compose de 1500 pris sur chaine 1 + 1500 pris sur chaine 2, meme si les 2
// chaines ne font pas exactement le meme article_id).
// Les lignes qui partagent le meme batchKey recoivent alors le MEME code
// genere (voir generateAutoCodes), au lieu d'un code par ligne physique.
export type DispatcherDraftRow = {
  zone: string;
  chaine: string;
  articleId: number;
  produit: string;
  qtVrac: number | null;
  qtCarton: number | null;
  plateforme: string;
  sourceIndex: number;
  batchKey: string;
};
