// Dans un programme, le vrac se fabrique toujours par 50 kg : le multiple de 50 le plus proche (145 -> 150, 91 -> 100,
// 110 -> 100), jamais moins de 50, et en restant entre le Min et le Max d'une preparation. Calcul seul, partage par la
// planification automatique et la grille "Programme par ligne".

export const PAS_VRAC = 50;
const EPS = 1e-6;

export type LimitesVrac = { min?: number | null; max?: number | null };

export const parPasInferieur = (kg: number, pas = PAS_VRAC) => Math.floor(kg / pas + EPS) * pas;
export const parPasSuperieur = (kg: number, pas = PAS_VRAC) => Math.ceil(kg / pas - EPS) * pas;
export const parPasProche = (kg: number, pas = PAS_VRAC) => Math.floor(kg / pas + 0.5 + EPS) * pas;

// Plancher et plafond (multiples de 50) d'un vrac, selon le nombre de preparations qu'il demande. null = cette cuve ne
// peut pas travailler par 50 (Max sous 50 kg, ou aucun multiple de 50 entre le Min et le Max).
export function bornesPar50(kg: number, limites: LimitesVrac): { plancher: number; plafond: number; preparations: number } | null {
  const min = Number(limites.min) > 0 ? Number(limites.min) : 0;
  const max = Number(limites.max) > 0 ? Number(limites.max) : 0;
  // 3 010 kg avec un Max de 3 000 : l'arrondi tient dans une seule preparation, pas besoin d'une deuxieme
  const utile = Math.min(kg, Math.max(PAS_VRAC, parPasProche(kg)));
  const preparations = max ? Math.max(1, Math.ceil(utile / max - EPS)) : 1;
  const plancher = Math.max(PAS_VRAC, parPasSuperieur(preparations * min));
  const plafond = max ? parPasInferieur(preparations * max) : Number.POSITIVE_INFINITY;
  return plancher <= plafond ? { plancher, plafond, preparations } : null;
}

export function vracPar50(kg: number, limites: LimitesVrac = {}): number | null {
  if (!(kg > 0)) return null;
  const bornes = bornesPar50(kg, limites);
  return bornes ? Math.min(bornes.plafond, Math.max(bornes.plancher, parPasProche(kg))) : null;
}
