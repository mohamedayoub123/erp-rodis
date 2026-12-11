// Parties de la contenance des matieres premieres qui n'ont besoin d'aucune base de donnees (liste des types, unite, lecture d'un champ, texte
// "Sac de 25 kg") : fichier PUR, utilisable aussi dans un ecran cote navigateur. lib/contenance-mp.ts les reexporte pour tous les anciens appels.

// Liste fixe des types de contenant (le code est ce qui est enregistre)
export const CONDITIONNEMENTS = [
  { code: "SAC", libelle: "Sac" },
  { code: "FUT", libelle: "Fût" },
  { code: "BARRIQUE", libelle: "Barrique" },
  { code: "CARTON", libelle: "Carton" },
  { code: "BIDON", libelle: "Bidon" },
  { code: "COLIS", libelle: "Colis" },
] as const;

export type CodeConditionnement = (typeof CONDITIONNEMENTS)[number]["code"];

// Unite dans laquelle la contenance se compte, d'apres l'unite de l'article : "pieces" pour un article compte a la piece
// (unite pcs : cartons, articles de conditionnement), "kg" pour le reste. null/undefined = unite inconnue -> kg.
export function uniteContenance(uniteArticle: string | null | undefined): "kg" | "pièces" {
  return /^(pcs?|pi[eè]ces?|unit[eé]s?)$/i.test(String(uniteArticle ?? "").trim()) ? "pièces" : "kg";
}

// Nombre saisi dans un formulaire ("25", "25,5") : null si vide ou invalide
export function lireContenance(valeur: FormDataEntryValue | null): number | null {
  const texte = String(valeur ?? "").trim().replace(",", ".");
  if (!texte) return null;
  const nombre = Number(texte);
  return Number.isFinite(nombre) ? nombre : null;
}

// Type choisi dans la liste : null si rien n'est choisi ; une valeur hors liste est refusee
export function lireConditionnement(valeur: FormDataEntryValue | null): CodeConditionnement | null {
  const texte = String(valeur ?? "").trim().toUpperCase();
  if (!texte) return null;
  const trouve = CONDITIONNEMENTS.find((c) => c.code === texte);
  if (!trouve) throw new Error("Type de contenance invalide : choisis Sac, Fût, Barrique, Carton, Bidon ou Colis.");
  return trouve.code;
}

// "Sac de 25 kg", "Carton de 1 000 pièces", "25 kg" (sans type), "Sac" (sans nombre) ; "-" si rien. uniteArticle = unite de
// l'article (pcs -> pièces, sinon kg).
export function formaterContenance(
  valeur: number | null | undefined,
  conditionnement?: string | null,
  uniteArticle?: string | null
): string {
  const libelle = CONDITIONNEMENTS.find((c) => c.code === conditionnement)?.libelle ?? null;
  const unite = uniteContenance(uniteArticle);
  const nombre =
    valeur === null || valeur === undefined
      ? null
      : `${Number(valeur).toLocaleString("fr-FR", { maximumFractionDigits: 3 })} ${unite === "pièces" && Number(valeur) <= 1 ? "pièce" : unite}`;
  if (libelle && nombre) return `${libelle} de ${nombre}`;
  return libelle ?? nombre ?? "-";
}
