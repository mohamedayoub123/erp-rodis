// Rapport du laboratoire : lectures, filtres, totaux et graphiques.

import { lireLignesTestLabo } from "@/lib/test-labo-rapports";
import { moisLabel } from "@/lib/mois";
import { matchesArticleSearch } from "@/lib/article-search";
import type { PieSlice } from "./test-labo-pie-chart";

// Quand une preparation est non conforme, elle n'a que 2 issues possibles :
// detruite, ou gardee sous derogation (ce qui couvre aussi "A recuperer" -
// meme principe que "sous derogation", garder le lot malgre le hors spec).
// "A detruire" est prioritaire : un lot ne peut pas etre a la fois detruit
// et garde sous derogation.
export function decisionLabel(row: { disposition_qualite: string | null; sous_derogation: boolean | null }) {
  if (row.disposition_qualite === "a_detruire") return "A detruire";
  if (row.disposition_qualite === "a_recuperer" || row.sous_derogation) return "Sous derogation";
  // "Non conforme" auto (parametre hors spec) sans A recuperer/A detruire
  // choisi ensuite - decision encore en attente.
  if (row.disposition_qualite === "non_conforme") return "A recuperer";
  return "-";
}

export const PAGE_SIZE = 200;

export async function preparerRapport({ codeFilter, produitFilter, typeFilter, typeArticleFilter, gammeFilter, dateDebutFilter, dateFinFilter, moisFilter, currentPage }: { codeFilter: string; produitFilter: string; typeFilter: string; typeArticleFilter: string; gammeFilter: string; dateDebutFilter: string; dateFinFilter: string; moisFilter: string; currentPage: number }) {
  const allRows = await lireLignesTestLabo();

  const typeOptions = [...new Set(allRows.map((r) => r.typeLabel).filter((v) => v !== "-"))]
    .sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }))
    .map((label, id) => ({ id, label }));
  const typeArticleOptions = [...new Set(allRows.map((r) => r.typeArticleLabel).filter((v) => v !== "-"))]
    .sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }))
    .map((label, id) => ({ id, label }));
  const gammeOptions = [...new Set(allRows.map((r) => r.gammeLabel).filter((v) => v !== "-"))]
    .sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }))
    .map((label, id) => ({ id, label }));
  const codeOptions = [...new Set(allRows.map((r) => r.code).filter((v): v is string => !!v))]
    .sort((a, b) => a.localeCompare(b, "fr", { numeric: true }))
    .map((label, id) => ({ id, label }));
  const produitOptions = [...new Set(allRows.map((r) => r.produit).filter((p) => p && p !== "-"))]
    .sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }))
    .map((label, id) => ({ id, label }));
  const moisOptions = [...new Set(allRows.map((r) => r.date.slice(0, 7)).filter((m) => m.length === 7))]
    .sort((a, b) => b.localeCompare(a))
    .map((key, id) => ({ id, label: moisLabel(key), value: key }));

  const rows = allRows
    .filter((row) => {
      if (codeFilter && !row.code.toLowerCase().includes(codeFilter)) return false;
      if (produitFilter && !matchesArticleSearch(row.produit, produitFilter)) return false;
      if (typeFilter && row.typeLabel !== typeFilter) return false;
      if (typeArticleFilter && row.typeArticleLabel !== typeArticleFilter) return false;
      if (gammeFilter && row.gammeLabel !== gammeFilter) return false;
      if (dateDebutFilter && (!row.date || row.date < dateDebutFilter)) return false;
      if (dateFinFilter && (!row.date || row.date > dateFinFilter)) return false;
      if (moisFilter && row.date.slice(0, 7) !== moisFilter) return false;
      return true;
    })
    .sort((a, b) => (b.date_saisie_test_labo || "").localeCompare(a.date_saisie_test_labo || ""));

  // Le resume (cartes + repartition par type) porte sur les lignes filtrees
  // (date/produit/code/type), pas sur l'ensemble - pour repondre a "combien
  // sur telle periode / tel produit" sans devoir recompter a la main.
  // Non conforme = tout ce qui a une decision (A detruire, Sous derogation,
  // ou A recuperer) - "sous derogation" veut dire que le lot etait hors
  // spec, donc non conforme, meme si le statut qualite est reste "Conforme".
  const total = rows.length;
  const decisions = rows.map((r) => decisionLabel(r));
  const aDetruire = decisions.filter((d) => d === "A detruire").length;
  const sousDerogation = decisions.filter((d) => d === "Sous derogation").length;
  const aRecuperer = decisions.filter((d) => d === "A recuperer").length;
  const nonConforme = aDetruire + sousDerogation + aRecuperer;
  const conforme = total - nonConforme;

  const countByType = new Map<string, number>();
  for (const row of rows) {
    countByType.set(row.typeLabel, (countByType.get(row.typeLabel) ?? 0) + 1);
  }
  const typeBreakdown = [...countByType.entries()].sort((a, b) => b[1] - a[1]);

  // Combien de preparations par TYPE d'article (gel douche, clarifiant,
  // hydratant...) - meme filtre que le reste de la page. La couleur d'un type
  // suit sa place dans l'ordre alphabetique de TOUS les types (pas son rang
  // dans le filtre) : elle ne change pas quand on filtre.
  const COULEURS_TYPES = [
    "#2563eb",
    "#b45309",
    "#059669",
    "#a21caf",
    "#0e7490",
    "#dc2626",
    "#4d7c0f",
    "#6d28d9",
    "#be123c",
    "#0f766e",
    "#c2410c",
    "#4338ca",
  ];
  const couleurParType = new Map(
    typeArticleOptions.map((option, index) => [option.label, COULEURS_TYPES[index] ?? "#64748b"])
  );
  const statsParType = new Map<string, { total: number; nonConforme: number; kg: number; carton: number }>();
  for (const row of rows) {
    const label = row.typeArticleLabel === "-" ? "Sans type" : row.typeArticleLabel;
    const stats = statsParType.get(label) ?? { total: 0, nonConforme: 0, kg: 0, carton: 0 };
    stats.total += 1;
    stats.kg += row.kgCommande;
    stats.carton += row.cartonCommande;
    if (decisionLabel(row) !== "-") stats.nonConforme += 1;
    statsParType.set(label, stats);
  }
  const typeStats = [...statsParType.entries()]
    .map(([label, stats]) => ({
      label,
      total: stats.total,
      nonConforme: stats.nonConforme,
      conforme: stats.total - stats.nonConforme,
      kg: stats.kg,
      carton: stats.carton,
      color: couleurParType.get(label) ?? "#475569",
    }))
    .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label, "fr"));
  const totalKgCommande = typeStats.reduce((somme, t) => somme + t.kg, 0);
  const totalCartonCommande = typeStats.reduce((somme, t) => somme + t.carton, 0);
  const formaterQuantite = (value: number) => Math.round(value).toLocaleString("fr-FR");
  const typeSlices: PieSlice[] = typeStats.map((t) => ({ label: t.label, value: t.total, color: t.color }));

  // Evolution par mois (graphique multi-courbes) - meme filtre que le reste
  // de la page, triee chronologiquement (le plus ancien a gauche). 5
  // series : total, sous derogation, a detruire (statut qualite) + auto,
  // manuel (plateforme) - toutes en "nombre de preparations", meme axe.
  const monthKeysSet = new Set<string>();
  for (const row of rows) {
    const key = row.date.slice(0, 7);
    if (key.length === 7) monthKeysSet.add(key);
  }
  const monthKeys = [...monthKeysSet].sort((a, b) => a.localeCompare(b));

  const totalByMonth = new Map<string, number>();
  const sousDerogationByMonth = new Map<string, number>();
  const aDetruireByMonth = new Map<string, number>();
  const autoByMonth = new Map<string, number>();
  const manuelByMonth = new Map<string, number>();
  for (const row of rows) {
    const key = row.date.slice(0, 7);
    if (key.length !== 7) continue;
    totalByMonth.set(key, (totalByMonth.get(key) ?? 0) + 1);
    const decision = decisionLabel(row);
    if (decision === "Sous derogation") sousDerogationByMonth.set(key, (sousDerogationByMonth.get(key) ?? 0) + 1);
    if (decision === "A detruire") aDetruireByMonth.set(key, (aDetruireByMonth.get(key) ?? 0) + 1);
    if (row.typeLabel === "Auto") autoByMonth.set(key, (autoByMonth.get(key) ?? 0) + 1);
    if (row.typeLabel === "Manuel") manuelByMonth.set(key, (manuelByMonth.get(key) ?? 0) + 1);
  }

  const monthLabels = monthKeys.map((key) => moisLabel(key));
  const lineChartSeries = [
    {
      key: "total",
      label: "Preparations faites",
      color: "#0d9488",
      values: monthKeys.map((key) => totalByMonth.get(key) ?? 0),
    },
    {
      key: "sous_derogation",
      label: "Sous derogation",
      color: "#c026d3",
      values: monthKeys.map((key) => sousDerogationByMonth.get(key) ?? 0),
    },
    {
      key: "a_detruire",
      label: "A detruire",
      color: "#dc2626",
      values: monthKeys.map((key) => aDetruireByMonth.get(key) ?? 0),
    },
    {
      key: "auto",
      label: "Auto",
      color: "#0284c7",
      values: monthKeys.map((key) => autoByMonth.get(key) ?? 0),
    },
    {
      key: "manuel",
      label: "Manuel",
      color: "#ca8a04",
      values: monthKeys.map((key) => manuelByMonth.get(key) ?? 0),
    },
  ];

  // % sous derogation et % non conforme detruit par mois (sur le total de
  // preparations de ce mois) - memes couleurs que les series equivalentes
  // du graphe en nombre, pour que la couleur reste attachee a la meme
  // categorie d'un graphe a l'autre.
  const pctChartSeries = [
    {
      key: "pct_sous_derogation",
      label: "% Sous derogation",
      color: "#c026d3",
      values: monthKeys.map((key) => {
        const total = totalByMonth.get(key) ?? 0;
        return total > 0 ? Math.round(((sousDerogationByMonth.get(key) ?? 0) / total) * 1000) / 10 : 0;
      }),
    },
    {
      key: "pct_a_detruire",
      label: "% Non conforme detruit",
      color: "#dc2626",
      values: monthKeys.map((key) => {
        const total = totalByMonth.get(key) ?? 0;
        return total > 0 ? Math.round(((aDetruireByMonth.get(key) ?? 0) / total) * 1000) / 10 : 0;
      }),
    },
  ];

  const totalRows = rows.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / PAGE_SIZE));
  const from = (currentPage - 1) * PAGE_SIZE;
  const pagedRows = rows.slice(from, from + PAGE_SIZE);

  return {
    typeOptions,
    typeArticleOptions,
    gammeOptions,
    codeOptions,
    produitOptions,
    moisOptions,
    rows,
    total,
    aDetruire,
    sousDerogation,
    aRecuperer,
    nonConforme,
    conforme,
    typeBreakdown,
    typeStats,
    totalKgCommande,
    totalCartonCommande,
    formaterQuantite,
    typeSlices,
    monthLabels,
    lineChartSeries,
    pctChartSeries,
    totalRows,
    totalPages,
    from,
    pagedRows,
  };
}
