import { monthsBetween } from "@/lib/dates";
import { matchesArticleSearch } from "@/lib/article-search";

// Calculs du stock dormant des produits finis, partages par /stock-dormant et /stock-dormant-sans-commande.
// Aucun acces a la base ici : la lecture est dans app/stock-dormant/data.ts.

export type DormantRow = {
  lot_stock_id: number;
  nom_article: string;
  type_article: string | null;
  gamme: string | null;
  marque: string | null;
  numero_lot: string;
  stock_restant: number;
  date_fabrication: string;
  age_jours: number;
  priorite: number;
  couleur: string | null;
};

export type RawLotRow = {
  id: number;
  article_id: number | null;
  numero_lot: string | null;
  code_normalise: string | null;
  date_fabrication: string | null;
  qte_entree: number | null;
  qte_sortie: number | null;
  articles: {
    nom_article: string;
    type_article: string | null;
    marque: string | null;
    gamme: string | null;
  } | null;
};

export type DemandeRow = { article_id: number | null; quantite_demandee: number | null };

export type LotGroup = {
  lot_stock_id: number;
  article_id: number;
  numero_lot: string;
  date_fabrication: string | null;
  stock_restant: number;
  nom_article: string;
  type_article: string | null;
  marque: string | null;
  gamme: string | null;
};

// Seuils d'age (en mois) avant de devenir dormant, par type d'article :
// clarifiant 2/4/6, hydratant 4/6/9, tout le reste (pommade, huile, serum,
// gel douche, savon, menthole, parfume, talc, ...) 6/9/12.
function getDormantThresholds(typeArticle: string | null): [number, number, number] {
  const type = (typeArticle || "").trim().toLowerCase();
  if (type === "clarifiant") return [2, 4, 6];
  if (type === "hydratant") return [4, 6, 9];
  return [6, 9, 12];
}

function getDormantColor(ageMois: number, typeArticle: string | null) {
  const [jaune, orange, rouge] = getDormantThresholds(typeArticle);
  if (ageMois >= rouge) return "ROUGE";
  if (ageMois >= orange) return "ORANGE";
  if (ageMois >= jaune) return "JAUNE";
  return null;
}

function priorityRank(couleur: string | null) {
  if (couleur === "ROUGE") return 3;
  if (couleur === "ORANGE") return 2;
  if (couleur === "JAUNE") return 1;
  return 0;
}

// Une ligne par article + code de lot, avec le solde (entrees - sorties).
export function regrouperLots(rawRows: RawLotRow[]): LotGroup[] {
  const groups = new Map<string, LotGroup>();

  for (const row of rawRows) {
    if (!row.article_id) continue;

    const lotKey = `${row.article_id}::${String(row.code_normalise || row.numero_lot || "").trim().toUpperCase()}`;
    const current = groups.get(lotKey) ?? {
      lot_stock_id: row.id,
      article_id: row.article_id,
      numero_lot: String(row.numero_lot || row.code_normalise || "").trim(),
      date_fabrication: row.date_fabrication,
      stock_restant: 0,
      nom_article: row.articles?.nom_article || "-",
      type_article: row.articles?.type_article || null,
      marque: row.articles?.marque || null,
      gamme: row.articles?.gamme || null,
    };

    current.stock_restant += Number(row.qte_entree ?? 0) - Number(row.qte_sortie ?? 0);

    // La plus ancienne date_fabrication represente le lot (meme convention
    // que partout ailleurs) - un meme code peut avoir des lignes a des
    // dates differentes (re-entree, correction...), prendre juste la
    // premiere rencontree (ordre de requete non garanti) sous-estimait
    // fortement l'age de certains lots et les faisait disparaitre du
    // dormant a tort.
    if (
      row.date_fabrication &&
      (!current.date_fabrication ||
        new Date(row.date_fabrication).getTime() < new Date(current.date_fabrication).getTime())
    ) {
      current.date_fabrication = row.date_fabrication;
    }

    groups.set(lotKey, current);
  }

  return [...groups.values()];
}

// Retire de chaque article la quantite demandee par les commandes pas encore
// livrees : la demande "consomme" virtuellement les lots les plus anciens en
// premier (comme le ferait un vrai FIFO), pour que le stock reellement libre
// soit ce qui reste apres avoir servi toutes ces commandes. Modifie
// stock_restant des lots recus.
export function deduireDemande(lots: LotGroup[], demandRows: DemandeRow[]) {
  const demandByArticle = new Map<number, number>();

  for (const row of demandRows) {
    if (!row.article_id) continue;

    demandByArticle.set(
      row.article_id,
      (demandByArticle.get(row.article_id) ?? 0) + Number(row.quantite_demandee ?? 0)
    );
  }

  const lotsByArticle = new Map<number, LotGroup[]>();

  for (const group of lots) {
    const list = lotsByArticle.get(group.article_id) ?? [];
    list.push(group);
    lotsByArticle.set(group.article_id, list);
  }

  for (const [articleId, demand] of demandByArticle) {
    let remainingDemand = demand;
    if (remainingDemand <= 0) continue;

    const articleLots = (lotsByArticle.get(articleId) ?? [])
      .filter((lot) => lot.stock_restant > 0 && lot.date_fabrication)
      .sort(
        (a, b) => new Date(a.date_fabrication as string).getTime() - new Date(b.date_fabrication as string).getTime()
      );

    for (const lot of articleLots) {
      if (remainingDemand <= 0) break;

      const consumed = Math.min(lot.stock_restant, remainingDemand);
      lot.stock_restant -= consumed;
      remainingDemand -= consumed;
    }
  }
}

// Les lots assez vieux pour etre dormants, les plus urgents d'abord.
export function lignesDormantes(lots: LotGroup[], today: Date): DormantRow[] {
  const rows: DormantRow[] = [];

  for (const group of lots) {
    // Comme /stock : si le solde n'est pas (ou plus) positif, le lot ne
    // compte pas du tout (pas de "0" affiche).
    if (group.stock_restant <= 0 || !group.date_fabrication) continue;

    const fabDate = new Date(group.date_fabrication);
    const ageMois = monthsBetween(fabDate, today);
    const couleur = getDormantColor(ageMois, group.type_article);

    if (!couleur) continue;

    const ageJours = Math.max(0, Math.round((today.getTime() - fabDate.getTime()) / 86400000));

    rows.push({
      lot_stock_id: group.lot_stock_id,
      nom_article: group.nom_article,
      type_article: group.type_article,
      gamme: group.gamme,
      marque: group.marque,
      numero_lot: group.numero_lot,
      stock_restant: group.stock_restant,
      date_fabrication: group.date_fabrication,
      age_jours: ageJours,
      priorite: priorityRank(couleur),
      couleur,
    });
  }

  rows.sort((a, b) => {
    if (b.priorite !== a.priorite) return b.priorite - a.priorite;
    return b.age_jours - a.age_jours;
  });

  return rows;
}

export type FiltresDormant = { article: string; gamme: string; types: string[]; couleur: string };

export function filtrerLignes(rows: DormantRow[], { article, gamme, types, couleur }: FiltresDormant): DormantRow[] {
  let filteredRows = rows;

  if (article) {
    filteredRows = filteredRows.filter((ligne) => matchesArticleSearch(ligne.nom_article, article));
  }

  if (gamme) {
    const needle = gamme.toLowerCase();
    filteredRows = filteredRows.filter((ligne) => (ligne.gamme || "").toLowerCase().includes(needle));
  }

  if (types.length > 0) {
    const selectedLower = types.map((value) => value.toLowerCase());
    filteredRows = filteredRows.filter((ligne) =>
      selectedLower.includes((ligne.type_article || "").toLowerCase())
    );
  }

  if (couleur) {
    const needle = couleur.toUpperCase();
    filteredRows = filteredRows.filter((ligne) => (ligne.couleur || "").includes(needle));
  }

  return filteredRows;
}

// Les choix proposes par les filtres (article, gamme, couleur, type), tires des lignes dormantes.
export function optionsFiltres(rows: DormantRow[]) {
  const allTypeOptions = [...new Set(rows.map((ligne) => ligne.type_article).filter(Boolean))].sort(
    (a, b) => String(a).localeCompare(String(b))
  ) as string[];
  const articleOptions = [...new Set(rows.map((ligne) => ligne.nom_article).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "fr"))
    .map((label, id) => ({ id, label }));
  const gammeOptions = (
    [...new Set(rows.map((ligne) => ligne.gamme).filter(Boolean))].sort((a, b) =>
      String(a).localeCompare(String(b), "fr")
    ) as string[]
  ).map((label, id) => ({ id, label }));
  const couleurOptions = (
    [...new Set(rows.map((ligne) => ligne.couleur).filter(Boolean))].sort((a, b) =>
      String(a).localeCompare(String(b), "fr")
    ) as string[]
  ).map((label, id) => ({ id, label }));

  return { allTypeOptions, articleOptions, gammeOptions, couleurOptions };
}
