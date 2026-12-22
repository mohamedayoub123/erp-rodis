// Cout reel : la periode ou le code demande.

export type CoutReelPeriode = { dateFrom?: string; dateTo?: string; months?: string[]; code?: string };

export type LigneIncertaine = { ligneId: number; code: string; motifs: string[] };

export function moisDe(dateJour: string) {
  return dateJour.slice(0, 7);
}

// Borne superieure EXCLUSIVE (1er jour du mois suivant) pour un filtre
// ".lt()" sur une colonne date - evite de construire une date invalide type
// "2026-02-31" en visant juste le dernier jour du mois demande.
export function nextMonthFirstDay(moisKey: string) {
  const [annee, mois] = moisKey.split("-").map(Number);
  const moisSuivant = mois === 12 ? 1 : mois + 1;
  const anneeSuivante = mois === 12 ? annee + 1 : annee;
  return `${anneeSuivante}-${String(moisSuivant).padStart(2, "0")}-01`;
}

// Dates a lire pour les mois demandes (tries) : avec UN MOIS DE MARGE avant et apres. Une machine
// d'energie se partage entre les machines qui tournent EN MEME TEMPS, et une fabrication peut etre
// datee (conditionnement) du mois suivant : sans la marge elle manquait, et le meme article coutait
// plus ou moins cher selon le filtre.
export function periodeAvecMarge(moisTries: string[]): { from: string; toExclusive: string } | undefined {
  if (moisTries.length === 0) return undefined;
  const [annee, mois] = moisTries[0].split("-").map(Number);
  const precedent = mois === 1 ? `${annee - 1}-12` : `${annee}-${String(mois - 1).padStart(2, "0")}`;
  const suivant = nextMonthFirstDay(moisTries[moisTries.length - 1]).slice(0, 7);
  return { from: `${precedent}-01`, toExclusive: nextMonthFirstDay(suivant) };
}

export function matchesPeriode(dateJour: string, periode: CoutReelPeriode) {
  if (periode.months && periode.months.length > 0) {
    return periode.months.includes(moisDe(dateJour));
  }
  if (periode.dateFrom && dateJour < periode.dateFrom) return false;
  if (periode.dateTo && dateJour > periode.dateTo) return false;
  return true;
}

// Compare insensible a la casse/espaces (le champ "Lot / code" de la page
// est tape a la main, ex: "aa4252" alors que le code reel est "AA4252") -
// bug reel confirme : le filtre "code" ne matchait jamais rien saisi en
// minuscule, ET n'etait meme pas applique du tout aux entrees Conditionnement/
// Emballage (voir cartonEntriesPertinents/emballageEntriesPertinentes
// plus bas) - Cout electricite/Cout journaliers restaient donc TOUJOURS
// ceux de tout l'article, meme avec un code precis dans le filtre.
export function matchesCode(code: string, periode: CoutReelPeriode) {
  if (!periode.code) return true;
  return code.trim().toUpperCase() === periode.code.trim().toUpperCase();
}
