// Poids et prix de chaque type d'article de conditionnement, saisis par l'utilisateur sur le rapport "Eau / Base / MP par type"
// (comme les % eau / base). Fichier sans acces a la base : utilise par la page, l'action ET le tableau.

// poids = grammes d'une piece ; prixKg = FCFA d'1 kg de matiere ; prix = FCFA d'une piece
export type Mesure = "poids" | "prixKg" | "prix";
export const MESURES: Mesure[] = ["poids", "prixKg", "prix"];

export const UNITES: Record<Mesure, string> = { poids: "g", prixKg: "FCFA le kg", prix: "FCFA la piece" };

// Les types ranges en "article de conditionnement plastique" dans l'ERP se comptent en poids puis au prix du kg de matiere ;
// les autres (cosmetique et verre) au prix de la piece
const TYPES_AU_POIDS = new Set(["flacon", "flacon_pet", "pot", "pot_pet", "capsule"]);

export function estPlastique(cle: string): boolean {
  return TYPES_AU_POIDS.has(cle);
}

// Les cases d'un type
export function mesuresDuType(cle: string): Mesure[] {
  return estPlastique(cle) ? ["poids", "prixKg"] : ["prix"];
}

// Valeurs enregistrees, par type
export type PoidsPrix = Record<Mesure, Record<string, number>>;

// Gardees dans la meme table de reglages que les pourcentages (voir lib/composition-vrac-donnees.ts), sous cette cle
export const CLE_POIDS_PRIX = "conditionnement_poids_prix";

// Case vide : null. Saisie illisible, negative ou demesuree : NaN.
export function lireValeurUnitaire(saisie: string | number | null | undefined): number | null {
  const texte = String(saisie ?? "")
    .replace(/\s/g, "")
    .replace(",", ".");
  if (texte === "") return null;
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(texte)) return Number.NaN;
  const valeur = Number(texte);
  if (valeur > 1_000_000) return Number.NaN;
  return Math.round(valeur * 1000) / 1000;
}

export function poidsPrixDesReglages(donnees: Record<string, unknown>): PoidsPrix {
  const resultat: PoidsPrix = { poids: {}, prixKg: {}, prix: {} };
  const brut = donnees[CLE_POIDS_PRIX] as Partial<Record<Mesure, Record<string, unknown>>> | undefined;
  for (const mesure of MESURES) {
    for (const [cle, valeur] of Object.entries(brut?.[mesure] ?? {})) {
      if (typeof valeur === "number" && Number.isFinite(valeur) && valeur >= 0) resultat[mesure][cle] = valeur;
    }
  }
  return resultat;
}
