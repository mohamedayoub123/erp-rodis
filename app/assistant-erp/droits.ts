// Quelles pages un utilisateur doit pouvoir VOIR pour que l'assistant lise ces donnees a sa place.
// L'assistant ne montre jamais plus que ce que l'utilisateur verrait lui-meme dans l'ERP.

export type FamilleArticle = "mp" | "pf";

export const DROITS = {
  // Matiere premiere et articles de conditionnement (etiquettes, flacons, cartons...)
  chercherMp: ["articlesMatierePremiere", "stockActuelMp", "stockMatierePremiere", "commandeBcMp", "commandeMp"],
  stockMp: ["stockActuelMp", "stockMatierePremiere"],
  commandesMp: ["commandeBcMp", "commandeMp", "stockActuelMp"],
  // Produits finis
  chercherPf: ["articlesProduitFini", "stockActuelPf", "stock", "commandesListe"],
  stockPf: ["stockActuelPf", "stock"],
  // De quelle PL (programme de production) vient le stock : les pages qui montrent le numero de PL d'un code
  programmesPf: ["productionRapportFluxCode", "historiqueProgramme", "historiqueProgrammeDispatcher"],
  commandesClients: ["commandesListe"],
} as const;

export const TOUS_LES_DROITS: string[] = [...new Set(Object.values(DROITS).flat())];

// Vrai si l'utilisateur voit au moins une des pages (carte des droits deja calculee, ou test direct plus bas)
export function voitUneDesPages(pageViewMap: Record<string, boolean>, cles: readonly string[]) {
  return cles.some((cle) => pageViewMap[cle] === true);
}
