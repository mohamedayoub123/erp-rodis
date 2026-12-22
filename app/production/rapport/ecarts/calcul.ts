// Calcul du Rapport Ecarts : une ligne du rapport = un code d'UN produit, avec ses quantites demandees, fabriquees et
// emballees et son statut. Aucune lecture de la base ici (voir page.tsx).
import {
  computeProduitParCode,
  groupCartonEntriesByLigne,
  pdLabelsForNumeroLot,
  splitLigneIntoDisplayRows,
} from "../../suivi/calcul";
import {
  type CartonEntryRow,
  type EmballageEntryRow,
  type ProgrammeLigneRow,
  type VracEntryRow,
} from "../../suivi/data";
import { grouperParties, porteDesCartons, rangerBasesParCodeVrac, type CodeRowBase, type PartieCode } from "@/lib/balance-matiere";
import type { VracsDonnes } from "@/lib/cartons-par-code-vrac";
import { famillesDeLignes, ligneOwnCodes, residualCascade, statutEtape, sumEntries, type Statut } from "@/lib/repartition-par-code";

export function calculerEcarts({
  lignes,
  vracEntries,
  cartonEntries,
  emballageEntries,
  pdLabelByCode,
  terminatedCodes,
  vracsDonnes,
}: {
  vracsDonnes: VracsDonnes;
  lignes: ProgrammeLigneRow[];
  vracEntries: VracEntryRow[];
  cartonEntries: CartonEntryRow[];
  emballageEntries: EmballageEntryRow[];
  pdLabelByCode: Map<string, string>;
  terminatedCodes: Set<string>;
}) {
  const vracByLigne = groupCartonEntriesByLigne(vracEntries);
  const cartonByLigne = groupCartonEntriesByLigne(cartonEntries);
  const emballageByLigne = groupCartonEntriesByLigne(emballageEntries);

  const lignesWithLot = lignes.filter((ligne) => ligne.numero_lot);
  const lignesById = new Map(lignesWithLot.map((ligne) => [ligne.id, ligne]));

  // Etape 1 : decoupage par code AU SEIN de chaque ligne. La demande par code
  // vient du split fige (numero_lot_detail). Pour une ligne a PLUSIEURS codes,
  // le FABRIQUE reel (vrac, carton) et l'emballage viennent de
  // computeProduitParCode : somme directe des entrees qui portent deja le bon
  // code - c'est ce que montre Suivi production. Avant, le fabrique venait du
  // meme split "demande - restant" que la demande, ce qui le PLAFONNAIT a la
  // demande du code (AB1575 : 2300 affiche au lieu de 2409,8 saisi en vrac, 229
  // au lieu de 236,44 en carton). Repli sur l'ancienne repartition en cascade
  // seulement pour les entrees historiques encore en code partage "". Une
  // ligne a un seul code garde son calcul d'avant (total de ses entrees).
  const baseRowsByKey = new Map<string, CodeRowBase>();
  for (const ligne of lignesWithLot) {
    const vracEntriesForLigne = (vracByLigne.get(ligne.id) ?? []) as { code: string; quantite: number }[];
    const cartonEntriesForLigne = (cartonByLigne.get(ligne.id) ?? []) as { code: string; quantite: number }[];
    const emballageEntriesForLigne = (emballageByLigne.get(ligne.id) ?? []) as { code: string; quantite: number }[];

    const totalVracFabrique = sumEntries(vracEntriesForLigne);
    const totalCartonFabrique = sumEntries(cartonEntriesForLigne);

    const vracSplits = splitLigneIntoDisplayRows(ligne, "qt_vrac", totalVracFabrique);
    const cartonSplits = splitLigneIntoDisplayRows(ligne, "qt_carton", totalCartonFabrique);

    const codes = vracSplits.map((split) => split.displayCode);
    const plusieursCodes = vracSplits.some((split) => split.displayQuantite !== null);
    const vracDemandeByCode = new Map(
      vracSplits.map((split) => [split.displayCode, split.displayQuantite ?? ligne.vrac_a_fabriquer ?? 0])
    );
    const cartonDemandeByCode = new Map(
      cartonSplits.map((split) => [split.displayCode, split.displayQuantite ?? ligne.qt_carton ?? 0])
    );
    const vracFabriqueByCode = plusieursCodes
      ? computeProduitParCode(vracEntriesForLigne, codes, (code) => vracDemandeByCode.get(code) ?? 0)
      : null;
    const cartonFabriqueByCode = plusieursCodes
      ? computeProduitParCode(cartonEntriesForLigne, codes, (code) => cartonDemandeByCode.get(code) ?? 0)
      : null;

    const emballageProduitByCode = computeProduitParCode(
      emballageEntriesForLigne,
      codes,
      (code) => cartonFabriqueByCode?.get(code) ?? 0
    );

    for (const vracSplit of vracSplits) {
      const code = vracSplit.displayCode;
      const vracDemande = vracDemandeByCode.get(code) ?? 0;
      const vracFabrique = vracFabriqueByCode ? (vracFabriqueByCode.get(code) ?? 0) : totalVracFabrique;
      const cartonDemande = cartonDemandeByCode.get(code) ?? 0;
      const cartonFabrique = cartonFabriqueByCode ? (cartonFabriqueByCode.get(code) ?? 0) : totalCartonFabrique;
      const cartonEmballe = emballageProduitByCode.get(code) ?? 0;

      baseRowsByKey.set(`${ligne.id}::${code}`, {
        ligne,
        code,
        vracDemande,
        vracFabrique,
        cartonDemande,
        cartonFabrique,
        cartonEmballe,
      });
    }
  }

  // Un code (d'un produit) peut etre sur plusieurs lignes de programme : une ligne CONFIRMEE (Ravitailleur par ligne) et son ancien BROUILLON
  // (programme saisi mais jamais confirme, sans aucune saisie de production), qui reste a cote avec les memes quantites demandees. Le brouillon
  // n'est pas une 2e demande : l'additionner doublait la demande (AAFDIC0073 : 184 cartons et 1700 kg de vrac au lieu de 92 et 850). Quand le
  // code a au moins une vraie ligne, ses brouillons sont ignores (ni additionnes, ni pris dans la repartition de l'etape 2) ; un code qui n'a
  // QUE des brouillons les garde comme avant.
  const cleGroupeDe = (ligne: ProgrammeLigneRow, code: string) =>
    `${code}::${ligne.article_id ?? `produit:${(ligne.produit || "").trim().toLowerCase()}`}`;
  const estBrouillon = (ligne: ProgrammeLigneRow) =>
    ligne.confirme_production !== true &&
    !ligne.programme_termine &&
    (vracByLigne.get(ligne.id)?.length ?? 0) === 0 &&
    (cartonByLigne.get(ligne.id)?.length ?? 0) === 0 &&
    (emballageByLigne.get(ligne.id)?.length ?? 0) === 0;
  const brouillonsIgnores = new Set<string>();
  {
    const tuplesParGroupe = new Map<string, { cle: string; brouillon: boolean }[]>();
    for (const ligne of lignesWithLot) {
      const brouillon = estBrouillon(ligne);
      for (const code of ligneOwnCodes(ligne)) {
        const cle = `${ligne.id}::${code}`;
        if (!baseRowsByKey.has(cle)) continue;
        const cleGroupe = cleGroupeDe(ligne, code);
        const liste = tuplesParGroupe.get(cleGroupe) ?? [];
        liste.push({ cle, brouillon });
        tuplesParGroupe.set(cleGroupe, liste);
      }
    }
    for (const tuples of tuplesParGroupe.values()) {
      if (!tuples.some((tuple) => !tuple.brouillon)) continue;
      for (const tuple of tuples) if (tuple.brouillon) brouillonsIgnores.add(tuple.cle);
    }
  }

  // Etape 2 : les lignes (produits differents) qui partagent un meme code
  // (lot regroupe par le Dispatcher) doivent se repartir la production de
  // CE code - sinon un produit affiche tout le fabrique en surplus pendant
  // que l'autre n'en voit rien. Remplace le resultat de l'etape 1
  // uniquement pour les lignes concernees (les autres restent inchangees).
  for (const ligneIds of famillesDeLignes(lignesWithLot)) {
    if (ligneIds.length <= 1) continue;
    const orderedIds = [...ligneIds].sort((a, b) => a - b);

    const tupleKeys = orderedIds
      .flatMap((ligneId) => ligneOwnCodes(lignesById.get(ligneId)!).map((code) => `${ligneId}::${code}`))
      .filter((key) => !brouillonsIgnores.has(key));

    const familyVracPool = orderedIds.reduce(
      (sum, id) => sum + sumEntries((vracByLigne.get(id) ?? []) as { quantite: number }[]),
      0
    );
    const familyCartonPool = orderedIds.reduce(
      (sum, id) => sum + sumEntries((cartonByLigne.get(id) ?? []) as { quantite: number }[]),
      0
    );
    const familyEmballagePool = orderedIds.reduce(
      (sum, id) => sum + sumEntries((emballageByLigne.get(id) ?? []) as { quantite: number }[]),
      0
    );

    // On ne repartit que ce qui n'est pas deja attribue directement a un
    // code par l'etape 1 (meme regle que Rapport Balance Matiere) - sinon une
    // ligne sans aucune entree a elle prenait la production d'une autre ligne
    // qui partage son code.
    const vracByTuple = residualCascade(
      tupleKeys.map((key) => ({
        key,
        demande: baseRowsByKey.get(key)?.vracDemande ?? 0,
        dejaAttribue: baseRowsByKey.get(key)?.vracFabrique ?? 0,
      })),
      familyVracPool
    );
    const cartonByTuple = residualCascade(
      tupleKeys.map((key) => ({
        key,
        demande: baseRowsByKey.get(key)?.cartonDemande ?? 0,
        dejaAttribue: baseRowsByKey.get(key)?.cartonFabrique ?? 0,
      })),
      familyCartonPool
    );
    const emballageByTuple = residualCascade(
      tupleKeys.map((key) => ({
        key,
        demande: cartonByTuple.get(key) ?? 0,
        dejaAttribue: baseRowsByKey.get(key)?.cartonEmballe ?? 0,
      })),
      familyEmballagePool
    );

    for (const key of tupleKeys) {
      const base = baseRowsByKey.get(key);
      if (!base) continue;
      baseRowsByKey.set(key, {
        ...base,
        vracFabrique: vracByTuple.get(key) ?? 0,
        cartonFabrique: cartonByTuple.get(key) ?? 0,
        cartonEmballe: emballageByTuple.get(key) ?? 0,
      });
    }
  }

  // Une ligne du rapport = un code d'UN produit. Quand le meme code (meme
  // produit) est sur plusieurs lignes de programme - la derniere fournee d'un
  // programme coupee en deux lignes, par exemple AB1209V 1500 + 1500 - les
  // quantites des lignes sont ADDITIONNEES sur une seule ligne. Deux produits
  // differents qui partagent un code gardent chacun leur ligne (leurs cartons
  // ne se melangent pas).
  function buildEcartRow(parts: PartieCode[], echange: boolean) {
    const { ligne, code } = parts[0];
    const somme = (champ: "vracDemande" | "vracFabrique" | "cartonDemande" | "cartonFabrique" | "cartonEmballe") =>
      parts.reduce((total, part) => total + part[champ], 0);
    const vracDemande = somme("vracDemande");
    const vracFabrique = somme("vracFabrique");
    const cartonDemande = somme("cartonDemande");
    const cartonFabrique = somme("cartonFabrique");
    const cartonEmballe = somme("cartonEmballe");

    // "Termine" = exactement quand la ligne a disparu des 3 colonnes du
    // Dashboard (reste <= 0 OU "Fin programme" appuye pour cette etape/ce
    // code precis, OU "Fin programme" general) - meme regle, pas une
    // estimation a part. Le bouton "Terminer" du Dashboard enregistre la fin
    // PAR CODE dans production_code_termine (terminatedCodes) ; les
    // drapeaux ligne.xxx_termine restent en repli pour les lignes/anciennes
    // saisies qui n'ont jamais eu qu'un seul code.
    // "manuel" = complete via le bouton "Fin programme" (pas parce que la
    // quantite a ete atteinte) - distingue de "naturel" pour afficher
    // "Termine Manuel" au lieu de "Termine" sur ces etapes-la.
    // Plusieurs lignes additionnees : "naturel" se juge sur les totaux ;
    // "manuel" demande qu'AU MOINS une ligne ait le bouton ET que chaque
    // autre ligne soit finie (bouton ou quantite atteinte) - une moitie pas
    // finie garde l'etape "En cours".
    const manuelDe = (etape: "vrac" | "carton" | "emballage", part: PartieCode) =>
      Boolean(
        part.ligne.programme_termine ||
          (etape === "vrac"
            ? part.ligne.vrac_termine
            : etape === "carton"
              ? part.ligne.carton_termine
              : part.ligne.emballage_termine) ||
          terminatedCodes.has(`${part.ligne.id}::${part.codeProgramme}::${etape}`)
      );
    // cartonDemande <= 0 : rien a emballer pour ce code, trivialement fait.
    // Sinon il faut que le conditionnement ait REELLEMENT produit quelque
    // chose (cartonFabrique > 0) et que l'emballage ait suivi - sinon une
    // ligne qui n'a encore rien fabrique affichait a tort "Termine" ici
    // (cartonFabrique <= 0 etait vrai aussi bien "rien a faire" que "rien
    // fait pour l'instant").
    // Moins d'un carton d'ecart = plus rien a emballer (meme regle que le
    // Dashboard) : le conditionnement peut saisir 247.33 cartons alors que
    // l'emballage compte 247 cartons entiers.
    const naturelDe = (etape: "vrac" | "carton" | "emballage", part: CodeRowBase) =>
      etape === "vrac"
        ? part.vracDemande <= 0 || part.vracFabrique >= part.vracDemande
        : etape === "carton"
          ? part.cartonDemande <= 0 || part.cartonFabrique >= part.cartonDemande
          : part.cartonDemande <= 0 || (part.cartonFabrique > 0 && part.cartonFabrique - part.cartonEmballe < 1);
    const manuelGroupe = (etape: "vrac" | "carton" | "emballage") => {
      const concernees = parts.filter((part) => part.seulement !== (etape === "vrac" ? "cartons" : "vrac"));
      return (
        concernees.some((part) => manuelDe(etape, part)) &&
        concernees.every((part) => manuelDe(etape, part) || naturelDe(etape, part))
      );
    };
    // Vrac fait mais pas encore de cartons avec (ceux de son programme ont pris un autre vrac) : rien n'est termine cote carton
    const attendCartons = echange && !parts.some(porteDesCartons) && (vracDemande > 0 || vracFabrique > 0);

    const vracManuel = manuelGroupe("vrac");
    const vracNaturel = vracDemande <= 0 || vracFabrique >= vracDemande;
    const vracOk = vracManuel || vracNaturel;
    const cartonManuel = !attendCartons && manuelGroupe("carton");
    const cartonNaturel = !attendCartons && (cartonDemande <= 0 || cartonFabrique >= cartonDemande);
    const cartonOk = cartonManuel || cartonNaturel;
    const emballageManuel = !attendCartons && manuelGroupe("emballage");
    const emballageNaturel =
      !attendCartons && (cartonDemande <= 0 || (cartonFabrique > 0 && cartonFabrique - cartonEmballe < 1));
    const emballageOk = emballageManuel || emballageNaturel;
    const hasStarted = vracFabrique > 0 || cartonFabrique > 0 || cartonEmballe > 0;
    // "Termine Manuel" seulement si au moins une etape depend du bouton
    // pour etre consideree fermee (les autres peuvent tres bien etre
    // naturellement completes en meme temps) - si les 3 sont naturellement
    // atteintes, le bouton n'a rien "force", donc "Termine" tout court.
    const allNaturel = vracNaturel && cartonNaturel && emballageNaturel;
    const statut: Statut =
      vracOk && cartonOk && emballageOk
        ? allNaturel
          ? "Termine"
          : "Termine Manuel"
        : hasStarted
          ? "En cours"
          : "Pas commence";

    const nbLignes = new Set(parts.map((part) => part.ligne.id)).size;
    const entiere = parts.length === 1 && !parts[0].seulement;
    return {
      statut,
      // les programmes dont les cartons ont ete faits avec ce vrac
      programmes: [...new Set(parts.filter(porteDesCartons).map((p) => p.codeProgramme).filter((autre) => autre !== code))].join(", "),
      statutFabrication: statutEtape(vracManuel, vracNaturel, vracFabrique > 0),
      statutConditionnement: statutEtape(cartonManuel, cartonNaturel, cartonFabrique > 0),
      statutEmballage: statutEtape(emballageManuel, emballageNaturel, cartonEmballe > 0),
      // Une seule ligne de programme : son numero (bouton Supprimer). Plusieurs
      // lignes additionnees : pas de numero, donc pas de bouton Supprimer (il
      // effacerait une seule des lignes au hasard).
      id: entiere ? ligne.id : null,
      nbLignes,
      key: parts.length === 1 ? `${ligne.id}::${code}` : `${code}::${parts.map((part) => part.ligne.id).join("+")}`,
      // code echange : la date de la ligne qui a fabrique son vrac
      date: (echange && parts.find((part) => part.vracFabrique > 0)?.ligne.date_jour) || parts.map((part) => part.ligne.date_jour).sort()[0],
      code,
      pd: pdLabelsForNumeroLot(code, pdLabelByCode),
      produit: ligne.produit || "-",
      vracDemande,
      vracFabrique,
      // Positif = surplus (fabrique/produit plus que demande), negatif =
      // manque - inverse par rapport a avant sur demande explicite.
      vracDiff: vracFabrique - vracDemande,
      cartonDemande,
      cartonFabrique,
      cartonDiff: cartonFabrique - cartonDemande,
      cartonEmballe,
      cartonEmballeDiff: cartonDemande - cartonEmballe,
      conditionnementEmballageDiff: cartonEmballe - cartonFabrique,
    };
  }

  // Regroupe par code ET produit (article), dans l'ordre d'apparition ; un
  // meme (ligne, code) n'est jamais compte deux fois.
  const bases: CodeRowBase[] = [];
  const dejaVus = new Set<string>();
  for (const ligne of lignesWithLot) {
    for (const code of ligneOwnCodes(ligne)) {
      const cleBase = `${ligne.id}::${code}`;
      const base = baseRowsByKey.get(cleBase);
      if (!base || dejaVus.has(cleBase)) continue;
      dejaVus.add(cleBase);
      if (brouillonsIgnores.has(cleBase)) continue;
      bases.push(base);
    }
  }
  // les cartons passent sous le code du vrac utilise (Conditionnement du Dashboard), comme dans Suivi Production
  const { parties, deplaces } = rangerBasesParCodeVrac(bases, vracsDonnes);
  const allRows = grouperParties(parties, deplaces, (partie) => cleGroupeDe(partie.ligne, partie.code)).map((parts) =>
    buildEcartRow(parts, deplaces.has(parts[0].code))
  );

  return allRows;
}
