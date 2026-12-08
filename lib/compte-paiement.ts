// Le nom affiche des deux comptes par lesquels on paie ou on est paye (utilisable aussi dans le navigateur).
export function compteLabel(compteCode: string) {
  if (compteCode === "521000") return "Banque";
  if (compteCode === "571000") return "Caisse";
  return compteCode;
}
