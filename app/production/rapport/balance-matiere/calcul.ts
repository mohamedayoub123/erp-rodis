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
import { calculerBasesBalance, cartonEnKg, etapesBalance, type CodeRowBase } from "@/lib/balance-matiere";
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
}: {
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

  function buildBalanceRow(base: CodeRowBase) {
    const { ligne, code, vracDemande, vracFabrique, cartonFabrique, cartonEmballe } = base;
    const { vracNaturel, cartonNaturel, emballageNaturel, vracOk, cartonOk, emballageOk } = etapesBalance(
      base,
      terminatedCodes
    );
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

    const cartonFabriqueKg = cartonEnKg(base, articleFactors, poidsReelByKey);
    // Ecart = carton fabrique converti (vrac tire) - vrac FABRIQUE (pas
    // demande) : perte/gain matiere reelle pendant le process, pas un ecart
    // de planning (demande vs realise) - demande explicite. Negatif = perte
    // (moins tire que fabrique), positif = gain.
    const ecartMatiereKg = cartonFabriqueKg !== null ? cartonFabriqueKg - vracFabrique : null;
    const ecartPct =
      ecartMatiereKg !== null && vracFabrique > 0 ? (ecartMatiereKg / vracFabrique) * 100 : null;

    return {
      statut,
      id: ligne.id,
      key: `${ligne.id}::${code}`,
      date: ligne.date_jour,
      code,
      pd: pdLabelsForNumeroLot(code, pdLabelByCode),
      produit: ligne.produit || "-",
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

  return lignesWithLot.flatMap((ligne) =>
    ligneOwnCodes(ligne).flatMap((code) => {
      const base = baseRowsByKey.get(`${ligne.id}::${code}`);
      return base ? [buildBalanceRow(base)] : [];
    })
  );
}
