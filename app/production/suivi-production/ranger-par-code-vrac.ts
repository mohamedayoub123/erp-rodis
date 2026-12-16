// Suivi Production : le Conditionnement et l'Emballage se lisent sous le code VRAC donne au Conditionnement (Dashboard), pas sous le code du
// programme. Exemple : un vrac fabrique pour un 300 ml puis donne a un 200 ml apparait sur sa ligne de code avec le Conditionnement du 200 ml,
// et le 300 ml apparait sous le code qu'on lui a donne. Fonction pure : seul l'affichage change, les saisies restent a leur place.
import type { DisplayRow, SourceCond, StageEntry } from "./types-liste";

export type VracsDeLaSaisie = {
  // codes vrac choisis pour ce (ligne, code), dans l'ordre du choix
  codes: string[];
  // seulement quand il y a 2 codes ou plus (lib/emballage-par-code-vrac.ts)
  parCarton?: Map<number, { codeVrac: string }>;
  parSaisie?: Map<number, { codeVrac: string; quantite: number }[]>;
};

type Deplacement = { origine: DisplayRow; codeVrac: string; cartons: StageEntry[]; emballages: StageEntry[]; carton: number | null; marqueurs: string[] };

// production_code_termine.stage de chaque etape : supprimer une etape ne doit pas rendre les reserves MP de l'autre
const MARQUEURS_FABRICATION = ["pesage", "vrac"];
const MARQUEURS_CONDITIONNEMENT = ["salle_conditionnement", "carton", "emballage"];

const entreesDe = (row: DisplayRow, etape: "conditionnement" | "emballage") =>
  [row, ...(etape === "conditionnement" ? row.conditionnementExtras : row.emballageExtras)]
    .map((r) => r[etape])
    .filter((entree): entree is StageEntry => entree !== null);

// Les fournees au-dela de la 1ere, repliees sous la ligne (meme forme que buildDisplayRows)
function fournees(base: DisplayRow, etape: "conditionnement" | "emballage", entrees: StageEntry[]): DisplayRow[] {
  return entrees.slice(1).map((entree, i) => ({
    key: `${base.key}-${etape}${i + 1}`,
    ligne: base.cond?.ligne ?? base.ligne,
    rapport: base.cond ? base.cond.rapport : base.rapport,
    fabrication: null,
    conditionnement: etape === "conditionnement" ? entree : null,
    emballage: etape === "emballage" ? entree : null,
    isGeneral: false,
    generalRapportId: null,
    displayCode: base.displayCode,
    displayVrac: null,
    displayCarton: null,
    conditionnementExtras: [],
    emballageExtras: [],
    cond: base.cond,
    marqueurs: base.marqueurs,
  }));
}

function poser(row: DisplayRow, cartons: StageEntry[], emballages: StageEntry[]): DisplayRow {
  const pose: DisplayRow = { ...row, conditionnement: cartons[0] ?? null, emballage: emballages[0] ?? null };
  return { ...pose, conditionnementExtras: fournees(pose, "conditionnement", cartons), emballageExtras: fournees(pose, "emballage", emballages) };
}

export function rangerParCodeVrac(rows: DisplayRow[], vracsDe: (ligneId: number, code: string) => VracsDeLaSaisie | null): DisplayRow[] {
  const restent: DisplayRow[] = [];
  const deplacements: Deplacement[] = [];

  // 1. Retirer des lignes les saisies faites avec un AUTRE code vrac que le code de la ligne
  for (const row of rows) {
    const vracs = vracsDe(row.ligne.id, row.displayCode);
    const code = row.displayCode;
    const cartons = entreesDe(row, "conditionnement");
    const emballages = entreesDe(row, "emballage");
    if (!vracs || vracs.codes.length === 0 || (vracs.codes.length === 1 && vracs.codes[0] === code) || cartons.length + emballages.length === 0) {
      restent.push(row);
      continue;
    }

    const parCode = new Map<string, { cartons: StageEntry[]; emballages: StageEntry[] }>();
    const groupe = (codeVrac: string) => {
      const deja = parCode.get(codeVrac) ?? { cartons: [], emballages: [] };
      parCode.set(codeVrac, deja);
      return deja;
    };
    const seul = vracs.codes.length === 1 ? vracs.codes[0] : null;
    for (const entree of cartons) groupe(seul ?? vracs.parCarton?.get(entree.entryId)?.codeVrac ?? code).cartons.push(entree);
    for (const entree of emballages) {
      const morceaux = seul ? undefined : vracs.parSaisie?.get(entree.entryId);
      if (!morceaux) groupe(seul ?? code).emballages.push(entree);
      else {
        for (const morceau of morceaux) groupe(morceau.codeVrac).emballages.push({ ...entree, quantite: morceau.quantite, partagee: morceaux.length > 1 });
      }
    }

    const propre = parCode.get(code);
    parCode.delete(code);
    if (parCode.size === 0) {
      restent.push(row);
      continue;
    }
    const marqueurs = row.fabrication ? MARQUEURS_FABRICATION : [];
    const marqueursDeplaces = !propre && parCode.size === 1 ? MARQUEURS_CONDITIONNEMENT : [];
    // Le "carton demande" suit les cartons : il part avec eux quand rien ne reste sous le code de la ligne
    let carton = propre ? null : row.displayCarton;
    for (const [codeVrac, saisies] of parCode) {
      deplacements.push({ origine: row, codeVrac, ...saisies, carton, marqueurs: marqueursDeplaces });
      carton = null;
    }

    if (propre) {
      restent.push(poser({ ...row, marqueurs }, propre.cartons, propre.emballages));
    } else if (row.fabrication) {
      restent.push({ ...poser({ ...row, marqueurs }, [], []), displayCarton: null });
    } else if (row.rapport?.date_saisie_test_labo || row.rapport?.date_saisie_fabrication) {
      // Test labo ou Fabrication saisis sans quantite : la ligne reste, sans bouton Supprimer (son rapport porte aussi le Conditionnement)
      restent.push({ ...poser(row, [], []), displayCarton: null, isGeneral: true, generalRapportId: null, sansSuppression: true });
    }
  }

  // 2. Les poser sur la ligne du code vrac qui n'a pas encore de Conditionnement (de preference du meme programme), sinon sur une ligne a part
  for (const { origine, codeVrac, cartons, emballages, carton, marqueurs } of deplacements) {
    const cond: SourceCond = { ligne: origine.ligne, code: origine.displayCode, rapport: origine.rapport, marqueurs };
    const libres = restent.filter(
      (row) => row.displayCode === codeVrac && !row.cond && !row.conditionnement && !row.emballage && !row.sansSuppression,
    );
    const cible = libres.find((row) => row.ligne.groupe_id !== null && row.ligne.groupe_id === origine.ligne.groupe_id) ?? libres[0];
    if (cible) {
      restent[restent.indexOf(cible)] = poser({ ...cible, cond, displayCarton: carton }, cartons, emballages);
    } else {
      restent.push(
        poser(
          {
            key: `vrac-${origine.key}-${codeVrac}`,
            ligne: origine.ligne,
            rapport: origine.rapport,
            fabrication: null,
            conditionnement: null,
            emballage: null,
            isGeneral: false,
            generalRapportId: null,
            displayCode: codeVrac,
            displayVrac: null,
            displayCarton: carton,
            conditionnementExtras: [],
            emballageExtras: [],
            cond,
          },
          cartons,
          emballages,
        ),
      );
    }
  }

  return restent;
}
