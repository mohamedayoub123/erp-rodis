import { CONDITIONNEMENTS, type CodeConditionnement } from "@/lib/contenance-mp-pur";
import { codeLot } from "@/lib/volume-lot-mp";

// Contenance d'un LOT de matiere premiere (page "Volume par lot MP"), comme dans la reception d'un Import : un nombre (en kg, ou en pieces pour un
// article compte a la piece) et un type (Sac, Fut, Barrique, Carton, Bidon, Colis). Elle est enregistree sur les lignes d'ENTREE du lot
// (lots_stock_matiere_premiere.contenance / conditionnement) et, si le lot vient d'un Import, sur la reception Import liee (lot_stock_id).
// Fichier PUR (aucun import serveur) : sert a l'action qui lit et ecrit, et aux tests.

export type LigneEntreeContenance = {
  id: number;
  numero_lot: string | null;
  qte_entree: number | null;
  contenance?: number | null;
  conditionnement?: string | null;
};

export type ContenanceLot = {
  contenance: number | null;
  conditionnement: string | null;
  // Les entrees du lot ne sont pas toutes d'accord (nombres ou types differents) : l'enregistrement les met d'accord
  plusieurs: boolean;
};

function estEntree(ligne: LigneEntreeContenance) {
  return Number(ligne.qte_entree ?? 0) > 0;
}

// Contenance de chaque lot (cle = codeLot) : celle de la DERNIERE entree (id le plus grand) qui en a une, nombre et type cherches chacun de leur
// cote (un ancien enregistrement peut avoir le nombre sans le type). Un lot sans aucune valeur n'apparait pas dans le resultat.
export function contenancesParLot(lignes: LigneEntreeContenance[]): Map<string, ContenanceLot> {
  const parCode = new Map<string, LigneEntreeContenance[]>();
  for (const ligne of lignes) {
    const code = codeLot(ligne.numero_lot);
    if (!code || !estEntree(ligne)) continue;
    (parCode.get(code) ?? parCode.set(code, []).get(code)!).push(ligne);
  }

  const resultat = new Map<string, ContenanceLot>();
  for (const [code, entrees] of parCode) {
    const triees = [...entrees].sort((a, b) => a.id - b.id);
    const nombres = triees.map((ligne) => ligne.contenance).filter((valeur): valeur is number => typeof valeur === "number" && Number.isFinite(valeur));
    const types = triees.map((ligne) => String(ligne.conditionnement ?? "").trim()).filter((valeur) => valeur !== "");
    if (nombres.length === 0 && types.length === 0) continue;
    resultat.set(code, {
      contenance: nombres.length > 0 ? Number(nombres[nombres.length - 1]) : null,
      conditionnement: types.length > 0 ? types[types.length - 1] : null,
      plusieurs: new Set(nombres.map(Number)).size > 1 || new Set(types).size > 1,
    });
  }
  return resultat;
}

// Numeros (id) des lignes d'ENTREE d'un lot : ce sont elles qui portent la contenance (les sorties n'en ont pas)
export function idsEntreesDuLot(lignes: LigneEntreeContenance[], numeroLot: string): number[] {
  const code = codeLot(numeroLot);
  if (!code) return [];
  return lignes.filter((ligne) => codeLot(ligne.numero_lot) === code && estEntree(ligne)).map((ligne) => ligne.id);
}

export const CONTENANCE_MAX = 1_000_000_000;

export type ContenanceValidee = { ok: true; contenance: number; conditionnement: CodeConditionnement | null } | { ok: false; message: string };

// Meme exigence que la reception d'un Import : le nombre est obligatoire (superieur a 0) et, si la colonne du type existe, le type aussi.
export function validerContenanceLot(contenance: unknown, conditionnement: unknown, avecType: boolean): ContenanceValidee {
  const nombre = typeof contenance === "number" ? contenance : Number.NaN;
  if (!Number.isFinite(nombre) || nombre <= 0) {
    return { ok: false, message: "La contenance du lot doit etre un nombre superieur a 0 (ex : 25 kg pour un sac de 25 kg, ou 1000 pieces pour un carton de 1000 pieces)." };
  }
  if (nombre > CONTENANCE_MAX) return { ok: false, message: "La contenance est trop grande." };
  if (!avecType) return { ok: true, contenance: nombre, conditionnement: null };

  const code = String(conditionnement ?? "").trim().toUpperCase();
  const type = CONDITIONNEMENTS.find((candidat) => candidat.code === code);
  if (!type) return { ok: false, message: "Choisis le type de contenance du lot : Sac, Fut, Barrique, Carton, Bidon ou Colis." };
  return { ok: true, contenance: nombre, conditionnement: type.code };
}
