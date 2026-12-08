// Poids ou prix d'UNE piece de chaque type d'article de conditionnement, saisi par l'utilisateur sur le rapport
// "Eau / Base / MP par type" (comme les % eau / base). Fichier sans acces a la base : utilise par la page, l'action ET le tableau.

export type Mesure = "poids" | "prix";

// Les types ranges en "article de conditionnement plastique" dans l'ERP se comptent en poids (grammes par piece) ;
// les autres (cosmetique et verre) en prix (FCFA par piece)
const TYPES_AU_POIDS = new Set(["flacon", "flacon_pet", "pot", "pot_pet", "capsule"]);

export function mesureDuType(cle: string): Mesure {
  return TYPES_AU_POIDS.has(cle) ? "poids" : "prix";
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
  const resultat: PoidsPrix = { poids: {}, prix: {} };
  const brut = donnees[CLE_POIDS_PRIX] as Partial<Record<Mesure, Record<string, unknown>>> | undefined;
  for (const mesure of ["poids", "prix"] as const) {
    for (const [cle, valeur] of Object.entries(brut?.[mesure] ?? {})) {
      if (typeof valeur === "number" && Number.isFinite(valeur) && valeur >= 0) resultat[mesure][cle] = valeur;
    }
  }
  return resultat;
}
