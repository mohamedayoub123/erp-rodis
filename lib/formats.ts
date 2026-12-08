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

// Sans decimale, et 0 quand la valeur manque.
export function formatQuantity(value: number) {
  return new Intl.NumberFormat("fr-FR", {
    maximumFractionDigits: 0,
  }).format(Number(value || 0));
}

// Case de tableau : entier arrondi, ou rien.
export function formatCell(value: number | null) {
  if (value === null) return "";
  return Math.round(value).toLocaleString("fr-FR");
}

// Comme formaterFcfa, mais "-" quand la valeur manque.
export function formaterFcfaOuTiret(value: number | null) {
  if (value === null) return "-";
  return `${value.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} FCFA`;
}

// Comme formaterNombre, mais sans decimale par defaut.
export function formaterNombreRond(valeur: number, decimales = 0): string {
  return valeur.toLocaleString("fr-FR", { maximumFractionDigits: decimales });
}
