// Tout le rapport "Eau / Base / MP par type" dans UN SEUL classeur Excel, un onglet par tableau : Resume, Energie et salaires,
// Vrac par type, Plastique, Cosmetique. Les totaux et les couts sont des formules (changer un prix ou un % dans Excel recalcule
// le resume), avec le resultat deja inscrit. Memes chiffres que l'ecran et le PDF. Fichier sans acces a la base ni au navigateur.

import ExcelJS from "exceljs";
import { repartir, type Pourcentages } from "@/lib/composition-vrac";
import { estPlastique, type PoidsPrix } from "@/lib/conditionnement-poids-prix";
import { detailDesCharges, lignesDuResume, manquesDuResume, prixMpDuType, totalDuResume, type DonneesResume } from "@/lib/resume-couts";

export type DonneesCoutProduction = {
  periode: string;
  donnees: DonneesResume;
  // prix100 : Prix 100 kg enregistre du type (FCFA), absent sans le droit "voir les prix"
  types: { libelle: string; kg: number; pourcentages: Pourcentages; prix100?: number | null }[];
  // null : les articles de conditionnement n'ont pas pu etre calcules
  conditionnement: { cle: string; libelle: string; quantite: number }[] | null;
  poidsPrix: PoidsPrix;
};

const ENTIER = "#,##0";
const DECIMAL = "#,##0.00";
const POURCENT = "0.0%";
// Ligne des titres de colonnes ; les donnees commencent juste en dessous
const LIGNE_TITRES = 4;
const PREMIERE = LIGNE_TITRES + 1;

const BLEU = "FF0B3B5C";
const BLEU_CLAIR = "FFE8F1FA";
const TRAIT: Partial<ExcelJS.Border> = { style: "thin", color: { argb: "FFCBD5E1" } };

type Valeur = string | number | null | { formula: string; result: number | string };
// Une case : sa valeur et, pour un nombre, son format
type Case = [Valeur, string?];

const formule = (formula: string, result: number | string) => ({ formula, result });

function ecrire(feuille: ExcelJS.Worksheet, numero: number, cases: Case[], style: "donnee" | "groupe" | "total" = "donnee") {
  const ligne = feuille.getRow(numero);
  cases.forEach(([valeur, format], index) => {
    const cellule = ligne.getCell(index + 1);
    if (valeur !== null && valeur !== "") cellule.value = valeur;
    if (format) cellule.numFmt = format;
    cellule.font = { name: "Arial", size: 10, bold: style !== "donnee", color: { argb: style === "total" ? "FFFFFFFF" : "FF0F172A" } };
    cellule.border = { top: TRAIT, bottom: TRAIT, left: TRAIT, right: TRAIT };
    if (style !== "donnee") cellule.fill = { type: "pattern", pattern: "solid", fgColor: { argb: style === "total" ? BLEU : BLEU_CLAIR } };
  });
}

function preparer(feuille: ExcelJS.Worksheet, titre: string, periode: string, colonnes: { titre: string; largeur: number }[]) {
  feuille.getCell("A1").value = titre;
  feuille.getCell("A1").font = { name: "Arial", size: 15, bold: true, color: { argb: BLEU } };
  feuille.getCell("A2").value = periode;
  feuille.getCell("A2").font = { name: "Arial", size: 10, color: { argb: "FF64748B" } };
  const ligne = feuille.getRow(LIGNE_TITRES);
  ligne.height = 28;
  colonnes.forEach((colonne, index) => {
    feuille.getColumn(index + 1).width = colonne.largeur;
    const cellule = ligne.getCell(index + 1);
    cellule.value = colonne.titre;
    cellule.font = { name: "Arial", size: 10, bold: true, color: { argb: BLEU } };
    cellule.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BLEU_CLAIR } };
    cellule.border = { top: TRAIT, bottom: TRAIT, left: TRAIT, right: TRAIT };
    cellule.alignment = { vertical: "middle", horizontal: index === 0 ? "left" : "center", wrapText: true };
  });
  feuille.views = [{ state: "frozen", ySplit: LIGNE_TITRES }];
  // A l'impression depuis Excel : A4 vertical, toutes les colonnes sur la largeur
  feuille.pageSetup = { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
}

// Somme d'une colonne sur les lignes de donnees (0 quand le tableau est vide)
const somme = (colonne: string, derniere: number, resultat: number) =>
  derniere >= PREMIERE ? formule(`SUM(${colonne}${PREMIERE}:${colonne}${derniere})`, resultat) : resultat;

function remplirVrac(feuille: ExcelJS.Worksheet, { periode, types, donnees }: DonneesCoutProduction) {
  // Memes colonnes de prix que le tableau a l'ecran : I = Prix 100 kg, J = prix d'1 kg de MP, K = cout de la MP
  const { voirPrix } = donnees;
  preparer(feuille, "Vrac par type de produit", periode, [
    { titre: "Type de produit", largeur: 28 },
    ...["Vrac (kg)", "% eau", "% base", "% MP", "Eau (kg)", "Base (kg)", "MP (kg)"].map((titre) => ({ titre, largeur: 14 })),
    ...(voirPrix
      ? [
          { titre: "Prix 100 kg (FCFA)", largeur: 16 },
          { titre: "Prix 1 kg de MP (FCFA)", largeur: 16 },
          { titre: "Coût MP (FCFA)", largeur: 18 },
        ]
      : []),
  ]);
  if (voirPrix) feuille.pageSetup.orientation = "landscape";
  const total = { kg: 0, eau: 0, base: 0, mp: 0, cout: 0, avecPrix: false };
  // Types qui ont de la MP a payer mais pas de Prix 100 kg : le cout de la MP est incomplet
  const sansPrix: string[] = [];
  let numero = PREMIERE - 1;
  for (const type of types.filter((t) => t.kg > 0).sort((a, b) => b.kg - a.kg)) {
    numero += 1;
    const r = repartir(type.kg, type.pourcentages);
    total.kg += type.kg;
    total.eau += r?.eauKg ?? 0;
    total.base += r?.baseKg ?? 0;
    total.mp += r?.mpKg ?? 0;
    const mp = prixMpDuType(r, type.prix100);
    total.cout += mp.cout ?? 0;
    total.avecPrix ||= typeof type.prix100 === "number";
    if (r && r.mpKg > 1e-9 && mp.cout === null) sansPrix.push(type.libelle);
    const l = numero;
    ecrire(feuille, l, [
      [type.libelle],
      [type.kg, ENTIER],
      [r ? r.eauPct / 100 : null, POURCENT],
      [r ? r.basePct / 100 : null, POURCENT],
      [r ? formule(`1-C${l}-D${l}`, r.mpPct / 100) : null, POURCENT],
      [r ? formule(`B${l}*C${l}`, r.eauKg) : null, ENTIER],
      [r ? formule(`B${l}*D${l}`, r.baseKg) : null, ENTIER],
      [r ? formule(`B${l}-F${l}-G${l}`, r.mpKg) : null, ENTIER],
      ...(voirPrix
        ? ([
            [type.prix100 ?? null, ENTIER],
            [r ? formule(`IF(AND(ISNUMBER(I${l}),ROUND(E${l},6)>0),I${l}/(E${l}*100),"")`, mp.prixKg ?? "") : null, DECIMAL],
            [r ? formule(`IF(ROUND(E${l},6)<=0,0,IF(ISNUMBER(I${l}),H${l}*J${l},""))`, mp.cout ?? "") : null, ENTIER],
          ] as Case[])
        : []),
    ]);
  }
  const ligne = numero + 1;
  const reparti = total.eau + total.base + total.mp;
  const part = (colonne: string, kg: number) =>
    formule(`IF(SUM(F${ligne}:H${ligne})=0,0,${colonne}${ligne}/SUM(F${ligne}:H${ligne}))`, reparti > 0 ? kg / reparti : 0);
  ecrire(
    feuille,
    ligne,
    [
      ["TOTAL"],
      [somme("B", numero, total.kg), ENTIER],
      [part("F", total.eau), POURCENT],
      [part("G", total.base), POURCENT],
      [part("H", total.mp), POURCENT],
      [somme("F", numero, total.eau), ENTIER],
      [somme("G", numero, total.base), ENTIER],
      [somme("H", numero, total.mp), ENTIER],
      ...(voirPrix
        ? ([
            [null],
            [null],
            [
              numero >= PREMIERE
                ? formule(`IF(COUNT(I${PREMIERE}:I${numero})=0,"",SUM(K${PREMIERE}:K${numero}))`, total.avecPrix ? total.cout : "")
                : null,
              ENTIER,
            ],
          ] as Case[])
        : []),
    ],
    "total"
  );
  if (voirPrix && sansPrix.length > 0) {
    const note = feuille.getCell(`A${ligne + 2}`);
    note.value = `Coût MP incomplet : pas encore de Prix 100 kg pour ${sansPrix.join(", ")}.`;
    note.font = { name: "Arial", size: 10, italic: true, color: { argb: "FFC2410C" } };
  }
  return ligne;
}

function remplirPlastique(feuille: ExcelJS.Worksheet, { periode, donnees, conditionnement, poidsPrix }: DonneesCoutProduction) {
  const { voirPrix } = donnees;
  preparer(feuille, "Articles de conditionnement plastique", periode, [
    { titre: "Article", largeur: 28 },
    { titre: "Quantité (pièces)", largeur: 17 },
    { titre: "Poids d'une pièce (g)", largeur: 17 },
    { titre: "Matière (kg)", largeur: 15 },
    ...(voirPrix
      ? [
          { titre: "Prix du kg (FCFA)", largeur: 16 },
          { titre: "Coût (FCFA)", largeur: 18 },
        ]
      : []),
  ]);
  const total = { pieces: 0, kg: 0, cout: 0, avecCout: false };
  let numero = PREMIERE - 1;
  for (const article of (conditionnement ?? []).filter((a) => estPlastique(a.cle))) {
    numero += 1;
    const l = numero;
    const poids = poidsPrix.poids[article.cle];
    const prixKg = poidsPrix.prixKg[article.cle];
    const kg = poids === undefined ? null : (article.quantite * poids) / 1000;
    const cout = kg === null || prixKg === undefined ? null : kg * prixKg;
    total.pieces += article.quantite;
    total.kg += kg ?? 0;
    total.cout += cout ?? 0;
    total.avecCout ||= cout !== null;
    ecrire(feuille, l, [
      [article.libelle],
      [article.quantite, ENTIER],
      [poids ?? null, DECIMAL],
      [kg === null ? null : formule(`B${l}*C${l}/1000`, kg), ENTIER],
      ...(voirPrix
        ? ([
            [prixKg ?? null, DECIMAL],
            [cout === null ? null : formule(`D${l}*E${l}`, cout), ENTIER],
          ] as Case[])
        : []),
    ]);
  }
  const ligne = numero + 1;
  ecrire(
    feuille,
    ligne,
    [
      ["TOTAL plastique"],
      [somme("B", numero, total.pieces), ENTIER],
      [null],
      [somme("D", numero, total.kg), ENTIER],
      ...(voirPrix ? ([[null], [total.avecCout ? somme("F", numero, total.cout) : null, ENTIER]] as Case[]) : []),
    ],
    "total"
  );
  return ligne;
}

function remplirCosmetique(feuille: ExcelJS.Worksheet, { periode, donnees, conditionnement, poidsPrix }: DonneesCoutProduction) {
  const { voirPrix } = donnees;
  preparer(feuille, "Articles de conditionnement cosmétique", periode, [
    { titre: "Article", largeur: 28 },
    { titre: "Quantité (pièces)", largeur: 18 },
    ...(voirPrix
      ? [
          { titre: "Prix d'une pièce (FCFA)", largeur: 22 },
          { titre: "Coût (FCFA)", largeur: 18 },
        ]
      : []),
  ]);
  const total = { pieces: 0, cout: 0, avecCout: false };
  let numero = PREMIERE - 1;
  for (const article of (conditionnement ?? []).filter((a) => !estPlastique(a.cle))) {
    numero += 1;
    const l = numero;
    const prix = poidsPrix.prix[article.cle];
    const cout = prix === undefined ? null : article.quantite * prix;
    total.pieces += article.quantite;
    total.cout += cout ?? 0;
    total.avecCout ||= cout !== null;
    ecrire(feuille, l, [
      [article.libelle],
      [article.quantite, ENTIER],
      ...(voirPrix
        ? ([
            [prix ?? null, DECIMAL],
            [cout === null ? null : formule(`B${l}*C${l}`, cout), ENTIER],
          ] as Case[])
        : []),
    ]);
  }
  const ligne = numero + 1;
  ecrire(
    feuille,
    ligne,
    [
      ["TOTAL cosmétique"],
      [somme("B", numero, total.pieces), ENTIER],
      ...(voirPrix ? ([[null], [total.avecCout ? somme("D", numero, total.cout) : null, ENTIER]] as Case[]) : []),
    ],
    "total"
  );
  return ligne;
}

// Renvoie la ligne du total de chaque groupe ("energie", "salaires")
function remplirCharges(feuille: ExcelJS.Worksheet, periode: string, charges: NonNullable<DonneesResume["charges"]>) {
  preparer(feuille, "Détail de l'énergie et des salaires", periode, [
    { titre: "Poste", largeur: 30 },
    { titre: "Quantité (litres)", largeur: 17 },
    { titre: "Prix du litre (FCFA)", largeur: 19 },
    { titre: "Coût (FCFA)", largeur: 18 },
  ]);
  const totaux: Record<string, number> = {};
  let numero = PREMIERE;
  for (const groupe of detailDesCharges(charges)) {
    const debut = numero + 1;
    const fin = numero + groupe.lignes.length;
    totaux[groupe.cle] = numero;
    ecrire(
      feuille,
      numero,
      [[groupe.titre], [null], [null], [groupe.total === null ? null : formule(`SUM(D${debut}:D${fin})`, groupe.total), ENTIER]],
      "groupe"
    );
    groupe.lignes.forEach((ligne, index) => {
      ecrire(feuille, debut + index, [
        [ligne.precision ? `${ligne.poste} (${ligne.precision})` : ligne.poste],
        [ligne.litres, ENTIER],
        [ligne.prix, DECIMAL],
        [ligne.cout, ENTIER],
      ]);
    });
    numero = fin + 1;
  }
  feuille.getColumn(1).width = 52;
  return totaux;
}

export function construireClasseurCoutProduction(rapport: DonneesCoutProduction): ExcelJS.Workbook {
  const { periode, donnees } = rapport;
  const { voirPrix, charges } = donnees;
  const classeur = new ExcelJS.Workbook();

  // L'ordre des onglets : le resume d'abord (il est rempli en dernier, une fois les totaux des autres places)
  const resume = classeur.addWorksheet("Résumé");
  const feuilleCharges = charges ? classeur.addWorksheet("Énergie et salaires") : null;
  const ligneVrac = remplirVrac(classeur.addWorksheet("Vrac par type"), rapport);
  const lignePlastique = remplirPlastique(classeur.addWorksheet("Plastique"), rapport);
  const ligneCosmetique = remplirCosmetique(classeur.addWorksheet("Cosmétique"), rapport);
  const lignesCharges = feuilleCharges && charges ? remplirCharges(feuilleCharges, periode, charges) : {};

  preparer(resume, voirPrix ? "Coût de production" : "Consommation de production", periode, [
    { titre: "Poste", largeur: 42 },
    { titre: "Consommation", largeur: 18 },
    { titre: "Unité", largeur: 10 },
    ...(voirPrix
      ? [
          { titre: "Prix (FCFA)", largeur: 14 },
          { titre: "Coût (FCFA)", largeur: 20 },
          { titre: "Part", largeur: 10 },
        ]
      : []),
  ]);

  const lignes = lignesDuResume(donnees);
  const total = totalDuResume(lignes);
  const derniere = PREMIERE + lignes.length - 1;
  const ligneTotal = derniere + 1;

  // D'ou viennent la consommation et le cout de chaque ligne, dans les autres onglets
  const consommation: Record<string, string> = {
    eau: `'Vrac par type'!F${ligneVrac}`,
    base: `'Vrac par type'!G${ligneVrac}`,
    mp: `'Vrac par type'!H${ligneVrac}`,
    plastique: `'Plastique'!B${lignePlastique}`,
    cosmetique: `'Cosmétique'!B${ligneCosmetique}`,
  };
  const coutRepris: Record<string, string> = {
    plastique: `'Plastique'!F${lignePlastique}`,
    cosmetique: `'Cosmétique'!D${ligneCosmetique}`,
    energie: `'Énergie et salaires'!D${lignesCharges.energie}`,
    salaires: `'Énergie et salaires'!D${lignesCharges.salaires}`,
  };

  lignes.forEach((ligne, index) => {
    const l = PREMIERE + index;
    const quantite = ligne.quantite === null ? null : formule(consommation[ligne.cle], ligne.quantite);
    let cout: Valeur = ligne.cout;
    let prix: Valeur = ligne.prix;
    // La MP se chiffre type par type dans l'onglet du vrac : son cout en est repris, et le prix affiche est la moyenne des kg
    // qui ont un Prix 100 kg (changer un Prix 100 kg dans Excel change donc le resume)
    if (ligne.cle === "mp" && ligne.cout !== null && ligneVrac > PREMIERE) {
      cout = formule(`'Vrac par type'!K${ligneVrac}`, ligne.cout);
      if (ligne.prix !== null) {
        const kgChiffres = `SUMIF('Vrac par type'!I${PREMIERE}:I${ligneVrac - 1},">=0",'Vrac par type'!H${PREMIERE}:H${ligneVrac - 1})`;
        prix = formule(`IF(${kgChiffres}=0,"",E${l}/${kgChiffres})`, ligne.prix);
      }
    } else if (ligne.cout !== null) {
      if (ligne.cle === "eau" || ligne.cle === "base" || ligne.cle === "mp") cout = formule(`B${l}*D${l}`, ligne.cout);
      // Aucune piece sur la periode : pas de total dans l'onglet, le 0 reste ecrit tel quel
      else if (coutRepris[ligne.cle] && !(ligne.cout === 0 && ligne.quantite === 0)) cout = formule(coutRepris[ligne.cle], ligne.cout);
    }
    ecrire(resume, l, [
      [ligne.poste],
      [quantite, ENTIER],
      [ligne.unite],
      ...(voirPrix
        ? ([
            [prix, ligne.cle === "eau" ? DECIMAL : ENTIER],
            [cout, ENTIER],
            [ligne.cout === null || !total ? null : formule(`E${l}/E${ligneTotal}`, ligne.cout / total), POURCENT],
          ] as Case[])
        : []),
    ]);
  });

  if (voirPrix) {
    const incomplet = manquesDuResume(donnees).length > 0;
    ecrire(
      resume,
      ligneTotal,
      [
        [incomplet ? "TOTAL (incomplet)" : "TOTAL"],
        [null],
        [null],
        [null],
        [total === null ? null : formule(`SUM(E${PREMIERE}:E${derniere})`, total), ENTIER],
        [total ? 1 : null, POURCENT],
      ],
      "total"
    );
  }

  return classeur;
}
