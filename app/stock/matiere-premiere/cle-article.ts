// BC et Commande matiere premiere : reconnaitre un article par son nom.

// Cle de correspondance article: recalculee ici depuis nom_article des deux
// cotes (pas depuis la colonne article_normalise stockee, dont le format a
// diverge selon l'origine des donnees - import initial en masse vs saisie
// via ce formulaire) - sinon la resolution rate silencieusement pour la
// majorite des articles et la ligne BC finit avec article_id null.
// Commande s'en sert aussi pour rattacher a l'affichage les anciennes lignes
// restees sans article_id.
export function normalizeArticle(value: string) {
  return value.replace(/\s+/g, "").trim().toUpperCase();
}
