// Resume des couts du rapport "Eau / Base / MP par type" : les totaux de la periode, sans le detail.
// Fichier sans acces a la base : utilise par la page, l'action ET le tableau du resume.

import { repartir, type Pourcentages } from "@/lib/composition-vrac";
import { estPlastique, type PoidsPrix } from "@/lib/conditionnement-poids-prix";

// Prix d'1 kg de base et d'1 kg de MP (FCFA), saisis sur le resume. Gardes dans la meme table de reglages que les pourcentages.
export const CLE_PRIX_BASE_MP = "resume_prix_kg";
export type PosteAuKg = "base" | "mp";
export type PrixBaseMp = Record<PosteAuKg, number | null>;

export function prixBaseMpDesReglages(donnees: Record<string, unknown>): PrixBaseMp {
  const brut = donnees[CLE_PRIX_BASE_MP] as Partial<Record<PosteAuKg, unknown>> | undefined;
  const lire = (valeur: unknown) => (typeof valeur === "number" && Number.isFinite(valeur) && valeur >= 0 ? valeur : null);
  return { base: lire(brut?.base), mp: lire(brut?.mp) };
}

export type TotauxVrac = { eauKg: number; baseKg: number; mpKg: number; sansPctKg: number };

// Meme repartition que le tableau des pourcentages (un type sans % n'est compte nulle part)
export function totauxVrac(lignes: { kg: number; pourcentages: Pourcentages }[]): TotauxVrac {
  const total = { eauKg: 0, baseKg: 0, mpKg: 0, sansPctKg: 0 };
  for (const ligne of lignes) {
    const repartition = repartir(ligne.kg, ligne.pourcentages);
    if (!repartition) {
      total.sansPctKg += ligne.kg;
      continue;
    }
    total.eauKg += repartition.eauKg;
    total.baseKg += repartition.baseKg;
    total.mpKg += repartition.mpKg;
  }
  return total;
}

// cout = null tant qu'aucun article de la famille n'a son prix ; piecesSansCout = pieces absentes du cout (case vide)
export type TotalFamille = { pieces: number; kg: number; cout: number | null; piecesSansCout: number };

// Meme calcul que le tableau du conditionnement : plastique = pieces x poids d'une piece x prix du kg ; le reste = pieces x prix d'une piece
export function totauxConditionnement(lignes: { cle: string; quantite: number }[], poidsPrix: PoidsPrix) {
  const vide = (): TotalFamille => ({ pieces: 0, kg: 0, cout: null, piecesSansCout: 0 });
  const plastique = vide();
  const cosmetique = vide();
  for (const { cle, quantite } of lignes) {
    const auPoids = estPlastique(cle);
    const famille = auPoids ? plastique : cosmetique;
    famille.pieces += quantite;

    let cout: number | null = null;
    if (auPoids) {
      const poids = poidsPrix.poids[cle];
      const prixKg = poidsPrix.prixKg[cle];
      if (poids !== undefined) famille.kg += (quantite * poids) / 1000;
      if (poids !== undefined && prixKg !== undefined) cout = ((quantite * poids) / 1000) * prixKg;
    } else if (poidsPrix.prix[cle] !== undefined) {
      cout = quantite * poidsPrix.prix[cle];
    }

    if (cout === null) famille.piecesSansCout += quantite;
    else famille.cout = (famille.cout ?? 0) + cout;
  }
  return { plastique, cosmetique };
}
