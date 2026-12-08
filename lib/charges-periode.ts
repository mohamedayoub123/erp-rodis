// Charges de l'usine (Cout > Charges mensuelles) sur la periode d'un rapport : energie, salaires et depenses.
// Les charges sont saisies par mois : un mois couvert en partie compte au prorata des jours. Un mois pas saisi n'est jamais estime.
// Fichier sans acces a la base.

import { NUMERIC_FIELDS, type FieldKey } from "@/app/charges/fields";
import { libelleMois } from "@/lib/cout-eau";

export type LigneCharges = { annee: number; mois: number } & Partial<Record<FieldKey, number | string | null>>;
export type LignePrixCarburant = {
  annee: number;
  mois: number;
  prix_gaz: number | string | null;
  prix_essence: number | string | null;
  prix_gasoil: number | string | null;
};

// litresSansPrix : litres d'un mois sans prix du litre (page "Tarifs"), absents du cout
export type Carburant = { litres: number; cout: number; litresSansPrix: number };

export type ChargesPeriode = {
  gaz: Carburant;
  gasoil: Carburant & { litresPlastique: number; litresCosmetique: number; coutPlastique: number; coutCosmetique: number };
  essence: Carburant;
  // Factures en FCFA, saisies telles quelles
  electricite: { plastique: number; cosmetique: number };
  embauches: number;
  // total = "Salaire journaliers Global" (le total), cosmetique = la part cosmetique
  journaliers: { total: number; cosmetique: number };
  cadres: number;
  depenses: number;
  // Cases remplies au moins un mois : une case jamais remplie s'affiche "-", pas 0
  champsRemplis: FieldKey[];
  moisSaisis: string[];
  moisNonSaisis: string[];
  // Mois couverts en partie : "Decembre 2026 : 8 jours sur 31"
  moisPartiels: string[];
  casesVides: string[];
  erreur: string | null;
};

export function chargesVides(erreur: string | null = null): ChargesPeriode {
  const carburant = () => ({ litres: 0, cout: 0, litresSansPrix: 0 });
  return {
    gaz: carburant(),
    gasoil: { ...carburant(), litresPlastique: 0, litresCosmetique: 0, coutPlastique: 0, coutCosmetique: 0 },
    essence: carburant(),
    electricite: { plastique: 0, cosmetique: 0 },
    embauches: 0,
    journaliers: { total: 0, cosmetique: 0 },
    cadres: 0,
    depenses: 0,
    champsRemplis: [],
    moisSaisis: [],
    moisNonSaisis: [],
    moisPartiels: [],
    casesVides: [],
    erreur,
  };
}

// Les mois touches par la periode, avec le nombre de jours couverts (dates "AAAA-MM-JJ")
export function moisDeLaPeriode(dateDebut: string, dateFin: string) {
  const resultat: { annee: number; mois: number; jours: number; joursDuMois: number }[] = [];
  let annee = Number(dateDebut.slice(0, 4));
  let mois = Number(dateDebut.slice(5, 7));
  while (`${annee}-${String(mois).padStart(2, "0")}` <= dateFin.slice(0, 7)) {
    const joursDuMois = new Date(Date.UTC(annee, mois, 0)).getUTCDate();
    const cle = `${annee}-${String(mois).padStart(2, "0")}`;
    const premier = cle === dateDebut.slice(0, 7) ? Number(dateDebut.slice(8, 10)) : 1;
    const dernier = cle === dateFin.slice(0, 7) ? Number(dateFin.slice(8, 10)) : joursDuMois;
    const jours = Math.min(dernier, joursDuMois) - premier + 1;
    if (jours > 0) resultat.push({ annee, mois, jours, joursDuMois });
    mois += 1;
    if (mois > 12) {
      mois = 1;
      annee += 1;
    }
  }
  return resultat;
}

const nombre = (valeur: number | string | null | undefined) => (valeur === null || valeur === undefined ? null : Number(valeur));

export function calculerCharges(
  dateDebut: string,
  dateFin: string,
  charges: LigneCharges[],
  prix: LignePrixCarburant[]
): ChargesPeriode {
  const total = chargesVides();
  const cle = (l: { annee: number; mois: number }) => `${l.annee}-${l.mois}`;
  const chargesParMois = new Map(charges.map((l) => [cle(l), l]));
  const prixParMois = new Map(prix.map((l) => [cle(l), l]));

  for (const periode of moisDeLaPeriode(dateDebut, dateFin)) {
    const libelle = libelleMois(periode.annee, periode.mois);
    const ligne = chargesParMois.get(cle(periode));
    if (!ligne) {
      total.moisNonSaisis.push(libelle);
      continue;
    }
    total.moisSaisis.push(libelle);
    if (periode.jours < periode.joursDuMois) total.moisPartiels.push(`${libelle} : ${periode.jours} jours sur ${periode.joursDuMois}`);

    for (const champ of NUMERIC_FIELDS) {
      if (nombre(ligne[champ.key]) !== null && !total.champsRemplis.includes(champ.key)) total.champsRemplis.push(champ.key);
    }
    const vides = NUMERIC_FIELDS.filter((champ) => nombre(ligne[champ.key]) === null).map((champ) => champ.label);
    if (vides.length > 0) total.casesVides.push(`${libelle} : ${vides.join(", ")}`);

    const part = periode.jours / periode.joursDuMois;
    const valeur = (champ: FieldKey) => (nombre(ligne[champ]) ?? 0) * part;
    const tarif = prixParMois.get(cle(periode));
    const ajouter = (carburant: Carburant, litres: number, prixLitre: number | null) => {
      carburant.litres += litres;
      if (prixLitre === null) carburant.litresSansPrix += litres;
      else carburant.cout += litres * prixLitre;
    };

    ajouter(total.gaz, valeur("gaz"), nombre(tarif?.prix_gaz));
    ajouter(total.essence, valeur("essence"), nombre(tarif?.prix_essence));
    ajouter(total.gasoil, valeur("gasoil_plastique") + valeur("gasoil_cosmetique"), nombre(tarif?.prix_gasoil));
    total.gasoil.litresPlastique += valeur("gasoil_plastique");
    total.gasoil.litresCosmetique += valeur("gasoil_cosmetique");
    total.gasoil.coutPlastique += valeur("gasoil_plastique") * (nombre(tarif?.prix_gasoil) ?? 0);
    total.gasoil.coutCosmetique += valeur("gasoil_cosmetique") * (nombre(tarif?.prix_gasoil) ?? 0);

    total.electricite.plastique += valeur("electricite_plastique");
    total.electricite.cosmetique += valeur("electricite_cosmetique");
    total.embauches += valeur("salaire_embauche");
    total.journaliers.cosmetique += valeur("salaire_journalier_cosmetique");
    // "Global" vide : seule la part cosmetique est connue
    total.journaliers.total +=
      nombre(ligne.salaire_journalier_global) === null ? valeur("salaire_journalier_cosmetique") : valeur("salaire_journalier_global");
    total.cadres += valeur("salaire_cadre");
    total.depenses += valeur("depense_usine");
  }
  return total;
}
