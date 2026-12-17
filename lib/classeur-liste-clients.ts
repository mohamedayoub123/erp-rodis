import ExcelJS from "exceljs";
import { compterParStatut, type LigneAffichee, type StatutListe } from "@/lib/liste-clients-commandes";

// La liste des clients en Excel (bouton "Télécharger en Excel" de /tableau-commandes/liste-clients) : une ligne par camion, les colonnes, l'ordre et les
// couleurs de l'écran. Les dates sont de vraies dates Excel (tri et filtre possibles). Chargé à la demande par le bouton (bibliothèque lourde).

const STATUTS: Record<StatutListe, { libelle: string; fort: string; clair: string }> = {
  BL_TRANSFORME: { libelle: "BL transformé", fort: "FF16A34A", clair: "FFDCFCE7" },
  EN_COURS: { libelle: "En cours", fort: "FFCA8A04", clair: "FFFEF9C3" },
  STAND: { libelle: "Stand", fort: "FFEA580C", clair: "FFFFEDD5" },
};

const COLONNES = [
  { titre: "N°", largeur: 6, centre: true },
  { titre: "N° proforma", largeur: 17 },
  { titre: "Client", largeur: 34 },
  { titre: "État", largeur: 17, centre: true },
  { titre: "N° BL\nDate BL", largeur: 14, centre: true },
  { titre: "Date de mise à disposition", largeur: 19, centre: true },
  { titre: "Planification chargement", largeur: 17, centre: true },
  { titre: "Disponibilité camion", largeur: 16, centre: true },
  { titre: "Camion", largeur: 10, centre: true },
  { titre: "Déclaration", largeur: 13, centre: true },
  { titre: "Chargement aujourd'hui", largeur: 16, centre: true },
] as const;

const FONCE = "FF0F172A";
const TRAIT: Partial<ExcelJS.Border> = { style: "thin", color: { argb: "FF94A3B8" } };
const CADRE: Partial<ExcelJS.Borders> = { top: TRAIT, left: TRAIT, bottom: TRAIT, right: TRAIT };
const LIGNE_TITRES = 3;

const fond = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });

// "2026-12-11" -> une date Excel (en UTC : ExcelJS écrit le jour tel quel, quel que soit le fuseau du poste)
function dateExcel(iso: string | null) {
  const [annee, mois, jour] = String(iso ?? "").split("-").map(Number);
  return annee && mois && jour ? new Date(Date.UTC(annee, mois - 1, jour)) : null;
}

export function construireClasseurListeClients(lignes: LigneAffichee[], titre: string, editeLe: string): ExcelJS.Workbook {
  const classeur = new ExcelJS.Workbook();
  const feuille = classeur.addWorksheet("Liste des clients", {
    views: [{ state: "frozen", ySplit: LIGNE_TITRES }],
    // A l'impression : A4 paysage, toutes les colonnes sur la largeur, titres repetes sur chaque page
    pageSetup: {
      paperSize: 9,
      orientation: "landscape",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: `${LIGNE_TITRES}:${LIGNE_TITRES}`,
      margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.5, header: 0.2, footer: 0.2 },
    },
    headerFooter: { oddFooter: `&L&8ERP Rodis · ${titre} · ${editeLe}&R&8Page &P / &N` },
  });
  COLONNES.forEach((colonne, index) => {
    feuille.getColumn(index + 1).width = colonne.largeur;
  });

  const totaux = compterParStatut(lignes);
  const resume = [
    `Édité le ${editeLe}`,
    `${lignes.length} camion${lignes.length > 1 ? "s" : ""}`,
    ...(Object.keys(STATUTS) as StatutListe[]).map((statut) => `${STATUTS[statut].libelle} : ${totaux[statut]}`),
  ].join("   ·   ");

  const enTete = [
    { texte: titre, police: { bold: true, size: 18, color: { argb: FONCE } }, hauteur: 28 },
    { texte: resume, police: { size: 11, color: { argb: "FF475569" } }, hauteur: 20 },
  ];
  for (const { texte, police, hauteur } of enTete) {
    const ligne = feuille.addRow([texte]);
    feuille.mergeCells(ligne.number, 1, ligne.number, COLONNES.length);
    ligne.getCell(1).font = police;
    ligne.getCell(1).alignment = { vertical: "middle" };
    ligne.height = hauteur;
  }

  const titres = feuille.addRow(COLONNES.map((colonne) => colonne.titre));
  titres.height = 34;
  titres.eachCell((cellule) => {
    cellule.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cellule.fill = fond(FONCE);
    cellule.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    cellule.border = CADRE;
  });

  lignes.forEach((ligne, rang) => {
    const statut = STATUTS[ligne.statut];
    const camion = ligne.camion ? ` (${ligne.camion.rang}/${ligne.camion.total})` : "";
    const bl = [ligne.numeroBl || "-", ligne.dateBl].filter(Boolean).join("\n");
    const rangee = feuille.addRow([
      rang + 1,
      ligne.numeroProforma ? `#${ligne.numeroProforma}${camion}` : "-",
      ligne.client,
      statut.libelle,
      bl,
      dateExcel(ligne.dateIso) ?? (ligne.dateAffichee || "Pas de date"),
      dateExcel(ligne.planifChargement) ?? "-",
      dateExcel(ligne.dispoCamion) ?? "-",
      ligne.camionOk ? "OK" : "NOK",
      ligne.declaration ? "✓" : "✗",
      ligne.chargeAujourdhui ? "Oui" : "",
    ]);
    COLONNES.forEach((colonne, index) => {
      const cellule = rangee.getCell(index + 1);
      cellule.border = CADRE;
      cellule.fill = fond(statut.clair);
      cellule.alignment = { vertical: "middle", horizontal: "centre" in colonne ? "center" : "left", wrapText: true };
      cellule.font = { bold: index !== 0, color: { argb: FONCE } };
      // \/ = une vraie barre (sans le \, Excel met le separateur du poste, parfois un tiret)
      if (cellule.value instanceof Date) cellule.numFmt = "dd\\/mm\\/yyyy";
    });
    // Camion (OK / NOK) et declaration (signe juste / croix) : en vert si c'est fait, en rouge sinon
    for (const [colonne, fait, taille] of [[9, ligne.camionOk, 11], [10, ligne.declaration, 16]] as const) {
      rangee.getCell(colonne).font = { bold: true, size: taille, color: { argb: fait ? "FF15803D" : "FFDC2626" } };
    }
    const etat = rangee.getCell(4);
    etat.fill = fond(statut.fort);
    etat.font = { bold: true, color: { argb: "FFFFFFFF" } };
    // Deux lignes de texte (date du BL sous son numero, nom de client long) : ligne plus haute
    rangee.height = ligne.dateBl || ligne.client.length > 32 ? 31 : 20;
  });

  // Filtre Excel sur la ligne de titres
  feuille.autoFilter = { from: { row: LIGNE_TITRES, column: 1 }, to: { row: LIGNE_TITRES, column: COLONNES.length } };

  return classeur;
}
