// Les quantites des lignes de programme, code par code (numero de lot). Utilise par les rapports de production (Ecarts,
// Balance matiere, Carton, Carton mensuel, Carton par gamme, Dechets), par Suivi par etape et par les indicateurs PR4.
import { computeProduitParCode, splitLigneIntoDisplayRows } from "@/app/production/suivi/calcul";
import { type CodeTermineRow, type ProgrammeLigneRow } from "@/app/production/suivi/data";

export type Statut = "Termine" | "Termine Manuel" | "En cours" | "Pas commence";

// "naturel" (quantite reellement atteinte) passe avant "manuel" (bouton "Fin programme") : "Termine Manuel" apparait
// seulement quand c'est le bouton qui ferme l'etape, pas la quantite.
export function statutEtape(manuel: boolean, naturel: boolean, started: boolean): Statut {
  if (naturel) return "Termine";
  if (manuel) return "Termine Manuel";
  return started ? "En cours" : "Pas commence";
}

// Les codes (lots) d'une ligne, dans le meme ordre et avec le meme texte que splitLigneIntoDisplayRows.
export function ligneOwnCodes(ligne: ProgrammeLigneRow): string[] {
  return splitLigneIntoDisplayRows(ligne, "qt_vrac", 0).map((split) => split.displayCode);
}

// Une cle "ligne::code::etape" par code termine a la main ("Fin programme" du Dashboard).
export function clesCodesTermines(rows: CodeTermineRow[]): Set<string> {
  return new Set(rows.map((row) => `${row.programme_ligne_id}::${row.code}::${row.stage}`));
}

// Carton demande et carton reellement fabrique de chaque code d'une ligne. Le fabrique est la somme des saisies qui portent
// le code (computeProduitParCode), jamais plafonne a la demande.
export function cartonParCode(ligne: ProgrammeLigneRow, entreesCarton: { code: string; quantite: number }[]) {
  const codes = ligneOwnCodes(ligne);
  const demandeParCode = new Map(
    splitLigneIntoDisplayRows(ligne, "qt_carton", 0).map((split) => [
      split.displayCode,
      split.displayQuantite ?? ligne.qt_carton ?? 0,
    ])
  );
  const fabriqueParCode = computeProduitParCode(entreesCarton, codes, (code) => demandeParCode.get(code) ?? 0);
  return { codes, demandeParCode, fabriqueParCode };
}

export function sumEntries(entries: { quantite: number }[]) {
  return entries.reduce((sum, entry) => sum + Number(entry.quantite), 0);
}

// Deux lignes (2 produits differents) peuvent partager UN MEME code quand le Dispatcher a regroupe leurs vracs dans un
// seul lot (petites quantites). Les lignes qui partagent au moins un code forment une famille (union-find).
export function famillesDeLignes(rows: ProgrammeLigneRow[]): number[][] {
  const parent = new Map<number, number>();
  const find = (x: number): number => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root)!;
    let cur = x;
    while (parent.get(cur) !== root) {
      const next = parent.get(cur)!;
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  for (const ligne of rows) parent.set(ligne.id, ligne.id);

  const ligneIdsByCode = new Map<string, number[]>();
  for (const ligne of rows) {
    for (const code of ligneOwnCodes(ligne)) {
      const list = ligneIdsByCode.get(code) ?? [];
      list.push(ligne.id);
      ligneIdsByCode.set(code, list);
    }
  }
  for (const ids of ligneIdsByCode.values()) {
    for (let i = 1; i < ids.length; i++) union(ids[0], ids[i]);
  }

  const familyByRoot = new Map<number, number[]>();
  for (const ligne of rows) {
    const root = find(ligne.id);
    const list = familyByRoot.get(root) ?? [];
    list.push(ligne.id);
    familyByRoot.set(root, list);
  }
  return [...familyByRoot.values()];
}

// Repartit un total (pool reel fabrique) entre plusieurs "besoins" dans l'ordre donne : chacun recoit d'abord de quoi
// couvrir son propre besoin, le dernier de la liste recupere tout le reste (le surplus reste visible).
function cascadeFamily(tuples: { key: string; demande: number }[], totalPool: number): Map<string, number> {
  const result = new Map<string, number>();
  let remaining = totalPool;
  tuples.forEach((tuple, index) => {
    const isLast = index === tuples.length - 1;
    const amount = isLast ? Math.max(0, remaining) : Math.min(Math.max(0, remaining), Math.max(0, tuple.demande));
    result.set(tuple.key, amount);
    remaining -= amount;
  });
  return result;
}

// Cascade UNIQUEMENT la part du pool pas deja attribuee directement par computeProduitParCode (saisies qui portent deja
// la bonne ligne et le bon code) - le reste (saisies historiques en code partage "") se repartit par demande. Sans ce
// garde-fou, une ligne de la famille SANS AUCUNE saisie a elle absorbait la production d'une autre ligne qui partage son
// code.
export function residualCascade(
  tuples: { key: string; demande: number; dejaAttribue: number }[],
  totalPool: number
): Map<string, number> {
  const dejaAttribueTotal = tuples.reduce((sum, t) => sum + t.dejaAttribue, 0);
  const residualPool = Math.max(0, totalPool - dejaAttribueTotal);
  const residualByTuple = cascadeFamily(
    tuples.map((t) => ({ key: t.key, demande: Math.max(0, t.demande - t.dejaAttribue) })),
    residualPool
  );
  const result = new Map<string, number>();
  for (const t of tuples) {
    result.set(t.key, t.dejaAttribue + (residualByTuple.get(t.key) ?? 0));
  }
  return result;
}
