// Suivi de production : calculs et mise en forme sans lecture de base (utilisables aussi dans le navigateur).

import type { CartonEntryRow, VracEntryRow, EmballageEntryRow } from "./data";

// Une ligne "Programme par ligne" decoupee en plusieurs lots stocke ses
// codes joints dans numero_lot ("MB5, MB6, MB7") avec le total combine, et
// leur repartition qt_vrac/qt_carton figee au moment du Save dans
// numero_lot_detail (voir performProgrammeLigneSave) - cette fonction
// retourne la ligne telle quelle si elle n'a qu'un seul lot, sinon la
// divise en une ligne d'affichage par lot (son propre code + sa propre
// quantite prevue). numero_lot_detail est fige au Save et ne depend donc
// PAS de l'etat courant de programme_dispatcher_lignes (qui n'est qu'un
// instantane de la production EN COURS, vide et reecrit des qu'un Save
// ulterieur touche la meme zone/chaine, meme pour une tout autre ligne) -
// l'eclatement reste donc fiable indefiniment, meme longtemps apres que le
// Dispatcher soit passe a autre chose.
// Le "deja produit" n'est suivi qu'au niveau de la ligne combinee (pas par
// lot) - produitTotal est donc reparti en cascade sur les lots dans leur
// ordre d'apparition (le lot 1 se remplit avant le lot 2, etc., comme sur
// la vraie chaine de production), pour que "Restant" par ligne d'affichage
// reste coherent avec la quantite prevue affichee sur cette meme ligne au
// lieu de reprendre le restant combine des 3 lots.
export function splitLigneIntoDisplayRows<
  T extends {
    id: number;
    numero_lot: string | null;
    numero_lot_detail: { code: string; qt_vrac: number | null; qt_carton: number | null }[] | null;
  },
>(
  ligne: T,
  quantityField: "qt_vrac" | "qt_carton",
  produitTotal: number
): (T & { displayCode: string; displayQuantite: number | null; displayRestant: number | null })[] {
  const codes = (ligne.numero_lot || "")
    .split(",")
    .map((code) => code.trim())
    .filter(Boolean);

  const detail = ligne.numero_lot_detail ?? [];

  // Sans detail fige (ligne enregistree avant l'ajout de numero_lot_detail,
  // ou lot unique) on revient a l'affichage combine plutot que d'afficher
  // une repartition fausse ou incomplete.
  if (codes.length <= 1 || detail.length !== codes.length) {
    return [{ ...ligne, displayCode: ligne.numero_lot || "-", displayQuantite: null, displayRestant: null }];
  }

  let remainingProduit = produitTotal;

  return detail.map((entry) => {
    const batchQuantite = Number(entry[quantityField] ?? 0);
    const consumed = Math.min(batchQuantite, Math.max(0, remainingProduit));
    remainingProduit -= consumed;

    return {
      ...ligne,
      displayCode: entry.code || "-",
      // Un code sans quantite propre vaut 0 : null voudrait dire "reprendre le total de la ligne" (affichage combine, voir plus haut),
      // ce qui ferait compter la ligne entiere une 2eme fois pour ce code.
      displayQuantite: entry[quantityField] ?? 0,
      displayRestant: batchQuantite - consumed,
    };
  });
}

export function groupCartonEntriesByLigne(
  entries: (CartonEntryRow | VracEntryRow | EmballageEntryRow)[]
): Map<number, (CartonEntryRow | VracEntryRow | EmballageEntryRow)[]> {
  const map = new Map<number, (CartonEntryRow | VracEntryRow | EmballageEntryRow)[]>();
  for (const entry of entries) {
    const list = map.get(entry.programme_ligne_id) ?? [];
    list.push(entry);
    map.set(entry.programme_ligne_id, list);
  }
  return map;
}

// Repartit le produit (carton ou emballage) d'une ligne ENTRE SES CODES -
// depuis que Conditionnement/Emballage scopent chaque saisie par code (voir
// upsertRapport), une entree recente porte deja le bon code et peut etre
// sommee directement par code. Une ligne jamais retouchee depuis cet ajout
// (toutes ses entrees encore en code "" partage) retombe sur l'ancienne
// repartition en cascade (le 1er code se remplit avant le 2eme, etc.) pour
// ne pas perdre l'affichage historique. Un melange (certains codes deja
// scopes, d'autres pas) ne devrait plus arriver pour une ligne donnee une
// fois qu'un premier Save par code a eu lieu, chaque code repassant alors
// par la case per-code definitivement.
export function computeProduitParCode(
  entries: { code: string; quantite: number }[],
  codes: string[],
  prevuParCode: (code: string) => number
): Map<string, number> {
  const result = new Map<string, number>();
  const hasCodeSpecificEntries = entries.some((entry) => entry.code);

  if (hasCodeSpecificEntries) {
    for (const code of codes) {
      const sum = entries
        .filter((entry) => entry.code === code)
        .reduce((total, entry) => total + Number(entry.quantite), 0);
      result.set(code, sum);
    }
    return result;
  }

  const total = entries.reduce((total, entry) => total + Number(entry.quantite), 0);
  let remaining = total;
  for (const code of codes) {
    const consumed = Math.min(prevuParCode(code), Math.max(0, remaining));
    result.set(code, consumed);
    remaining -= consumed;
  }
  return result;
}

// "numero_lot" peut contenir plusieurs codes ("AA2366VI/E, AA2367VI/E") si
// la ligne a ete decoupee en plusieurs lots - on retourne le/les PD trouves.
export function pdLabelsForNumeroLot(
  numeroLot: string | null,
  pdLabelByCode: Map<string, string>
): string {
  if (!numeroLot) return "-";
  const codes = numeroLot.split(",").map((code) => code.trim()).filter(Boolean);
  const labels = [...new Set(codes.map((code) => pdLabelByCode.get(code)).filter(Boolean))] as string[];
  return labels.length > 0 ? labels.join(", ") : "-";
}

export function formatDate(value: string | null) {
  if (!value) return "-";
  const date = new Date(value);
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = date.getFullYear();
  return `${day}-${month}-${year}`;
}

export function formatQty(value: number) {
  return Math.round(value * 100) / 100;
}
