// Ecriture des nombres a l'ecran, a la francaise (espace des milliers, virgule). Pour les dates, voir
// lib/format-date.ts et lib/dates.ts.

// Au plus 2 decimales (le cas courant).
export function formaterNombre(valeur: number, decimales = 2) {
  return valeur.toLocaleString("fr-FR", { maximumFractionDigits: decimales });
}

// Une quantite de stock (kg, pieces...) : au plus 3 decimales.
export function formaterQuantite(valeur: number, decimales = 3) {
  return valeur.toLocaleString("fr-FR", { maximumFractionDigits: decimales });
}

// Sans decimale.
export function formaterEntier(valeur: number) {
  return valeur.toLocaleString("fr-FR", { maximumFractionDigits: 0 });
}

export function formaterFcfa(valeur: number) {
  return `${valeur.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} FCFA`;
}
