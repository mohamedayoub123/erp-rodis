// Ecart entre la contenance ecrite sur l'article (en litre ou kg : 0,2 = 200 g) et la moyenne des poids saisis au
// Conditionnement (en grammes, Entree simple ou Entree par ligne). Logique pure, sans lecture de base.

export const SEUIL_ECART_GRAMMES = 5;
const CONTENANCE_MAX = 30;

export type PoidsSaisi = { grammes: number; date: string | null };

export type ResumePoids = {
  moyenne: number;
  nb: number;
  min: number;
  max: number;
  // Fautes de frappe : affichees, mais pas comptees dans la moyenne
  ecartees: number[];
  derniere: string | null;
};

const loin = (grammes: number, repere: number) => Math.abs(grammes - repere) > repere * 0.5;

// Une saisie a plus de 50 % de la valeur normale des saisies du meme article est une faute de frappe (5 800 g au lieu
// de 580 g). La valeur normale est celle du milieu (mediane), et non la contenance : si la contenance ecrite est
// fausse, toutes les saisies s'en eloignent ensemble et restent comptees. Avec 2 saisies qui se contredisent, c'est la
// contenance (en grammes) qui les departage ; avec une seule, impossible de juger.
export function resumerPoids(saisies: PoidsSaisi[], contenanceGrammes: number | null = null): ResumePoids | null {
  const valides = saisies.filter((s) => Number.isFinite(s.grammes) && s.grammes > 0);
  if (valides.length === 0) return null;

  const tri = valides.map((s) => s.grammes).sort((a, b) => a - b);
  let repere: number | null = tri.length >= 3 ? tri[Math.floor((tri.length - 1) / 2)] : null;
  if (tri.length === 2 && contenanceGrammes) {
    const proches = tri.filter((g) => !loin(g, contenanceGrammes));
    if (proches.length === 1) repere = proches[0];
  }
  const estFausse = (grammes: number) => repere !== null && loin(grammes, repere);

  const gardees = valides.filter((s) => !estFausse(s.grammes));
  const poids = gardees.map((s) => s.grammes);
  return {
    moyenne: poids.reduce((somme, g) => somme + g, 0) / poids.length,
    nb: poids.length,
    min: Math.min(...poids),
    max: Math.max(...poids),
    ecartees: valides.filter((s) => estFausse(s.grammes)).map((s) => s.grammes),
    derniere: gardees.reduce<string | null>((plus, s) => (s.date && (!plus || s.date > plus) ? s.date : plus), null),
  };
}

// Positif : on remplit plus que la contenance ecrite. Arrondi au centieme de gramme (0,237 x 1000 ne tombe pas juste).
export function ecartGrammes(contenance: number, moyenne: number) {
  return Math.round((moyenne - contenance * 1000) * 100) / 100;
}

export function depasseSeuil(ecart: number) {
  return Math.abs(ecart) > SEUIL_ECART_GRAMMES;
}

// Un poids saisi sert aux calculs en kg seulement s'il est a 50 % pres de la contenance de l'article : au-dela c'est une
// faute de frappe, et le rapport garde la contenance ecrite.
export function poidsPlausible(grammes: number, contenance: number | null | undefined) {
  if (!(grammes > 0)) return false;
  return !(contenance && contenance > 0) || !loin(grammes, contenance * 1000);
}

export function lireContenanceSaisie(saisie: string): { valeur: number } | { erreur: string } {
  const texte = saisie.trim().replace(",", ".");
  const valeur = Number(texte);
  if (!texte || !Number.isFinite(valeur) || valeur <= 0) return { erreur: "Écris un nombre plus grand que 0." };
  if (valeur > CONTENANCE_MAX) return { erreur: "Écris en litre ou en kg : 200 ml s'écrit 0,2." };
  return { valeur };
}
