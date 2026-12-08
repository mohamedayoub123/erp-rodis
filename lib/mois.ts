// Les noms des mois et l'ecriture d'un mois, partages par les ecrans et les rapports.

// Sans accents : l'ecriture la plus courante a l'ecran.
export const MOIS_NOMS = [
  "Janvier",
  "Fevrier",
  "Mars",
  "Avril",
  "Mai",
  "Juin",
  "Juillet",
  "Aout",
  "Septembre",
  "Octobre",
  "Novembre",
  "Decembre",
];

// Avec accents : rapports matiere premiere.
export const MOIS_LONG = [
  "Janvier", "Février", "Mars", "Avril", "Mai", "Juin",
  "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre",
];

// "2026-08" -> "Aout 2026" - cle triable telle quelle (ordre chronologique).
export function moisLabel(moisKey: string) {
  const [year, month] = moisKey.split("-");
  const index = Number(month) - 1;
  return `${MOIS_NOMS[index] ?? month} ${year}`;
}

// Comme moisLabel, mais un mois absent vaut Janvier (cout reel).
export function monthLabel(monthKey: string) {
  const [year, month] = monthKey.split("-").map(Number);
  return `${MOIS_NOMS[(month || 1) - 1]} ${year}`;
}
