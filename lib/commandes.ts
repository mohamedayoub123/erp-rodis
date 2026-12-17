// Regles communes sur les commandes (calculs seuls, sans base) : statuts, numero de proforma, ordre des lignes.

import { familyRank, articleTypeRank, articleContenanceFromName } from "@/lib/gamme-families";

// Le <select> de statut ne propose que 4 choix (En cours/Stand/BL
// transforme/Livree) - un statut "technique" (FIFO_PARTIEL/FIFO_CALCULE/
// SAISIE_WEB) se range dans "En cours" pour l'affichage, comme partout
// ailleurs dans l'app (voir formatStatus). Sert a detecter si le Save
// represente un VRAI changement de statut (l'utilisateur a choisi un autre
// bouton) ou juste un Save sans y toucher - dans ce 2e cas, on ne doit pas
// ecraser la valeur technique precise avec "EN_COURS".
export function statutBucket(value: string | null | undefined) {
  const v = (value || "").toUpperCase();
  return v === "STAND" || v === "BL_TRANSFORME" || v === "LIVREE" ? v : "EN_COURS";
}

// Les statuts "techniques" (FIFO_PARTIEL/FIFO_CALCULE/SAISIE_WEB) ne s'affichent
// jamais tels quels : ils comptent comme "En cours" partout.
export function formatStatus(value: string | null) {
  const status = (value || "").toUpperCase();

  if (status === "LIVREE") return "Livree";
  if (status === "BL_TRANSFORME") return "BL transforme";
  if (status === "STAND") return "Stand";
  if (status === "EN_COURS") return "En cours";
  if (status === "FIFO_PARTIEL") return "En cours";
  if (status === "FIFO_CALCULE") return "En cours";
  if (status === "SAISIE_WEB") return "En cours";

  return value || "-";
}

// Sibling trucks are stored as "<proforma>-2", "<proforma>-3"... to satisfy
// the unique constraint on numero_proforma - strip that for display so the
// user only ever sees the plain number.
export function getBaseProforma(numeroProforma: string) {
  return numeroProforma.replace(/-\d+$/, "");
}

// Les dates rangees dans le commentaire d'une commande (ecrites par app/commandes/marqueurs-statut.ts).
// STATUT_DATE_ : date a laquelle la commande est ENTREE dans ce statut (pas la date de creation).
export function extractStatusDateValue(commentaire: string | null | undefined, statusKey: string) {
  if (!commentaire) return "";

  const parts = commentaire.split("|").map((part) => part.trim());
  const token = parts.find((part) => part.startsWith(`STATUT_DATE_${statusKey}:`));
  return token ? token.replace(`STATUT_DATE_${statusKey}:`, "").trim() : "";
}

// NUMERO_BL : le numero du bon de livraison d'un camion, saisi dans la liste des commandes.
export function extractNumeroBl(commentaire: string | null | undefined) {
  const token = (commentaire || "")
    .split("|")
    .map((part) => part.trim())
    .find((part) => part.startsWith("NUMERO_BL:"));
  return token ? token.replace("NUMERO_BL:", "").trim() : "";
}

// Dates saisies dans la Liste des clients, une par camion : planification du chargement et disponibilite du camion.
export const MARQUEURS_DATE_LISTE = { planification: "PLANIF_CHARGEMENT", camion: "DISPO_CAMION" } as const;
export type ChampDateListe = keyof typeof MARQUEURS_DATE_LISTE;

// "AAAA-MM-JJ" d'un jour qui existe (annee 2020 a 2099) : en tapant l'annee chiffre par chiffre, le champ date passe par 0002, 0020...
export function estJourValide(jour: string) {
  if (!/^20[2-9]\d-\d{2}-\d{2}$/.test(jour)) return false;
  const date = new Date(`${jour}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === jour;
}

export function extractDateListe(commentaire: string | null | undefined, champ: ChampDateListe) {
  const prefixe = `${MARQUEURS_DATE_LISTE[champ]}:`;
  const token = (commentaire || "")
    .split("|")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefixe));
  const jour = token ? token.slice(prefixe.length).trim() : "";
  return estJourValide(jour) ? jour : "";
}

// Cases a cocher de la Liste des clients, une par camion : "Camion" (OK / NOK) et "Declaration".
export const MARQUEURS_CASE_LISTE = { camionOk: "CAMION_OK", declaration: "DECLARATION_OK" } as const;
export type CaseListe = keyof typeof MARQUEURS_CASE_LISTE;

export function extractCaseListe(commentaire: string | null | undefined, champ: CaseListe) {
  const marque = `${MARQUEURS_CASE_LISTE[champ]}:oui`;
  return (commentaire || "").split("|").some((part) => part.trim() === marque);
}

// PRET_STOCK_DATE : la case "Pret en stock" de la liste des commandes.
export function extractPretStockDate(commentaire: string | null | undefined) {
  if (!commentaire) return "";

  const parts = commentaire.split("|").map((part) => part.trim());
  if (!parts.includes("PRET_STOCK:oui")) return "";
  const token = parts.find((part) => part.startsWith("PRET_STOCK_DATE:"));
  return token ? token.replace("PRET_STOCK_DATE:", "").trim() : "";
}

// DATE_TRANSITION_ : posee des qu'une commande quitte un statut, MEME si elle saute directement de Stand vers
// BL transforme / Livree sans jamais avoir eu de statut "En cours" explicite (STATUT_DATE_EN_COURS reste alors
// vide). Les calculs de delai s'en servent en repli : le temps passe en Stand ne compte jamais.
export function extractTransitionDate(commentaire: string | null | undefined, transitionKey: string) {
  if (!commentaire) return "";

  const parts = commentaire.split("|").map((part) => part.trim());
  const token = parts.find((part) => part.startsWith(`DATE_TRANSITION_${transitionKey}:`));
  return token ? token.replace(`DATE_TRANSITION_${transitionKey}:`, "").trim() : "";
}

// Meme ordre que /articles/produit-fini et /tableau-commandes : familles (White Secret en premier), puis dans une
// famille par type d'article (Lait, Creme, DSR...), contenance decroissante et alphabetique. La page d'une commande
// et le Despatcher l'utilisent tous les deux, pour que "1ere ligne de la commande" = "1ere ligne dispatchee"
// (ordre_ligne des resultats FIFO qui en decoule).
export function sortLignesByFamily<
  T extends {
    articles:
      | { nom_article?: string | null; gamme?: string | null }
      | { nom_article?: string | null; gamme?: string | null }[]
      | null;
  }
>(lignes: T[]): T[] {
  function resolveArticle(ligne: T) {
    const relation = ligne.articles;
    return Array.isArray(relation) ? relation[0] : relation;
  }

  return [...lignes].sort((a, b) => {
    const articleA = resolveArticle(a);
    const articleB = resolveArticle(b);

    const rankA = familyRank(articleA?.gamme ?? null);
    const rankB = familyRank(articleB?.gamme ?? null);
    if (rankA !== rankB) return rankA - rankB;

    const typeRankA = articleTypeRank(articleA?.nom_article ?? null);
    const typeRankB = articleTypeRank(articleB?.nom_article ?? null);
    if (typeRankA !== typeRankB) return typeRankA - typeRankB;

    const contenanceDiff =
      articleContenanceFromName(articleB?.nom_article ?? null) -
      articleContenanceFromName(articleA?.nom_article ?? null);
    if (contenanceDiff !== 0) return contenanceDiff;

    return String(articleA?.nom_article ?? "").localeCompare(String(articleB?.nom_article ?? ""), "fr", {
      sensitivity: "base",
    });
  });
}
