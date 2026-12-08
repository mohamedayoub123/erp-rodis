// Rapport manque articles : les lectures et la forme des lignes.

import { supabaseServer } from "@/lib/supabase-server";
import type { CommandeEnCours, ImportEnCours } from "@/lib/besoin-conditionnement-proforma";
import type { DetailExport, LigneExportManque } from "@/lib/classeur-manque-articles";
import { formatDate } from "@/lib/format-date";

// Gamme d'un article, ecrite de plusieurs facons dans les donnees ("bb clear", "BB Clear ", "BB CLEAR") : sans espaces en trop, en majuscules
export function cleGamme(gamme: string | null | undefined): string {
  return String(gamme ?? "").trim().replace(/\s+/g, " ").toUpperCase() || "SANS GAMME";
}

export type ArticleRow = {
  id: number;
  nom_article: string;
  nature: string | null;
  quantite_recette_base: number | null;
  vrac_article_id: number | null;
  vrac_quantite_recette: number | null;
  contenance: number | null;
  piece_par_carton: number | null;
};

export type RecetteLigneRow = { article_pf_id: number; article_mp_id: number; quantite: number };

// Colorant (COLORANT PLAS. / Col_Cosm / Col_cosm), Base (categorie exacte
// "BASE") ET toute categorie MP generique (mot "MP" isole dans la categorie)
// -> vraie matiere premiere chimique. Tout le reste (Sleeve, Carton, Spray,
// Pump, Etiquette...) -> conditionnement. Meme regle que
// app/production/programme/[numero]/stock/actions.ts (categorieSousGroupe),
// deja utilisee pour separer MP/Conditionnement lors de la creation
// automatique de Transfer Order.
export function estMatierePremiereChimique(categorie: string | null): boolean {
  const normalized = (categorie || "").trim().toUpperCase();
  const tokens = normalized.split(/[^A-Z0-9]+/).filter(Boolean);
  return (
    normalized.includes("COLORANT") ||
    normalized.includes("COL_COSM") ||
    normalized.includes("COL COSM") ||
    normalized === "BASE" ||
    tokens.includes("MP")
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchAll<T>(table: string, select: string, filter?: (q: any) => any) {
  const rows: T[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let query: any = supabaseServer.from(table).select(select);
    if (filter) query = filter(query);
    const { data, error } = await query.order("id", { ascending: true }).range(from, from + pageSize - 1);
    if (error) return { rows, error };
    const chunk = (data ?? []) as T[];
    rows.push(...chunk);
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return { rows, error: null };
}

export type ManqueRow = {
  id: number;
  nom: string;
  sousFamille: string;
  unite: string;
  besoin: number;
  stock: number;
  manque: number;
  // Ce qui arrive deja (meme lecture que Besoin Conditionnement / Stock Alert MP par commande) : ce qu'il reste a recevoir sur les bons de
  // commande (BC), avec la date du BC, et les imports en transit, avec leur date de reception prevue
  commandes: CommandeEnCours[];
  commandeTotal: number;
  imports: ImportEnCours[];
  importTotal: number;
  // gammes des articles finis qui ont besoin de cet article (commandes a couvrir) - colonne Gamme de l'Excel
  gammes: string[];
};

// Excel : un BC = son code (en bleu dans le fichier, comme le lien de l'ERP) puis " - quantite - commande du jj-mm-aaaa", un BC par ligne de la cellule
function detailBc(commandes: CommandeEnCours[]): DetailExport[] {
  return commandes.map((commande) => ({
    code: commande.code,
    reste: ` - ${commande.quantite}${commande.dateCommande ? ` - commande du ${formatDate(commande.dateCommande)}` : " - date de commande non renseignee"}`,
  }));
}

// Excel : un import = son dossier (en bleu dans le fichier) puis " - quantite - statut - import du ... - reception prevue le jj-mm-aaaa", un import par
// ligne de la cellule
function detailImport(imports: ImportEnCours[]): DetailExport[] {
  return imports.map((transit) => ({
    code: transit.nDoss4d || transit.nDossErp || "Sans dossier",
    reste: ` - ${transit.quantite}${transit.statutDossier ? ` - ${transit.statutDossier}` : ""}${
      transit.dateImport ? ` - import du ${formatDate(transit.dateImport)}` : ""
    }${transit.datePrevueReception ? ` - reception prevue le ${formatDate(transit.datePrevueReception)}` : " - date de reception prevue non renseignee"}`,
  }));
}

// Article fini dont le besoin en conditionnement ne peut pas etre calcule : pas de formule (Recette Conditionnement) ou formule sans
// "quantite de recette de base" (le Tableau de commande ignore alors ses recettes)
export type SansFormuleRow = {
  id: number;
  nom: string;
  gamme: string;
  commande: number;
  aProduire: number;
  motif: string;
};

// Lignes d'un tableau pour l'Excel (voir lib/classeur-manque-articles.ts) : les quantites sont de vrais nombres (0 = rien en cours), les BC / imports
// sont des listes (code + reste de la ligne, avec les dates), un BC / import par ligne de la cellule
export function lignesPourExcel(rows: ManqueRow[]): LigneExportManque[] {
  return rows.map((row) => ({
    nom: row.nom,
    sousFamille: row.sousFamille,
    besoin: row.besoin,
    stock: row.stock,
    manque: row.manque,
    gamme: row.gammes.join(", ") || "-",
    commandeTotal: row.commandeTotal,
    commandeDetail: detailBc(row.commandes),
    importTotal: row.importTotal,
    importDetail: detailImport(row.imports),
  }));
}
