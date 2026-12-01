import { computeQtCarton } from "@/lib/dispatcher-shared";

// Dashboard > Fabrication : changer le vrac prevu (kg) d'un code sur une ligne, les cartons prevus se recalculent tout seuls.
//
// Un meme code est souvent partage entre plusieurs produits d'un programme (ex : AA61 pour le 200 ml et le 300 ml). La ligne modifiee peut
// REGROUPER ces produits : la ligne porte alors tout le vrac du code (une seule ligne en Fabrication) et les autres gardent leurs cartons au
// Conditionnement avec 0 kg de vrac prevu. Les cartons de la ligne modifiee se calculent sur ce qui reste du total, une fois enlevees les
// quantites prises par les cartons des produits regroupes.
//
// Fonctions pures (aucun acces base) : partagees entre le serveur (lib/quantite-vrac.ts) et le bouton du Dashboard.

export const QUANTITE_VRAC_MAX = 1000000;

export const arrondi2 = (valeur: number) => Math.round(valeur * 100) / 100;

export type ProduitDuCode = {
  ligneId: number;
  produit: string;
  // vrac et cartons prevus de CE code sur cette ligne (null = jamais saisis)
  vrac: number | null;
  cartons: number | null;
  contenance: number | null;
  piecesParCarton: number | null;
  // code regroupe : la part de vrac de CE produit, quand elle est notee (voir lib/regroupement-shared.ts)
  part?: number | null;
};

// Choix pour un AUTRE produit du meme code : regroupe = son vrac est compte dans la ligne modifiee ; cartons = ses cartons prevus
export type ChoixAutre = { regroupe: boolean; cartons?: number | null };

export type DemandeQuantite = { total: unknown; autres?: Record<number, ChoixAutre> };

// part : voir NouvellesQuantites (lib/regroupement-shared.ts) - undefined = inchangee, null = enlevee
export type QuantiteLigne = { ligneId: number; produit: string; vrac: number | null; cartons: number | null; part?: number | null };

export type PlanQuantite = {
  // la ligne modifiee d'abord, puis les autres lignes qui changent
  changements: { avant: QuantiteLigne; apres: QuantiteLigne }[];
  // kg du total pris par les produits regroupes, et ce qui reste pour la ligne modifiee
  kgAutres: number;
  kgLigne: number;
  cartonsLigne: number | null;
};

// kg de vrac dans un carton (contenance x pieces par carton) ; null si la fiche article ne le dit pas
export function kgParCartonDe(produit: Pick<ProduitDuCode, "contenance" | "piecesParCarton">): number | null {
  const contenance = Number(produit.contenance ?? 0);
  const pieces = Number(produit.piecesParCarton ?? 0);
  return contenance > 0 && pieces > 0 ? contenance * pieces : null;
}

// Un produit deja regroupe sur une autre ligne : 0 kg de vrac prevu mais des cartons
export function estRegroupe(produit: Pick<ProduitDuCode, "vrac" | "cartons">): boolean {
  return produit.vrac !== null && Number(produit.vrac) === 0 && Number(produit.cartons ?? 0) > 0;
}

// kg que prennent les cartons d'un produit
export function kgDesCartons(produit: Pick<ProduitDuCode, "contenance" | "piecesParCarton">, cartons: number | null): number | null {
  const kg = kgParCartonDe(produit);
  return kg === null || cartons === null ? null : arrondi2(cartons * kg);
}

export function lireNombre(valeur: unknown): number | null {
  if (typeof valeur === "number") return Number.isFinite(valeur) ? valeur : null;
  const texte = String(valeur ?? "").trim().replace(/\s/g, "").replace(",", ".");
  if (!texte) return null;
  const nombre = Number(texte);
  return Number.isFinite(nombre) ? nombre : null;
}

const texteKg = (valeur: number) => `${arrondi2(valeur).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} kg`;

export function calculerQuantites(
  ligne: ProduitDuCode,
  autres: ProduitDuCode[],
  demande: DemandeQuantite
): { ok: true; plan: PlanQuantite } | { ok: false; message: string } {
  const saisi = lireNombre(demande.total);
  if (saisi === null || arrondi2(saisi) <= 0) return { ok: false, message: "Ecris la quantite de vrac en kg (plus grande que 0)." };
  const total = arrondi2(saisi);
  if (total > QUANTITE_VRAC_MAX) return { ok: false, message: "Cette quantite est trop grande." };

  const changements: PlanQuantite["changements"] = [];
  const regroupes: string[] = [];
  let kgAutres = 0;

  for (const autre of autres) {
    const choix = demande.autres?.[autre.ligneId];
    const etaitRegroupe = estRegroupe(autre);
    const regroupe = choix ? choix.regroupe : etaitRegroupe;
    const cartonsSaisis = choix?.cartons;
    const cartons = cartonsSaisis === undefined || cartonsSaisis === null ? autre.cartons : cartonsSaisis;
    if (cartonsSaisis !== undefined && cartonsSaisis !== null && !(Number.isInteger(cartonsSaisis) && cartonsSaisis >= 0)) {
      return { ok: false, message: `${autre.produit} : ecris un nombre entier de cartons.` };
    }

    // la part notee au regroupement reste la bonne tant que ses cartons ne changent pas ; sinon elle se calcule sur les cartons
    const partGardee = etaitRegroupe && autre.part !== null && autre.part !== undefined && cartons === autre.cartons ? autre.part : null;

    let vrac = autre.vrac;
    let part: number | null | undefined;
    if (regroupe) {
      const kg = partGardee ?? kgDesCartons(autre, cartons);
      if (kg === null) {
        return {
          ok: false,
          message: `${autre.produit} : sans cartons prevus, contenance et pieces par carton (fiche article), impossible de le regrouper.`,
        };
      }
      kgAutres += kg;
      regroupes.push(`${autre.produit} ${texteKg(kg)}`);
      vrac = 0;
      part = kg;
    } else if (etaitRegroupe) {
      // on lui rend son propre vrac (sa part notee, sinon d'apres ses cartons)
      const kg = partGardee ?? kgDesCartons(autre, cartons);
      if (kg === null || kg <= 0) {
        return { ok: false, message: `${autre.produit} : impossible de calculer son vrac (cartons, contenance ou pieces par carton manquants).` };
      }
      vrac = kg;
      part = null;
    }
    // un produit non regroupe qui garde son vrac ne change pas, quels que soient les cartons saisis
    const cartonsApres = regroupe || etaitRegroupe ? cartons : autre.cartons;
    if (vrac !== autre.vrac || cartonsApres !== autre.cartons) {
      changements.push({
        avant: { ligneId: autre.ligneId, produit: autre.produit, vrac: autre.vrac, cartons: autre.cartons },
        apres: { ligneId: autre.ligneId, produit: autre.produit, vrac, cartons: cartonsApres, part },
      });
    }
  }

  kgAutres = arrondi2(kgAutres);
  const kgLigne = arrondi2(total - kgAutres);
  if (kgLigne < 0) {
    return {
      ok: false,
      message: `Les produits regroupes prennent deja ${texteKg(kgAutres)} (${regroupes.join(", ")}) : ecris au moins ${texteKg(kgAutres)}, ou baisse leurs cartons.`,
    };
  }

  // Cartons de la ligne modifiee, comme au Dispatch (vrac / contenance / pieces par carton, arrondi au carton superieur)
  let cartonsLigne: number | null;
  if (kgParCartonDe(ligne) !== null) {
    cartonsLigne = computeQtCarton(kgLigne, ligne.contenance, ligne.piecesParCarton) ?? 0;
  } else if (regroupes.length === 0 && autres.every((autre) => !estRegroupe(autre)) && ligne.cartons !== null && Number(ligne.vrac ?? 0) > 0) {
    // sans contenance / pieces par carton dans la fiche article : au prorata des cartons d'avant
    cartonsLigne = Math.round((Number(ligne.cartons) * total) / Number(ligne.vrac));
  } else {
    return {
      ok: false,
      message: `${ligne.produit} : la contenance ou les pieces par carton manquent dans la fiche article, les cartons ne peuvent pas etre calcules.`,
    };
  }

  // la ligne modifiee note sa propre part tant qu'elle fabrique pour d'autres produits ; sinon la part disparait
  const part = regroupes.length > 0 ? kgLigne : null;
  const partChange = part !== (ligne.part ?? null) && (regroupes.length > 0 || (ligne.part ?? null) !== null);
  if (total !== ligne.vrac || cartonsLigne !== ligne.cartons || (changements.length > 0 && partChange)) {
    changements.unshift({
      avant: { ligneId: ligne.ligneId, produit: ligne.produit, vrac: ligne.vrac, cartons: ligne.cartons },
      apres: { ligneId: ligne.ligneId, produit: ligne.produit, vrac: total, cartons: cartonsLigne, part },
    });
  }

  return { ok: true, plan: { changements, kgAutres, kgLigne, cartonsLigne } };
}
