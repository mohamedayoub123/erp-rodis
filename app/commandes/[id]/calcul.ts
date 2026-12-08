// Petits calculs de la page d'une commande (sans base).

import { volumeCartonM3, type DimensionsArticle } from "@/lib/dimensions-produit";
import type { CoutCartonInfo } from "@/lib/prix-revient";

export function getArticleName(
  relation:
    | { nom_article: string | null }
    | { nom_article: string | null }[]
    | null
    | undefined
) {
  if (Array.isArray(relation)) {
    return relation[0]?.nom_article || "-";
  }

  return relation?.nom_article || "-";
}

export function getArticleType(
  relation:
    | { type_article: string | null }
    | { type_article: string | null }[]
    | null
    | undefined
) {
  if (Array.isArray(relation)) {
    return relation[0]?.type_article || "";
  }

  return relation?.type_article || "";
}

// mode_chargement peut valoir "CAMION", "CONTINAIR", "TC", "TC20" ou
// "TC40" (voir le <select> plus bas) - les anciens tests ne reconnaissaient
// pas "TC"/"TC20"/"TC40" comme conteneur.
export function isContainerMode(modeChargement: string | null | undefined) {
  const value = (modeChargement || "").toUpperCase();
  return (
    value.startsWith("TC") ||
    value.includes("CONTINAIR") ||
    value.includes("CONTENAIR") ||
    value.includes("CONTENEUR") ||
    value.includes("CONTAINER")
  );
}

// Les camions d'une proforma, numerotes dans l'ordre, avec leurs lignes et cartons.
export function resumerCamions(siblingTrucksData: unknown) {
  return (
    (siblingTrucksData as
      | {
          id: number;
          numero_proforma: string;
          statut: string | null;
          commande_lignes: { id: number; quantite_demandee: number | null }[] | null;
        }[]
      | null) ?? []
  ).map((row, index) => ({
    id: row.id,
    numeroProforma: row.numero_proforma,
    statut: row.statut,
    lignesCount: row.commande_lignes?.length ?? 0,
    cartonTotal: (row.commande_lignes ?? []).reduce(
      (sum, ligne) => sum + Number(ligne.quantite_demandee ?? 0),
      0
    ),
    truckNumber: index + 1,
  }));
}

// Prix de revient, volume et poids de la commande ("incomplet" des qu'un article n'a pas l'information).
export function calculerTotauxCommande(
  sortedCommandeLignes: { article_id: number; quantite_demandee: number }[],
  coutsParCarton: Map<number, CoutCartonInfo>,
  dimensionsParArticle: Map<number, DimensionsArticle>
) {
  let prixTotalCommande = 0;
  let prixCommandeIncomplet = false;
  let volumeTotalCommande = 0;
  let poidsTotalCommande = 0;
  let dimensionsCommandeIncomplet = false;
  for (const ligne of sortedCommandeLignes) {
    const coutInfo = coutsParCarton.get(Number(ligne.article_id));
    if (coutInfo?.coutParCarton !== null && coutInfo?.coutParCarton !== undefined) {
      prixTotalCommande += Number(ligne.quantite_demandee ?? 0) * coutInfo.coutParCarton;
    } else {
      prixCommandeIncomplet = true;
    }

    const dim = dimensionsParArticle.get(Number(ligne.article_id));
    const volumeCarton = volumeCartonM3(dim);
    if (volumeCarton !== null) {
      volumeTotalCommande += Number(ligne.quantite_demandee ?? 0) * volumeCarton;
    } else {
      dimensionsCommandeIncomplet = true;
    }
    if (dim?.poidsBrut !== null && dim?.poidsBrut !== undefined) {
      poidsTotalCommande += Number(ligne.quantite_demandee ?? 0) * dim.poidsBrut;
    } else {
      dimensionsCommandeIncomplet = true;
    }
  }

  return { prixTotalCommande, prixCommandeIncomplet, volumeTotalCommande, poidsTotalCommande, dimensionsCommandeIncomplet };
}
