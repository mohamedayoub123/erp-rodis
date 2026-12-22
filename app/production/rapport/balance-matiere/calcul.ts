// Lignes du Rapport Balance Matiere : par code, la masse qui est ENTREE dans le process (vrac fabrique, deja en kg)
// comparee a la masse qui en est SORTIE (carton fabrique converti en kg), avec le statut du code. Aucune lecture de la
// base ici (voir page.tsx). La repartition par code est dans lib/balance-matiere.ts, partagee avec les indicateurs PR4.
import { pdLabelsForNumeroLot } from "../../suivi/calcul";
import {
  type ArticleKgFactor,
  type CartonEntryRow,
  type EmballageEntryRow,
  type ProgrammeLigneRow,
  type VracEntryRow,
} from "../../suivi/data";
import {
  calculerBasesBalance,
  cartonEnKgDesParties,
  etapesBalance,
  grouperParties,
  porteDesCartons,
  rangerBasesParCodeVrac,
  type PartieCode,
} from "@/lib/balance-matiere";
import type { VracsDonnes } from "@/lib/cartons-par-code-vrac";
import { ligneOwnCodes, type Statut } from "@/lib/repartition-par-code";

export function calculerBalanceMatiere({
  lignes,
  vracEntries,
  cartonEntries,
  emballageEntries,
  pdLabelByCode,
  terminatedCodes,
  articleFactors,
  poidsReelByKey,
  vracsDonnes,
}: {
  vracsDonnes: VracsDonnes;
  lignes: ProgrammeLigneRow[];
  vracEntries: VracEntryRow[];
  cartonEntries: CartonEntryRow[];
  emballageEntries: EmballageEntryRow[];
  pdLabelByCode: Map<string, string>;
  terminatedCodes: Set<string>;
  articleFactors: Map<number, ArticleKgFactor>;
  poidsReelByKey: Map<string, number>;
}) {
  const lignesWithLot = lignes.filter((ligne) => ligne.numero_lot);
  const baseRowsByKey = calculerBasesBalance(lignesWithLot, {
    vrac: vracEntries,
    carton: cartonEntries,
    emballage: emballageEntries,
  });

  function buildBalanceRow(toutes: PartieCode[], echange: boolean) {
    // un brouillon (jamais confirme, rien de saisi) n'est pas une 2e demande quand le code echange a une vraie ligne
    const reelles = echange
      ? toutes.filter((p) => p.ligne.confirme_production === true || p.ligne.programme_termine || p.vracFabrique > 0 || p.cartonFabrique > 0)
      : toutes;
    const parties = reelles.length > 0 ? reelles : toutes;
    const principale = parties[0];
    const { code } = principale;
    const somme = (champ: "vracDemande" | "vracFabrique" | "cartonDemande" | "cartonFabrique" | "cartonEmballe") =>
      parties.reduce((total, p) => total + p[champ], 0);
    const vracDemande = somme("vracDemande");
    const vracFabrique = somme("vracFabrique");
    const cartonDemande = somme("cartonDemande");
    const cartonFabrique = somme("cartonFabrique");
    const cartonEmballe = somme("cartonEmballe");

    // Vrac fait mais pas encore de cartons avec (ceux de son programme ont pris un autre vrac) : rien n'est termine cote carton
    const attendCartons = echange && !parties.some(porteDesCartons) && (vracDemande > 0 || vracFabrique > 0);
    // "naturel" se juge sur les totaux ; "Fin programme" demande au moins une partie fermee a la main et les autres fermees ou completes
    const etapes = parties.map((p) => ({ p, ...etapesBalance({ ...p, code: p.codeProgramme }, terminatedCodes) }));
    const vracs = etapes.filter((e) => e.p.seulement !== "cartons");
    const cartons = etapes.filter((e) => e.p.seulement !== "vrac");
    const ferme = (liste: typeof etapes, ok: "vracOk" | "cartonOk" | "emballageOk", naturel: "vracNaturel" | "cartonNaturel" | "emballageNaturel") =>
      liste.some((e) => e[ok] && !e[naturel]) && liste.every((e) => e[ok]);
    const vracNaturel = vracDemande <= 0 || vracFabrique >= vracDemande;
    const cartonNaturel = !attendCartons && (cartonDemande <= 0 || cartonFabrique >= cartonDemande);
    const emballageNaturel =
      !attendCartons && (cartonDemande <= 0 || (cartonFabrique > 0 && cartonEmballe >= cartonFabrique));
    const seul = etapes.length === 1 ? etapes[0] : null;
    const vracOk = seul ? seul.vracOk : vracNaturel || ferme(vracs, "vracOk", "vracNaturel");
    const cartonOk = attendCartons ? false : seul ? seul.cartonOk : cartonNaturel || ferme(cartons, "cartonOk", "cartonNaturel");
    const emballageOk = attendCartons
      ? false
      : seul
        ? seul.emballageOk
        : emballageNaturel || ferme(cartons, "emballageOk", "emballageNaturel");

    const hasStarted = vracFabrique > 0 || cartonFabrique > 0 || cartonEmballe > 0;
    const allNaturel = vracNaturel && cartonNaturel && emballageNaturel;
    const statut: Statut =
      vracOk && cartonOk && emballageOk
        ? allNaturel
          ? "Termine"
          : "Termine Manuel"
        : hasStarted
          ? "En cours"
          : "Pas commence";

    const cartonFabriqueKg = cartonEnKgDesParties(parties, articleFactors, poidsReelByKey);
    // Ecart = carton fabrique converti (vrac tire) - vrac FABRIQUE (pas
    // demande) : perte/gain matiere reelle pendant le process, pas un ecart
    // de planning (demande vs realise) - demande explicite. Negatif = perte
    // (moins tire que fabrique), positif = gain.
    const ecartMatiereKg = cartonFabriqueKg !== null ? cartonFabriqueKg - vracFabrique : null;
    const ecartPct =
      ecartMatiereKg !== null && vracFabrique > 0 ? (ecartMatiereKg / vracFabrique) * 100 : null;

    const porteuses = parties.filter(porteDesCartons);
    const ligneDuVrac = (parties.find((p) => p.vracFabrique > 0) ?? principale).ligne;
    return {
      statut,
      id: principale.ligne.id,
      key: parties.length === 1 ? `${principale.ligne.id}::${code}` : `${code}::${parties.map((p) => p.ligne.id).join("+")}`,
      date: ligneDuVrac.date_jour,
      code,
      // les programmes dont les cartons ont ete faits avec ce vrac
      programmes: [...new Set(porteuses.map((p) => p.codeProgramme).filter((autre) => autre !== code))].join(", "),
      pd: pdLabelsForNumeroLot(code, pdLabelByCode),
      produit: [...new Set((porteuses.length > 0 ? porteuses : [principale]).map((p) => p.ligne.produit || "-"))].join(" + "),
      vracDemande,
      vracFabrique,
      cartonFabrique,
      cartonFabriqueKg,
      ecartMatiereKg,
      ecartPct,
      // Le conditionnement de ce code est fini (naturellement ou "Fin
      // programme") - condition pour colorer l'ecart en alerte, voir
      // EcartMatiereCell dans page.tsx.
      cartonOk,
    };
  }

  const bases = lignesWithLot.flatMap((ligne) =>
    ligneOwnCodes(ligne).flatMap((code) => {
      const base = baseRowsByKey.get(`${ligne.id}::${code}`);
      return base ? [base] : [];
    })
  );
  // les cartons passent sous le code du vrac utilise (Conditionnement du Dashboard), comme dans Suivi Production
  const { parties, deplaces } = rangerBasesParCodeVrac(bases, vracsDonnes);
  return grouperParties(parties, deplaces, (_partie, rang) => `ligne::${rang}`).map((groupe) =>
    buildBalanceRow(groupe, deplaces.has(groupe[0].code))
  );
}
