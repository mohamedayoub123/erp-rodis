// Resume des couts du rapport "Eau / Base / MP par type" : les totaux de la periode, sans le detail.
// Fichier sans acces a la base : utilise par la page, l'action ET le tableau du resume.

import { repartir, type Pourcentages, type Repartition } from "@/lib/composition-vrac";
import { estPlastique, type PoidsPrix } from "@/lib/conditionnement-poids-prix";
import type { Carburant, ChargesPeriode } from "@/lib/charges-periode";
import type { FieldKey } from "@/app/charges/fields";

// Prix d'1 kg de base (FCFA), saisi sur le resume (la cle garde aussi l'ancien prix du kg de MP, qui ne sert plus : voir Prix100Kg).
// Gardes dans la meme table de reglages que les pourcentages.
export const CLE_PRIX_BASE_MP = "resume_prix_kg";
export type PosteAuKg = "base" | "mp";
export type PrixBaseMp = Record<PosteAuKg, number | null>;

export function prixBaseMpDesReglages(donnees: Record<string, unknown>): PrixBaseMp {
  const brut = donnees[CLE_PRIX_BASE_MP] as Partial<Record<PosteAuKg, unknown>> | undefined;
  const lire = (valeur: unknown) => (typeof valeur === "number" && Number.isFinite(valeur) && valeur >= 0 ? valeur : null);
  return { base: lire(brut?.base), mp: lire(brut?.mp) };
}

// Prix 100 kg de chaque type de produit (FCFA), saisi dans le tableau Eau / Base / MP par type : ce que coute la MP pour faire 100 kg de
// vrac de ce type (l'eau et la base ne comptent pas, elles ont leur prix a part). Meme table de reglages que les pourcentages.
export const CLE_PRIX_100KG = "composition_prix_100kg";
export type Prix100Kg = Record<string, number>;

export function prix100DesReglages(donnees: Record<string, unknown>): Prix100Kg {
  const brut = donnees[CLE_PRIX_100KG];
  const resultat: Prix100Kg = {};
  if (!brut || typeof brut !== "object") return resultat;
  for (const [cle, valeur] of Object.entries(brut as Record<string, unknown>)) {
    if (typeof valeur === "number" && Number.isFinite(valeur) && valeur >= 0) resultat[cle] = valeur;
  }
  return resultat;
}

// Prix d'1 kg de MP d'un type = Prix 100 kg / % MP (80 000 pour 16 % de MP : 80 000 / 16 = 5 000 le kg) ; cout de la MP du type =
// kg de MP x ce prix. Type sans MP (0 %) : rien a payer, cout 0. Prix pas encore saisi : null, rien n'est invente.
export function prixMpDuType(repartition: Repartition | null, prix100: number | null | undefined): { prixKg: number | null; cout: number | null } {
  if (!repartition) return { prixKg: null, cout: null };
  if (!(repartition.mpPct > 0)) return { prixKg: null, cout: 0 };
  if (prix100 === null || prix100 === undefined || !Number.isFinite(prix100)) return { prixKg: null, cout: null };
  const prixKg = prix100 / repartition.mpPct;
  return { prixKg, cout: repartition.mpKg * prixKg };
}

// Cout de la MP de toute la periode : somme des types qui ont leur Prix 100 kg. cout = null quand de la MP a payer n'a aucun prix.
// kgChiffres = kg de MP couverts par un prix ; typesSansPrix = types qui ont de la MP sur la periode mais pas de Prix 100 kg.
export type CoutMp = { cout: number | null; kgChiffres: number; typesSansPrix: string[] };
export const SANS_COUT_MP: CoutMp = { cout: null, kgChiffres: 0, typesSansPrix: [] };

export function coutMpDesTypes(lignes: { cle: string; libelle: string; kg: number; pourcentages: Pourcentages }[], prix100: Prix100Kg): CoutMp {
  let cout = 0;
  let kgChiffres = 0;
  const typesSansPrix: string[] = [];
  for (const ligne of lignes) {
    const repartition = repartir(ligne.kg, ligne.pourcentages);
    if (!repartition || !(repartition.mpKg > 1e-9)) continue;
    const { cout: coutDuType } = prixMpDuType(repartition, prix100[ligne.cle]);
    if (coutDuType === null) {
      typesSansPrix.push(ligne.libelle);
      continue;
    }
    cout += coutDuType;
    kgChiffres += repartition.mpKg;
  }
  return { cout: kgChiffres > 0 || typesSansPrix.length === 0 ? cout : null, kgChiffres, typesSansPrix };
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

export type GroupeResume = "matieres" | "energie" | "salaires";

export const GROUPES_RESUME: { cle: GroupeResume; titre: string }[] = [
  { cle: "matieres", titre: "Matières et conditionnement" },
  { cle: "energie", titre: "Énergie" },
  { cle: "salaires", titre: "Salaires et dépenses" },
];

export type LigneResume = {
  cle: string;
  groupe: GroupeResume;
  poste: string;
  // null : pas de quantite (montant saisi en FCFA) ou calcul impossible
  quantite: number | null;
  unite: string;
  // Precision sous la consommation (poids de matiere, parts plastique / cosmetique)
  detail?: string;
  prix: number | null;
  cout: number | null;
};

export type DonneesResume = {
  vrac: TotauxVrac;
  prixLitre: number | null;
  prixBase: number | null;
  // Le prix de la MP ne se tape plus : il vient du Prix 100 kg de chaque type (coutMpDesTypes)
  coutMp: CoutMp;
  // null si les articles de conditionnement n'ont pas pu etre calcules
  conditionnement: { plastique: TotalFamille; cosmetique: TotalFamille } | null;
  cartonsSansFormule: number;
  // null sans le droit de voir les charges de l'usine : les lignes energie et salaires ne sont pas affichees
  charges: ChargesPeriode | null;
  voirPrix: boolean;
};

const entier = (valeur: number) => valeur.toLocaleString("fr-FR", { maximumFractionDigits: 0 });

// Les lignes du resume : les memes a l'ecran et dans le PDF
export function lignesDuResume({ vrac, prixLitre, prixBase, coutMp, conditionnement, charges }: DonneesResume): LigneResume[] {
  const fois = (quantite: number, prix: number | null) => (prix === null ? null : quantite * prix);
  const plastique = conditionnement?.plastique ?? null;
  const cosmetique = conditionnement?.cosmetique ?? null;
  // Aucune piece sur la periode : le cout est 0, pas "inconnu"
  const coutFamille = (famille: TotalFamille | null) => (famille === null ? null : famille.pieces === 0 ? 0 : famille.cout);

  const lignes: LigneResume[] = [
    { cle: "eau", groupe: "matieres", poste: "Eau", quantite: vrac.eauKg, unite: "litres", prix: prixLitre, cout: fois(vrac.eauKg, prixLitre) },
    { cle: "base", groupe: "matieres", poste: "Base", quantite: vrac.baseKg, unite: "kg", prix: prixBase, cout: fois(vrac.baseKg, prixBase) },
    {
      cle: "mp",
      groupe: "matieres",
      poste: "MP",
      quantite: vrac.mpKg,
      unite: "kg",
      // Prix moyen du kg, sur les kg de MP qui ont un prix
      prix: coutMp.cout !== null && coutMp.kgChiffres > 0 ? coutMp.cout / coutMp.kgChiffres : null,
      cout: coutMp.cout,
    },
    {
      cle: "plastique",
      groupe: "matieres",
      poste: "Articles de conditionnement plastique",
      quantite: plastique?.pieces ?? null,
      unite: "pièces",
      detail: plastique && plastique.kg > 0 ? `${entier(plastique.kg)} kg de matière` : undefined,
      prix: null,
      cout: coutFamille(plastique),
    },
    {
      cle: "cosmetique",
      groupe: "matieres",
      poste: "Articles de conditionnement cosmétique",
      quantite: cosmetique?.pieces ?? null,
      unite: "pièces",
      prix: null,
      cout: coutFamille(cosmetique),
    },
  ];
  if (!charges) return lignes;

  // Les totaux seulement : le detail est plus bas sur la page (detailDesCharges)
  const [energie, salaires] = detailDesCharges(charges);
  const montant = (cle: string, groupe: GroupeResume, poste: string, cout: number | null): LigneResume => ({
    cle,
    groupe,
    poste,
    quantite: null,
    unite: "",
    prix: null,
    cout,
  });
  return [
    ...lignes,
    montant("energie", "energie", "Énergie", energie.total),
    montant("salaires", "salaires", "Salaires", salaires.total),
    montant("depenses", "salaires", "Dépenses usine", charges.champsRemplis.includes("depense_usine") ? charges.depenses : null),
  ];
}

export type LigneDetail = {
  cle: string;
  poste: string;
  precision?: string;
  litres: number | null;
  prix: number | null;
  cout: number | null;
};

// Le detail de l'energie et des salaires : en bas de la page et dans le PDF. Leurs totaux sont les lignes du resume.
export function detailDesCharges(charges: ChargesPeriode) {
  // Case jamais remplie sur la periode : inconnu ("-"), pas 0
  const rempli = (...champs: FieldKey[]) => champs.some((champ) => charges.champsRemplis.includes(champ));
  const montant = (cle: string, poste: string, champs: FieldKey[], valeur: number, precision?: string): LigneDetail => ({
    cle,
    poste,
    precision: rempli(...champs) ? precision : undefined,
    litres: null,
    prix: null,
    cout: rempli(...champs) ? valeur : null,
  });
  const carburant = (cle: string, poste: string, champ: FieldKey, c: Carburant, litres = c.litres, cout = c.cout): LigneDetail => ({
    cle,
    poste,
    litres: rempli(champ) ? litres : null,
    // Prix moyen quand la periode a plusieurs tarifs
    prix: rempli(champ) && c.litres - c.litresSansPrix > 0 ? c.cout / (c.litres - c.litresSansPrix) : null,
    cout: rempli(champ) && (litres === 0 || c.litres > c.litresSansPrix) ? cout : null,
  });
  const { gaz, gasoil, essence, electricite, journaliers } = charges;
  const groupe = (cle: "energie" | "salaires", titre: string, lignes: LigneDetail[]) => ({
    cle,
    titre,
    lignes,
    total: lignes.some((l) => l.cout !== null) ? lignes.reduce((somme, l) => somme + (l.cout ?? 0), 0) : null,
  });

  return [
    groupe("energie", "Énergie", [
      montant("electricite_plastique", "Électricité plastique", ["electricite_plastique"], electricite.plastique),
      montant("electricite_cosmetique", "Électricité cosmétique", ["electricite_cosmetique"], electricite.cosmetique),
      carburant("gasoil_plastique", "Gasoil plastique", "gasoil_plastique", gasoil, gasoil.litresPlastique, gasoil.coutPlastique),
      carburant("gasoil_cosmetique", "Gasoil cosmétique", "gasoil_cosmetique", gasoil, gasoil.litresCosmetique, gasoil.coutCosmetique),
      carburant("gaz", "Gaz", "gaz", gaz),
      carburant("essence", "Essence", "essence", essence),
    ]),
    groupe("salaires", "Salaires", [
      montant("embauches", "Salaires embauchés", ["salaire_embauche"], charges.embauches),
      montant(
        "journaliers",
        "Salaires journaliers",
        ["salaire_journalier_global", "salaire_journalier_cosmetique"],
        journaliers.total,
        `dont cosmétique ${entier(journaliers.cosmetique)} FCFA`
      ),
      montant("cadres", "Salaires cadres", ["salaire_cadre"], charges.cadres),
    ]),
  ];
}

export function totalDuResume(lignes: LigneResume[]): number | null {
  return lignes.some((l) => l.cout !== null) ? lignes.reduce((somme, l) => somme + (l.cout ?? 0), 0) : null;
}

// Les lignes rangees par groupe, avec le sous-total de chacun
export function groupesDuResume(lignes: LigneResume[]) {
  return GROUPES_RESUME.map((groupe) => {
    const liste = lignes.filter((l) => l.groupe === groupe.cle);
    return { ...groupe, lignes: liste, total: totalDuResume(liste) };
  }).filter((groupe) => groupe.lignes.length > 0);
}

// Tout ce qui manque au total, en clair
export function manquesDuResume({ vrac, prixLitre, prixBase, coutMp, conditionnement, cartonsSansFormule, charges, voirPrix }: DonneesResume): string[] {
  const manques: string[] = [];
  if (vrac.sansPctKg > 0) manques.push(`${entier(vrac.sansPctKg)} kg de vrac sans pourcentage : ni dans l'eau, ni dans la base, ni dans la MP`);
  if (voirPrix) {
    if (prixLitre === null && vrac.eauKg > 0) manques.push("le prix de l'eau");
    if (prixBase === null && vrac.baseKg > 0) manques.push("le prix d'1 kg de base");
    if (coutMp.typesSansPrix.length > 0) manques.push(`le Prix 100 kg de la MP de : ${coutMp.typesSansPrix.join(", ")}`);
    if (conditionnement && conditionnement.plastique.piecesSansCout > 0) {
      manques.push(`${entier(conditionnement.plastique.piecesSansCout)} pièces plastique sans poids ou sans prix du kg (tableau du conditionnement)`);
    }
    if (conditionnement && conditionnement.cosmetique.piecesSansCout > 0) {
      manques.push(`${entier(conditionnement.cosmetique.piecesSansCout)} pièces cosmétique sans prix (tableau du conditionnement)`);
    }
  }
  if (cartonsSansFormule > 0) manques.push(`${entier(cartonsSansFormule)} cartons sans Recette Conditionnement : leurs articles ne sont pas comptés`);
  if (!conditionnement) manques.push("les articles de conditionnement (calcul impossible, recharge la page)");
  if (charges) {
    if (charges.erreur) manques.push(`les charges de l'usine (lecture impossible : ${charges.erreur})`);
    if (charges.moisNonSaisis.length > 0) {
      manques.push(`énergie, salaires et dépenses de ${charges.moisNonSaisis.join(", ")} : pas encore saisis dans Charges mensuelles`);
    }
    for (const [nom, c] of [["gaz", charges.gaz], ["gasoil", charges.gasoil], ["essence", charges.essence]] as const) {
      if (c.litresSansPrix > 0) manques.push(`${entier(c.litresSansPrix)} litres de ${nom} sans prix du litre (page Tarifs)`);
    }
    for (const vide of charges.casesVides) manques.push(`case vide dans Charges mensuelles - ${vide}`);
  }
  return manques;
}

// Ce qu'il faut savoir pour bien lire les chiffres (rien ne manque)
export function notesDuResume({ charges }: DonneesResume): string[] {
  if (!charges || charges.moisSaisis.length === 0) return [];
  const notes: string[] = [];
  if (charges.moisPartiels.length > 0) {
    notes.push(`Charges au prorata des jours pour un mois couvert en partie (${charges.moisPartiels.join(" ; ")}).`);
  }
  notes.push("L'électricité de l'osmose, comptée dans le prix du litre d'eau, est aussi dans la facture d'électricité.");
  return notes;
}
