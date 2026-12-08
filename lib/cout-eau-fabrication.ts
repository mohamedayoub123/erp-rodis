import { comparerTypes, type TypeVrac } from "@/lib/composition-vrac";

// Eau utilisee dans le mois, calculee AUTOMATIQUEMENT a partir des quantites du
// Rapport Test labo du mois (quantites commandees PD des preparations passees au
// Test labo, en kg - pas les quantites reellement fabriquees) :
//   litres d'eau = kg de chaque preparation x le % eau de son TYPE de produit
// Les % eau par type se remplissent sur la page Production > Rapport > "Eau /
// Base / MP par type" (lib/composition-vrac.ts). Tant qu'un type n'est pas rempli,
// il garde l'ancien calcul : 0 % pour SAVON, HUILE, SERUM et TALC, sinon le
// pourcentage de secours (60 %, ou celui saisi dans "Prix des consommables").

// Pourcentage d'eau de secours par defaut : modifiable mois par mois dans "Prix des consommables".
export const POURCENTAGE_EAU = 60;

// Familles de produits qui n'utilisent pas d'eau (cle = nom normalise).
export const FAMILLES_SANS_EAU = ["savon", "huile", "serum", "talc"] as const;
export type FamilleSansEau = (typeof FAMILLES_SANS_EAU)[number];

function normaliser(texte: string | null | undefined): string {
  return String(texte ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase();
}

// Famille "sans eau" d'une ligne de programme : le type de l'article quand il
// est renseigne, sinon le debut du nom du produit (SAVON ..., HUILE ...) - meme
// repere que le Tableau de commande. null = produit avec eau.
export function familleSansEau(
  typeArticle: string | null | undefined,
  produit: string | null | undefined
): FamilleSansEau | null {
  const type = normaliser(typeArticle);
  const nom = normaliser(produit);
  for (const famille of FAMILLES_SANS_EAU) {
    if (type === famille) return famille;
  }
  for (const famille of FAMILLES_SANS_EAU) {
    if (nom === famille || nom.startsWith(`${famille} `)) return famille;
  }
  return null;
}

// Une preparation du Test labo : "quantite" en kg pour l'eau, en cartons pour les cartons
export type PreparationEau = {
  quantite: number;
  type: TypeVrac;
  // % eau du type sur la page "Eau / Base / MP par type" ; null = type pas encore rempli
  pourcentageSaisi: number | null;
  // Ancienne regle (produit sans eau), utilisee seulement quand le type n'est pas rempli
  famille: FamilleSansEau | null;
};

function pourcentageApplique(preparation: PreparationEau, secours: number): number {
  return preparation.pourcentageSaisi ?? (preparation.famille ? 0 : secours);
}

export type EauParType = TypeVrac & {
  kg: number;
  litres: number;
  // % eau applique aux kg de ce type
  pourcentage: number;
  // Faux tant que le type n'est pas rempli sur la page "Eau / Base / MP par type"
  saisi: boolean;
};

export type EauDuMois = {
  // Tout le vrac du mois (kg)
  kgTotal: number;
  // Part comptee a 0 % d'eau
  kgSansEau: number;
  kgAvecEau: number;
  // % eau moyen des kg avec eau (null s'il n'y en a pas)
  pourcentageMoyen: number | null;
  // % utilise pour les types pas encore remplis
  pourcentageSecours: number;
  // Kg des types pas encore remplis
  kgNonRemplis: number;
  types: EauParType[];
  litres: number;
  // Nombre de preparations comptees
  nombreEntrees: number;
};

// Electricite du mois, calculee a partir des litres d'eau : la machine produit
// "debit" litres par heure et consomme "puissance" kW quand elle tourne.
//   heures de marche = litres / debit      kWh = heures x puissance
// Le debit de l'osmose est FIXE (9000 litres par heure, rien a saisir) ; les kW de
// chaque ligne sont ceux SAISIS dans "Prix des consommables" (aucune valeur par
// defaut). Exemple : 30 kW -> 9000 L = 30 kWh, 18000 L = 60 kWh.
export const DEBIT_OSMOSE_LITRES_HEURE = 9000;

export type ElectriciteLigneDuMois = {
  litres: number;
  debitLitresHeure: number;
  puissanceKw: number;
  heures: number;
  kwh: number;
};

export function calculerElectricite(
  litres: number,
  debitLitresHeure: number | null,
  puissanceKw: number | null
): ElectriciteLigneDuMois | null {
  if (!debitLitresHeure || debitLitresHeure <= 0 || puissanceKw === null) return null;
  const heures = litres / debitLitresHeure;
  return { litres, debitLitresHeure, puissanceKw, heures, kwh: heures * puissanceKw };
}

// Les litres du mois ne sont pas connus ligne par ligne : tant que la part de
// chaque ligne n'est pas saisie, l'eau est repartie a parts egales entre la
// Ligne 1 et la Ligne 2 (avec les memes kW sur les deux lignes, le total est
// identique quelle que soit la repartition).
export const PART_EAU_PAR_LIGNE = 0.5;

export type ElectriciteDuMois = {
  ligne1: ElectriciteLigneDuMois | null;
  ligne2: ElectriciteLigneDuMois | null;
  litres: number;
  heures: number;
  kwh: number;
};

export function calculerElectriciteDuMois(
  litres: number,
  ligne1: { puissanceKw: number | null },
  ligne2: { puissanceKw: number | null }
): ElectriciteDuMois {
  const part = litres * PART_EAU_PAR_LIGNE;
  const l1 = calculerElectricite(part, DEBIT_OSMOSE_LITRES_HEURE, ligne1.puissanceKw);
  const l2 = calculerElectricite(part, DEBIT_OSMOSE_LITRES_HEURE, ligne2.puissanceKw);
  return {
    ligne1: l1,
    ligne2: l2,
    litres,
    heures: (l1?.heures ?? 0) + (l2?.heures ?? 0),
    kwh: (l1?.kwh ?? 0) + (l2?.kwh ?? 0),
  };
}

function comptees(preparations: PreparationEau[]): PreparationEau[] {
  return preparations.filter((p) => Number.isFinite(p.quantite) && p.quantite > 0);
}

export function calculerEauDuMois(preparations: PreparationEau[], pourcentageSecours: number = POURCENTAGE_EAU): EauDuMois {
  const parType = new Map<string, EauParType>();
  let kgTotal = 0;
  let kgSansEau = 0;
  let kgNonRemplis = 0;
  let litres = 0;

  for (const preparation of comptees(preparations)) {
    const pourcentage = pourcentageApplique(preparation, pourcentageSecours);
    const sesLitres = (preparation.quantite * pourcentage) / 100;
    kgTotal += preparation.quantite;
    litres += sesLitres;
    if (pourcentage === 0) kgSansEau += preparation.quantite;
    if (preparation.pourcentageSaisi === null) kgNonRemplis += preparation.quantite;

    const ligne = parType.get(preparation.type.cle) ?? {
      ...preparation.type,
      kg: 0,
      litres: 0,
      pourcentage: 0,
      saisi: preparation.pourcentageSaisi !== null,
    };
    ligne.kg += preparation.quantite;
    ligne.litres += sesLitres;
    ligne.pourcentage = (ligne.litres / ligne.kg) * 100;
    parType.set(preparation.type.cle, ligne);
  }

  const kgAvecEau = kgTotal - kgSansEau;
  return {
    kgTotal,
    kgSansEau,
    kgAvecEau,
    pourcentageMoyen: kgAvecEau > 0 ? (litres / kgAvecEau) * 100 : null,
    pourcentageSecours,
    kgNonRemplis,
    types: [...parType.values()].sort(comparerTypes),
    litres,
    nombreEntrees: comptees(preparations).length,
  };
}

// Cartons du mois (quantites commandees PD des preparations du Rapport Test labo), tous
// types confondus, avec la part des produits comptes a 0 % d'eau : ils sont comptes aussi.
export type CartonsDuMois = {
  total: number;
  sansEau: number;
  sansEauParType: (TypeVrac & { cartons: number })[];
  nombreEntrees: number;
};

export function calculerCartonsDuMois(preparations: PreparationEau[], pourcentageSecours: number = POURCENTAGE_EAU): CartonsDuMois {
  const parType = new Map<string, TypeVrac & { cartons: number }>();
  let total = 0;
  let sansEau = 0;

  for (const preparation of comptees(preparations)) {
    total += preparation.quantite;
    if (pourcentageApplique(preparation, pourcentageSecours) !== 0) continue;
    sansEau += preparation.quantite;
    const ligne = parType.get(preparation.type.cle) ?? { ...preparation.type, cartons: 0 };
    ligne.cartons += preparation.quantite;
    parType.set(preparation.type.cle, ligne);
  }

  return { total, sansEau, sansEauParType: [...parType.values()].sort(comparerTypes), nombreEntrees: comptees(preparations).length };
}

// Cout de l'electricite du mois = kWh de chaque ligne x prix du kWh de cette ligne
// (null tant qu'aucune ligne n'a a la fois ses kWh et son prix).
export function coutElectriciteDuMois(
  electricite: ElectriciteDuMois,
  prixKwhLigne1: number | null,
  prixKwhLigne2: number | null
): number | null {
  const couts = [
    electricite.ligne1 && prixKwhLigne1 !== null ? electricite.ligne1.kwh * prixKwhLigne1 : null,
    electricite.ligne2 && prixKwhLigne2 !== null ? electricite.ligne2.kwh * prixKwhLigne2 : null,
  ];
  return couts.some((c) => c !== null) ? couts.reduce<number>((somme, c) => somme + (c ?? 0), 0) : null;
}

// Cout d'UN litre d'eau = (cout des consommables + cout de l'electricite) / litres
// du mois (null si aucun litre).
export function coutDuLitre(coutConsommables: number, coutElectricite: number | null, litres: number): number | null {
  if (!(litres > 0)) return null;
  return (coutConsommables + (coutElectricite ?? 0)) / litres;
}
