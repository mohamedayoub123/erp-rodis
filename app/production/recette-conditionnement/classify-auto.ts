// Comment la quantite d'un article de la recette de conditionnement se calcule toute seule.

export type AutoKind = "vrac" | "piece" | "carton" | "dispenseur" | null;

// Tous les articles MP de la formule se calculent automatiquement par
// rapport au nombre de cartons du lot : par defaut a raison de 1 par piece
// (sleeve, capsule, etiquette, pot/flacon...), "display" = le dispenseur
// (qt = dispenseur_pcs_carton de l'article PF), "carton" = la boite qui
// suit directement le nb de cartons. Toujours modifiable a la main ensuite.
export function classifyAuto(label: string): AutoKind {
  const upper = label.toUpperCase();
  if (upper.includes("DISPLAY")) return "dispenseur";
  if (upper.includes("CARTON")) return "carton";
  return "piece";
}
