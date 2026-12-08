// Ce qu'on a tape dans une case de quantite ("12,5" ou "12.5"), 0 si ce n'est pas un nombre.

export function nombreSaisi(texte: string): number {
  const valeur = Number(texte.replace(",", "."));
  return Number.isFinite(valeur) ? valeur : 0;
}
