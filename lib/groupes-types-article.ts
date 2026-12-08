import type { SousGroupe } from "@/lib/transfer-order-programme";

// Regroupement des types d'article par famille de produit fini, pour repartir une demande en Transfer Orders.

// Les 9 familles de produit fini demandees, chacune sa propre Transfer
// Order - plusieurs type_article bruts (avec fautes de frappe/espaces dans
// les donnees reelles, ex: "Anti sptique ", "lave vitre ") sont regroupes
// ensemble quand demande (Parfume+Antiseptique+Lave vitre, Huile+Serum, Gel
// douche+Gel).
export const TYPE_GROUPS: { label: string; types: string[] }[] = [
  { label: "Clarifiant", types: ["clarifiant"] },
  { label: "Hydratant", types: ["hydratant"] },
  { label: "Parfume - Antiseptique - Lave vitre", types: ["parfume", "anti sptique", "anti septique", "lave vitre"] },
  { label: "Huile - Serum", types: ["huile", "serum"] },
  { label: "Gel douche - Gel", types: ["gel douche", "gel"] },
  { label: "Pommade", types: ["pommade"] },
  { label: "Menthole", types: ["menthole"] },
  { label: "Talc", types: ["talc"] },
  { label: "Savon", types: ["savon"] },
];

export function mapTypeArticleToGroupe(typeArticle: string | null): string {
  const normalized = (typeArticle || "").trim().toLowerCase();
  for (const group of TYPE_GROUPS) {
    if (group.types.some((t) => normalized === t || normalized.includes(t))) {
      return group.label;
    }
  }
  return "Autre";
}

// Colorant (COLORANT PLAS. / Col_Cosm / Col_cosm), Base (categorie exacte
// "BASE") ET toute categorie MP generique (mot "MP" isole dans la categorie,
// ex: "mp cosm", "mp plastique") vont TOUJOURS ensemble dans la MEME
// Transfer Order, separee de l'emballage - Sleeve, Carton, Spray, Pump,
// Etiquette... ("Autre") - 2 groupes au total, pas 3. Le mot "MP" doit etre
// un token isole (espace/tiret autour) pour ne pas matcher par accident des
// mots comme "PUMP" ou "CAPSULES-IMP" qui contiennent "MP" en sous-chaine.
export function categorieSousGroupe(categorie: string | null): SousGroupe {
  const normalized = (categorie || "").trim().toUpperCase();
  const tokens = normalized.split(/[^A-Z0-9]+/).filter(Boolean);
  const isChimique =
    normalized.includes("COLORANT") ||
    normalized.includes("COL_COSM") ||
    normalized.includes("COL COSM") ||
    normalized === "BASE" ||
    tokens.includes("MP");
  return isChimique ? "Colorant-Base" : "Autre";
}
