// Changer a la main les Cartons ou le Vrac d'une ligne proposee : l'autre valeur suit. Calcul seul (utilise par l'ecran).

import { MARQUE_RECUPERATION } from "@/lib/marque-recuperation";
import { vracPar50 } from "@/lib/vrac-par-50";

export type FicheLigne = { kgCarton: number; vracMin: number | null; vracMax: number | null };
export type QuantitesChoisies = { cartons: number; vrac: number; note: string | null };

const EPS = 1e-6;
const nombre = (valeur: number) => Math.round(valeur).toLocaleString("fr-FR");
const arrondi2 = (valeur: number) => Math.round(valeur * 100) / 100;

export function lireQuantite(texte: string): number {
  return Number(texte.replace(/\s/g, "").replace(",", "."));
}

// Au moins un carton entier de vrac en trop : la note fait garder ces cartons au Dispatch
function avecNote(cartons: number, vrac: number, kgCarton: number): QuantitesChoisies {
  const reste = vrac - cartons * kgCarton;
  const note = reste >= kgCarton - EPS ? `Besoin ${nombre(cartons)} cartons : ${MARQUE_RECUPERATION} (${nombre(reste)} kg)` : null;
  return { cartons, vrac, note };
}

const cartonsRemplis = (vrac: number, kgCarton: number) => Math.ceil(vrac / kgCarton - EPS);

// Cartons ecrits a la main : le vrac suit, par 50 kg. Le Min d'une preparation ne le remonte pas (la quantite ecrite
// est voulue, l'ecran signale seulement qu'elle est sous le Min) ; le Max reste applique.
export function depuisCartons(cartons: number, fiche: FicheLigne): QuantitesChoisies {
  const voulus = Math.max(1, Math.round(cartons));
  const kg = voulus * fiche.kgCarton;
  const vrac = vracPar50(kg, { max: fiche.vracMax }) ?? arrondi2(kg);
  return avecNote(Math.min(voulus, cartonsRemplis(vrac, fiche.kgCarton)), vrac, fiche.kgCarton);
}

// Vrac ecrit : au multiple de 50 (110 -> 100), les cartons sont ceux que ce vrac remplit.
export function depuisVrac(saisi: number, fiche: FicheLigne): QuantitesChoisies {
  const vrac = vracPar50(saisi, { max: fiche.vracMax }) ?? arrondi2(saisi);
  return { cartons: cartonsRemplis(vrac, fiche.kgCarton), vrac, note: null };
}
