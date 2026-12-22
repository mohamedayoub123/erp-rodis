// Balance matiere : vrac fabrique (kg) compare au carton fabrique converti en kg, par ligne de programme et par code.
// Meme calcul pour le Rapport Balance Matiere et pour l'indicateur "balance matiere" de PR4 : le total d'un mois dans
// PR4 est ainsi celui du rapport. Le Rapport Ecarts a ses propres regles (brouillons ignores, lignes du meme code
// additionnees) et garde son calcul a part.
import {
  computeProduitParCode,
  groupCartonEntriesByLigne,
  splitLigneIntoDisplayRows,
} from "@/app/production/suivi/calcul";
import {
  type ArticleKgFactor,
  type CartonEntryRow,
  type EmballageEntryRow,
  type ProgrammeLigneRow,
  type VracEntryRow,
} from "@/app/production/suivi/data";
import { famillesDeLignes, ligneOwnCodes, residualCascade, sumEntries } from "@/lib/repartition-par-code";
import { portionsCartons, vracDonne, type VracsDonnes } from "@/lib/cartons-par-code-vrac";

export type CodeRowBase = {
  ligne: ProgrammeLigneRow;
  code: string;
  vracDemande: number;
  vracFabrique: number;
  cartonDemande: number;
  cartonFabrique: number;
  cartonEmballe: number;
};

// Une entree par cle "ligne::code" : demandes, vrac et carton fabriques, carton emballe.
export function calculerBasesBalance(
  lignesWithLot: ProgrammeLigneRow[],
  saisies: { vrac: VracEntryRow[]; carton: CartonEntryRow[]; emballage: EmballageEntryRow[] }
): Map<string, CodeRowBase> {
  const vracByLigne = groupCartonEntriesByLigne(saisies.vrac);
  const cartonByLigne = groupCartonEntriesByLigne(saisies.carton);
  const emballageByLigne = groupCartonEntriesByLigne(saisies.emballage);
  const lignesById = new Map(lignesWithLot.map((ligne) => [ligne.id, ligne]));

  // Etape 1 : decoupage par code AU SEIN de chaque ligne. La demande par code vient du split fige (numero_lot_detail) ;
  // le FABRIQUE reel vient de computeProduitParCode (somme directe des saisies qui portent le code, cascade seulement
  // pour les saisies historiques en code partage "") - il n'est jamais plafonne a la demande.
  const baseByKey = new Map<string, CodeRowBase>();
  for (const ligne of lignesWithLot) {
    const codes = ligneOwnCodes(ligne);
    const vracEntriesForLigne = (vracByLigne.get(ligne.id) ?? []) as { code: string; quantite: number }[];
    const cartonEntriesForLigne = (cartonByLigne.get(ligne.id) ?? []) as { code: string; quantite: number }[];

    const totalVracFabrique = sumEntries(vracEntriesForLigne);
    const totalCartonFabrique = sumEntries(cartonEntriesForLigne);

    const vracSplits = splitLigneIntoDisplayRows(ligne, "qt_vrac", totalVracFabrique);
    const cartonSplits = splitLigneIntoDisplayRows(ligne, "qt_carton", totalCartonFabrique);

    const vracDemandeByCode = new Map(
      vracSplits.map((split) => [split.displayCode, split.displayQuantite ?? ligne.vrac_a_fabriquer ?? 0])
    );
    const cartonDemandeByCode = new Map(
      cartonSplits.map((split) => [split.displayCode, split.displayQuantite ?? ligne.qt_carton ?? 0])
    );

    const vracFabriqueByCode = computeProduitParCode(
      vracEntriesForLigne,
      codes,
      (code) => vracDemandeByCode.get(code) ?? 0
    );
    const cartonFabriqueByCode = computeProduitParCode(
      cartonEntriesForLigne,
      codes,
      (code) => cartonDemandeByCode.get(code) ?? 0
    );

    for (const code of codes) {
      baseByKey.set(`${ligne.id}::${code}`, {
        ligne,
        code,
        vracDemande: vracDemandeByCode.get(code) ?? 0,
        vracFabrique: vracFabriqueByCode.get(code) ?? 0,
        cartonDemande: cartonDemandeByCode.get(code) ?? 0,
        cartonFabrique: cartonFabriqueByCode.get(code) ?? 0,
        cartonEmballe: 0,
      });
    }
  }

  // Etape 2 : les lignes qui partagent un meme code se repartissent la production reelle de ce code.
  const familles = famillesDeLignes(lignesWithLot).filter((ligneIds) => ligneIds.length > 1);
  const clesDeFamille = (orderedIds: number[]) =>
    orderedIds.flatMap((ligneId) => ligneOwnCodes(lignesById.get(ligneId)!).map((code) => `${ligneId}::${code}`));

  for (const ligneIds of familles) {
    const orderedIds = [...ligneIds].sort((a, b) => a - b);
    const tupleKeys = clesDeFamille(orderedIds);

    const familyVracPool = orderedIds.reduce(
      (sum, id) => sum + sumEntries((vracByLigne.get(id) ?? []) as { quantite: number }[]),
      0
    );
    const familyCartonPool = orderedIds.reduce(
      (sum, id) => sum + sumEntries((cartonByLigne.get(id) ?? []) as { quantite: number }[]),
      0
    );

    const vracByTuple = residualCascade(
      tupleKeys.map((key) => ({
        key,
        demande: baseByKey.get(key)?.vracDemande ?? 0,
        dejaAttribue: baseByKey.get(key)?.vracFabrique ?? 0,
      })),
      familyVracPool
    );
    const cartonByTuple = residualCascade(
      tupleKeys.map((key) => ({
        key,
        demande: baseByKey.get(key)?.cartonDemande ?? 0,
        dejaAttribue: baseByKey.get(key)?.cartonFabrique ?? 0,
      })),
      familyCartonPool
    );

    for (const key of tupleKeys) {
      const base = baseByKey.get(key);
      if (!base) continue;
      baseByKey.set(key, {
        ...base,
        vracFabrique: vracByTuple.get(key) ?? 0,
        cartonFabrique: cartonByTuple.get(key) ?? 0,
      });
    }
  }

  // L'emballage n'entre pas dans la balance (vrac contre carton) mais il compte pour le statut "Termine" d'un code. Il
  // vient apres, car sa repartition depend du carton fabrique deja redistribue ci-dessus.
  for (const ligne of lignesWithLot) {
    const codes = ligneOwnCodes(ligne);
    const emballageEntriesForLigne = (emballageByLigne.get(ligne.id) ?? []) as { code: string; quantite: number }[];
    const emballageProduitByCode = computeProduitParCode(
      emballageEntriesForLigne,
      codes,
      (code) => baseByKey.get(`${ligne.id}::${code}`)?.cartonFabrique ?? 0
    );
    for (const code of codes) {
      const key = `${ligne.id}::${code}`;
      const base = baseByKey.get(key);
      if (!base) continue;
      baseByKey.set(key, { ...base, cartonEmballe: emballageProduitByCode.get(code) ?? 0 });
    }
  }

  for (const ligneIds of familles) {
    const orderedIds = [...ligneIds].sort((a, b) => a - b);
    const tupleKeys = clesDeFamille(orderedIds);
    const familyEmballagePool = orderedIds.reduce(
      (sum, id) => sum + sumEntries((emballageByLigne.get(id) ?? []) as { quantite: number }[]),
      0
    );
    const emballageByTuple = residualCascade(
      tupleKeys.map((key) => ({
        key,
        demande: baseByKey.get(key)?.cartonFabrique ?? 0,
        dejaAttribue: baseByKey.get(key)?.cartonEmballe ?? 0,
      })),
      familyEmballagePool
    );
    for (const key of tupleKeys) {
      const base = baseByKey.get(key);
      if (!base) continue;
      baseByKey.set(key, { ...base, cartonEmballe: emballageByTuple.get(key) ?? 0 });
    }
  }

  return baseByKey;
}

// Les 3 etapes d'un code : "naturel" = quantite atteinte, "ok" = naturel ou ferme a la main ("Fin programme").
export function etapesBalance(base: CodeRowBase, terminatedCodes: Set<string>) {
  const { ligne, code, vracDemande, vracFabrique, cartonDemande, cartonFabrique, cartonEmballe } = base;

  const vracNaturel = vracDemande <= 0 || vracFabrique >= vracDemande;
  const cartonNaturel = cartonDemande <= 0 || cartonFabrique >= cartonDemande;
  const emballageNaturel = cartonDemande <= 0 || (cartonFabrique > 0 && cartonEmballe >= cartonFabrique);

  const vracOk =
    Boolean(ligne.programme_termine || ligne.vrac_termine || terminatedCodes.has(`${ligne.id}::${code}::vrac`)) ||
    vracNaturel;
  const cartonOk =
    Boolean(ligne.programme_termine || ligne.carton_termine || terminatedCodes.has(`${ligne.id}::${code}::carton`)) ||
    cartonNaturel;
  const emballageOk =
    Boolean(
      ligne.programme_termine || ligne.emballage_termine || terminatedCodes.has(`${ligne.id}::${code}::emballage`)
    ) || emballageNaturel;

  return { vracNaturel, cartonNaturel, emballageNaturel, vracOk, cartonOk, emballageOk };
}

// Une partie d'une ligne de rapport : les quantites d'un (ligne, code du programme). Quand ses cartons ont ete faits avec un autre code
// vrac, elle est coupee en deux : "vrac" (reste sous son code) et "cartons" (sous le code du vrac utilise).
export type PartieCode = CodeRowBase & { codeProgramme: string; seulement?: "vrac" | "cartons" };

export const porteDesCartons = (p: CodeRowBase) => p.cartonDemande > 0 || p.cartonFabrique > 0 || p.cartonEmballe > 0;

// "deplaces" : les codes touches par un echange de vrac.
export function rangerBasesParCodeVrac(bases: CodeRowBase[], vracs: VracsDonnes) {
  const parties: PartieCode[] = [];
  const deplaces = new Set<string>();
  for (const base of bases) {
    const portions = portionsCartons(base.code, base, vracDonne(vracs, base.ligne.id, base.code));
    if (portions.length === 1 && portions[0].code === base.code) {
      parties.push({ ...base, codeProgramme: base.code });
      continue;
    }
    deplaces.add(base.code);
    if (base.vracDemande > 0 || base.vracFabrique > 0) {
      parties.push({ ...base, codeProgramme: base.code, seulement: "vrac", cartonDemande: 0, cartonFabrique: 0, cartonEmballe: 0 });
    }
    for (const { code, cartonDemande, cartonFabrique, cartonEmballe } of portions) {
      deplaces.add(code);
      parties.push({
        ...base,
        code,
        codeProgramme: base.code,
        seulement: "cartons",
        vracDemande: 0,
        vracFabrique: 0,
        cartonDemande,
        cartonFabrique,
        cartonEmballe,
      });
    }
  }
  return { parties, deplaces };
}

// Les parties de chaque ligne de rapport : un code touche par un echange de vrac tient sur une seule ligne, les autres restent groupes
// comme avant (cleHabituelle). Les parties qui portent les cartons passent devant : c'est le produit qui a ete conditionne.
export function grouperParties(
  parties: PartieCode[],
  deplaces: Set<string>,
  cleHabituelle: (partie: PartieCode, rang: number) => string
): PartieCode[][] {
  const groupes = new Map<string, PartieCode[]>();
  parties.forEach((partie, rang) => {
    const cle = deplaces.has(partie.code) ? `echange::${partie.code}` : cleHabituelle(partie, rang);
    groupes.set(cle, [...(groupes.get(cle) ?? []), partie]);
  });
  return [...groupes.values()].map((liste) => [...liste].sort((a, b) => Number(porteDesCartons(b)) - Number(porteDesCartons(a))));
}

// Les kg de cartons d'une ligne de rapport, chaque partie convertie avec son propre produit. null des qu'un facteur manque.
export function cartonEnKgDesParties(
  parties: PartieCode[],
  articleFactors: Map<number, ArticleKgFactor>,
  poidsReelByKey: Map<string, number>
): number | null {
  const faites = parties.filter((p) => p.cartonFabrique > 0);
  let total = 0;
  for (const partie of faites.length > 0 ? faites : [parties[0]]) {
    const kg = cartonEnKg({ ...partie, code: partie.codeProgramme }, articleFactors, poidsReelByKey);
    if (kg === null) return null;
    total += kg;
  }
  return total;
}

// Carton fabrique (unites) -> kg : cartons x pieces par carton x contenance (deja en kg par piece). Le poids reel releve
// en Conditionnement pour CE code (grammes) prime sur la contenance de la fiche article. null quand un facteur manque :
// on ne SAIT pas, ce n'est pas "zero".
export function cartonEnKg(
  base: CodeRowBase,
  articleFactors: Map<number, ArticleKgFactor>,
  poidsReelByKey: Map<string, number>
): number | null {
  const factor = base.ligne.article_id ? articleFactors.get(base.ligne.article_id) : undefined;
  const pieceParCarton = factor?.pieceParCarton ?? null;
  const poidsReelGrammes = poidsReelByKey.get(`${base.ligne.id}::${base.code}`) ?? null;
  const contenance = poidsReelGrammes !== null ? poidsReelGrammes / 1000 : factor?.contenance ?? null;
  const canConvert = pieceParCarton !== null && contenance !== null && pieceParCarton > 0 && contenance > 0;
  return canConvert ? base.cartonFabrique * (pieceParCarton as number) * (contenance as number) : null;
}
