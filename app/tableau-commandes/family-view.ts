// La vue d'une famille telle qu'elle est affichee et exportee (filtres appliques au tableau charge par family-data).

import {
  type CommandColumn,
  type SubGammeInfo,
  getStatusLabel,
  loadSharedFamilyData,
  EMPTY_TABLE_FAMILIES,
  loadFamilyTableData,
} from "./family-data";
import type { ComposantArticle } from "@/lib/composants-types";
import { normalizeArticle } from "./stock-articles";
import type { ExportCommandColumn, ExportDataRow } from "./tableau-export-button";
import { FAMILY_ORDER, fetchDynamicFamilies } from "./family-lib";

// ---------------------------------------------------------------------------
// Lignes du tableau + lignes d'export Excel (memes donnees, memes formules que
// l'ecran) - partage entre le rendu d'une famille et l'export de toutes.
// ---------------------------------------------------------------------------

export function buildFamilyView(
  articleRows: string[],
  commandColumns: CommandColumn[],
  quantitiesByArticle: Map<string, Map<string, number>>,
  stockByArticle: Map<string, number>,
  qtEnCoursConditionnementByArticleKey: Map<string, number>,
  subGammeByArticleKey: Map<string, SubGammeInfo> | undefined,
  hideStand: boolean,
  onlyNegatif: boolean,
  // Colonnes (proformas) retirees a la demande - meme principe que la vue "Article manquant" : elles ne comptent plus dans le
  // TOTAL, le RESTE, le filtre "manques seulement" ni l'export Excel. Reglage d'affichage seulement (rien n'est modifie en base).
  colonnesRetirees: string[] = [],
  // Articles de conditionnement de chaque article (capsule, flacon...) : ajoutes aux lignes d'export Excel quand ils sont connus
  composants?: Map<string, ComposantArticle[]>
) {
  const columnsAfterStand = commandColumns.filter(
    (column) => !hideStand || String(column.statut || "").toUpperCase() !== "STAND"
  );
  const retireesSet = new Set(colonnesRetirees);
  const visibleCommandColumns = columnsAfterStand.filter((column) => !retireesSet.has(column.key));

  // RESTE une fois la quantite deja en cours de Conditionnement ajoutee -
  // demande explicite : le manque "brut" (stock - commande) peut deja etre
  // couvert par ce qui est en train d'etre conditionne, donc le vrai manque
  // restant est reste + qtEnCours. Negatif = toujours manquant malgre ce qui
  // arrive, positif = couvert.
  function resteApresConditionnementFor(article: string) {
    const articleKey = normalizeArticle(article);
    const articleQuantities = quantitiesByArticle.get(articleKey);
    const total = visibleCommandColumns.reduce(
      (sum, column) => sum + Number(articleQuantities?.get(column.key) ?? 0),
      0
    );
    const stock = Number(stockByArticle.get(articleKey) ?? 0);
    const reste = stock - total;
    const qtEnCours = Number(qtEnCoursConditionnementByArticleKey.get(articleKey) ?? 0);
    return reste + qtEnCours;
  }

  // Bouton "Voir seulement les manques" filtre AVANT de calculer les
  // bandeaux de sous-gamme, pour que "different du precedent" se base sur la
  // sequence reellement affichee (sinon un bandeau pouvait se repeter ou
  // manquer une fois des articles retires par le filtre).
  const filteredArticleRows = onlyNegatif
    ? articleRows.filter((article) => resteApresConditionnementFor(article) < 0)
    : articleRows;

  const rowsWithSubGamme = filteredArticleRows.map((article, index) => {
    const articleKey = normalizeArticle(article);
    const subGamme = subGammeByArticleKey?.get(articleKey) ?? null;
    const previousArticleKey = index > 0 ? normalizeArticle(filteredArticleRows[index - 1]) : null;
    const previousSubGamme =
      previousArticleKey !== null ? subGammeByArticleKey?.get(previousArticleKey) ?? null : null;
    const showSubGammeBanner = subGamme !== null && subGamme.label !== previousSubGamme?.label;

    return { article, subGamme, showSubGammeBanner };
  });

  // Meme donnees, meme formules que le rendu ecran juste en dessous - juste
  // aplaties en objets simples pour l'export Excel (bouton place dans
  // l'en-tete de la page).
  const exportCommandColumns: ExportCommandColumn[] = visibleCommandColumns.map((column) => ({
    key: column.key,
    client: column.client,
    nombreCamion: column.nombre_camion,
    numeroProforma: column.numero_proforma,
    dateEcriture: column.date_ecriture,
    statut: getStatusLabel(column.statut),
    statutCode: String(column.statut || ""),
    note: column.note,
    remarque: column.remarque,
    modeChargement: column.mode_chargement,
  }));

  const exportRows: ExportDataRow[] = rowsWithSubGamme.flatMap(({ article, subGamme, showSubGammeBanner }) => {
    const articleKey = normalizeArticle(article);
    const articleQuantities = quantitiesByArticle.get(articleKey);
    const total = visibleCommandColumns.reduce(
      (sum, column) => sum + Number(articleQuantities?.get(column.key) ?? 0),
      0
    );
    const stock = Number(stockByArticle.get(articleKey) ?? 0);
    const reste = stock - total;
    const qtEnCours = Number(qtEnCoursConditionnementByArticleKey.get(articleKey) ?? 0);

    const quantitiesByColumn: Record<string, number> = {};
    for (const column of visibleCommandColumns) {
      quantitiesByColumn[column.key] = Number(articleQuantities?.get(column.key) ?? 0);
    }

    const rows: ExportDataRow[] = [];
    if (showSubGammeBanner && subGamme) {
      rows.push({ kind: "banner", label: subGamme.label, bannerClass: subGamme.bannerClass });
    }
    rows.push({
      kind: "article",
      article,
      quantitiesByColumn,
      total,
      stock,
      reste,
      qtEnCours,
      resteApresConditionnement: reste + qtEnCours,
      composants: composants?.get(articleKey),
    });
    return rows;
  });

  return { columnsAfterStand, visibleCommandColumns, rowsWithSubGamme, exportCommandColumns, exportRows };
}

// Une feuille Excel par famille, dans l'ordre des boutons du Tableau de
// commande. Les familles sans aucun article sont ignorees.
export type FamilySheet = {
  title: string;
  commandColumns: ExportCommandColumn[];
  rows: ExportDataRow[];
};

export async function buildAllFamiliesSheets(): Promise<FamilySheet[]> {
  const families = [...FAMILY_ORDER, ...(await fetchDynamicFamilies())];
  const shared = await loadSharedFamilyData({ withLots: true });

  if (shared.error) {
    throw new Error("Lecture impossible : " + shared.error);
  }

  const sheets: FamilySheet[] = [];

  for (const family of families) {
    if (EMPTY_TABLE_FAMILIES.has(family)) continue;

    const data = await loadFamilyTableData(family, shared);
    if (data.articleRows.length === 0) continue;

    const { exportCommandColumns, exportRows } = buildFamilyView(
      data.articleRows,
      data.commandColumns,
      data.quantitiesByArticle,
      data.stockByArticle,
      data.qtEnCoursByArticleKey,
      data.subGammeByArticleKey,
      false,
      false
    );

    // Quantites a 0 retirees : l'export ecrit une cellule vide pour 0 comme
    // pour une quantite absente, et cela allege beaucoup le transfert
    // (34 colonnes de commandes x plusieurs centaines d'articles).
    const rowsLegeres = exportRows.map((row) => {
      if (row.kind !== "article") return row;
      const quantitiesByColumn: Record<string, number> = {};
      for (const [key, value] of Object.entries(row.quantitiesByColumn)) {
        if (value) quantitiesByColumn[key] = value;
      }
      return { ...row, quantitiesByColumn };
    });

    sheets.push({ title: family, commandColumns: exportCommandColumns, rows: rowsLegeres });
  }

  return sheets;
}
