// Codes de dispatch des lignes d'un PL : une ligne decoupee en plusieurs lots porte plusieurs codes separes par virgule
// dans numero_lot (voir le meme split ailleurs pour ce champ). Chaque code une seule fois, dans l'ordre des lignes.
export function codesDesLignes(lignes: { numero_lot: string | null }[]): string[] {
  return [...new Set(lignes.flatMap((l) => (l.numero_lot || "").split(",").map((c) => c.trim()).filter(Boolean)))];
}
