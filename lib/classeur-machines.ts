import ExcelJS from "exceljs";

// Excel "toutes les machines" (bouton de Production > Équipements) : une feuille de résumé (chaque machine, ses similaires, sa capacité),
// la fabrication (Min / Max des batchs), puis une feuille par famille de chaînes de conditionnement qui ont les mêmes produits avec les
// mêmes valeurs. Fonction pure : la lecture de la base est faite par app/production/machines/excel/route.ts.

export type MachineExcel = {
  id: number;
  nom: string;
  zone: string | null;
  type: string | null;
  type_produit: string[] | null;
  capacite_min: number | null;
  capacite_max: number | null;
  // Absent tant que le SQL des machines identiques n'est pas exécuté
  groupe_identique_id?: number | null;
};

export type ProduitDeMachine = {
  machine_id: number;
  article_id: number;
  temps_minutes: number | null;
  capacite: number | null;
  capacite_min: number | null;
  capacite_max: number | null;
};

export type ArticleExcel = {
  id: number;
  nom_article: string | null;
  type_article: string | null;
};

const FONCE = "FF0F172A";
const CLAIR = "FFF1F5F9";
const JAUNE = "FFFEF9C3";
const BLEU = "FFDBEAFE";
const TRAIT: Partial<ExcelJS.Border> = { style: "thin", color: { argb: "FF94A3B8" } };
const CADRE: Partial<ExcelJS.Borders> = { top: TRAIT, left: TRAIT, bottom: TRAIT, right: TRAIT };
const LIGNE_TITRES = 3;

const LIBELLE_TYPE: Record<string, string> = { Fabrication: "Fabrication", Conditionnement: "Conditionnement", Embalage: "Emballage", Energie: "Énergie" };
const ORDRE_TYPE = ["Fabrication", "Conditionnement", "Embalage", "Energie"];

const fond = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const propre = (texte: string | null | undefined) => String(texte ?? "").replace(/\s+/g, " ").trim();
const trier = (a: string, b: string) => a.localeCompare(b, "fr", { numeric: true, sensitivity: "base" });
const majuscule = (texte: string | null | undefined) => {
  const mot = propre(texte).toLowerCase();
  return mot ? mot[0].toUpperCase() + mot.slice(1) : "";
};
const rangDuType = (type: string | null) => {
  const rang = ORDRE_TYPE.indexOf(type ?? "");
  return rang < 0 ? ORDRE_TYPE.length : rang;
};
const parZoneEtNom = (a: MachineExcel, b: MachineExcel) => trier(a.zone || "", b.zone || "") || trier(propre(a.nom), propre(b.nom));

// "B1Z1 : chaine 1, chaine 2  ·  B4Z1 : chaine 3" : les noms se répètent d'une zone à l'autre, la zone est donc toujours écrite
function listeMachines(machines: MachineExcel[]) {
  const parZone = new Map<string, string[]>();
  for (const machine of machines) {
    const noms = parZone.get(machine.zone || "") ?? [];
    noms.push(propre(machine.nom));
    parZone.set(machine.zone || "", noms);
  }
  return [...parZone]
    .sort((a, b) => trier(a[0], b[0]))
    .map(([zone, noms]) => `${zone ? `${zone} : ` : ""}${noms.sort(trier).join(", ")}`)
    .join("  ·  ");
}

// Les machines qui acceptent presque tout auraient des lignes énormes
function typesDeProduit(machine: MachineExcel) {
  const differents = new Set((machine.type_produit ?? []).map((type) => propre(type).toLowerCase()));
  return differents.size >= 15 ? `Presque tous (${differents.size} types)` : (machine.type_produit ?? []).join(", ") || "-";
}

export function construireClasseurMachines(machines: MachineExcel[], liens: ProduitDeMachine[], articlesLus: ArticleExcel[], edite: string): ExcelJS.Workbook {
  const articles = new Map(articlesLus.map((article) => [article.id, article]));
  const produitsDe = new Map<number, ProduitDeMachine[]>(machines.map((machine) => [machine.id, []]));
  for (const lien of liens) if (articles.has(lien.article_id)) produitsDe.get(lien.machine_id)?.push(lien);
  const produits = (id: number) => produitsDe.get(id) ?? [];
  const article = (id: number) => articles.get(id) as ArticleExcel;

  // Famille = même type et exactement les mêmes produits avec les mêmes valeurs ; une machine sans produit reste avec ses identiques
  const signature = (machine: MachineExcel) => {
    const lignes = produits(machine.id);
    if (!lignes.length) return `${machine.type}|vide|${machine.groupe_identique_id ?? `m${machine.id}`}`;
    const valeurs = lignes.map((l) => `${l.article_id}:${l.capacite ?? ""}:${l.capacite_min ?? ""}:${l.capacite_max ?? ""}:${l.temps_minutes ?? ""}`);
    return `${machine.type}|${valeurs.sort().join(";")}`;
  };
  const groupes = new Map<string, MachineExcel[]>();
  for (const machine of machines) {
    const cle = signature(machine);
    const famille = groupes.get(cle) ?? [];
    famille.push(machine);
    groupes.set(cle, famille);
  }
  const familles = [...groupes.values()]
    .map((famille) => famille.sort(parZoneEtNom))
    .sort((a, b) => rangDuType(a[0].type) - rangDuType(b[0].type) || parZoneEtNom(a[0], b[0]));
  const familleDe = new Map(familles.flatMap((famille) => famille.map((machine) => [machine.id, famille] as const)));

  // Remarques : listes différentes entre machines marquées identiques, ou mêmes produits avec des capacités différentes
  const articlesDe = (id: number) => new Set(produits(id).map((l) => l.article_id));
  function remarque(machine: MachineExcel) {
    if (!produits(machine.id).length) return machine.type === "Energie" ? "Ne fabrique pas de produit" : "Aucun produit enregistré";
    const famille = familleDe.get(machine.id);
    const moi = articlesDe(machine.id);
    const notes: string[] = [];
    for (const autre of familles) {
      if (autre === famille || autre[0].type !== machine.type || !produits(autre[0].id).length) continue;
      const lui = articlesDe(autre[0].id);
      const enPlus = [...moi].filter((id) => !lui.has(id)).length;
      const enMoins = [...lui].filter((id) => !moi.has(id)).length;
      const marquees = autre.filter((x) => machine.groupe_identique_id != null && x.groupe_identique_id === machine.groupe_identique_id);
      if (!enPlus && !enMoins) notes.push(`Mêmes produits que ${listeMachines(autre)}, mais certaines capacités diffèrent`);
      else if (marquees.length) notes.push(`Marquée identique à ${listeMachines(marquees)}, mais la liste diffère (${enPlus} produit(s) en plus, ${enMoins} en moins)`);
    }
    return notes.join(" ; ");
  }

  const classeur = new ExcelJS.Workbook();

  function nouvelleFeuille(nom: string, titre: string, sousTitre: string, colonnes: [string, number][], orientation: "landscape" | "portrait" = "landscape") {
    const feuille = classeur.addWorksheet(nom, {
      views: [{ state: "frozen", ySplit: LIGNE_TITRES }],
      pageSetup: {
        paperSize: 9,
        orientation,
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        printTitlesRow: `${LIGNE_TITRES}:${LIGNE_TITRES}`,
        margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.5, header: 0.2, footer: 0.2 },
      },
      headerFooter: { oddFooter: "&L&8ERP Rodis&R&8&A · page &P / &N" },
    });
    colonnes.forEach(([, largeur], index) => {
      feuille.getColumn(index + 1).width = largeur;
    });
    const largeurTotale = colonnes.reduce((somme, [, largeur]) => somme + largeur, 0);
    const enTete = [
      { texte: titre, police: { bold: true, size: 14, color: { argb: FONCE } }, hauteur: 22 },
      { texte: sousTitre, police: { size: 10, color: { argb: "FF475569" } }, hauteur: 16 },
    ];
    for (const { texte, police, hauteur } of enTete) {
      const rangee = feuille.addRow([texte]);
      feuille.mergeCells(rangee.number, 1, rangee.number, colonnes.length);
      rangee.getCell(1).font = police;
      rangee.getCell(1).alignment = { vertical: "middle", wrapText: true };
      rangee.height = hauteur * Math.max(1, Math.ceil((texte.length * (police.size / 10)) / largeurTotale));
    }
    const titres = feuille.addRow(colonnes.map(([libelle]) => libelle));
    titres.height = 32;
    titres.eachCell((cellule) => {
      cellule.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cellule.fill = fond(FONCE);
      cellule.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
      cellule.border = CADRE;
    });
    return feuille;
  }

  function poser(feuille: ExcelJS.Worksheet, valeurs: ExcelJS.CellValue[], options: { centre?: number[]; gras?: number[]; couleur?: string }) {
    const rangee = feuille.addRow(valeurs);
    valeurs.forEach((_, index) => {
      const cellule = rangee.getCell(index + 1);
      cellule.border = CADRE;
      cellule.alignment = { vertical: "middle", horizontal: options.centre?.includes(index) ? "center" : "left", wrapText: true };
      if (options.gras?.includes(index)) cellule.font = { bold: true };
      if (options.couleur) cellule.fill = fond(options.couleur);
    });
    return rangee;
  }

  // Excel ne grandit pas seul les lignes d'un fichier fabriqué : on compte les lignes que prend le texte le plus long
  function ajusterHauteur(rangee: ExcelJS.Row, feuille: ExcelJS.Worksheet) {
    let lignes = 1;
    rangee.eachCell((cellule, colonne) => {
      if (typeof cellule.value !== "string") return;
      lignes = Math.max(lignes, Math.ceil(cellule.value.length / Math.max(1, Number(feuille.getColumn(colonne).width) - 2)));
    });
    if (lignes > 1) rangee.height = lignes * 14.5;
  }

  const resume = nouvelleFeuille(
    "Machines",
    "Toutes les machines : produits et capacités",
    `Situation au ${edite} (Production > Équipements) · ${machines.length} machines · « Similaires » = exactement les mêmes produits et les mêmes capacités · cliquer sur « Voir » ouvre la liste des produits`,
    [["Type", 16], ["Zone", 13], ["Machine", 27], ["Types de produit", 30], ["Machines similaires", 44], ["Nombre de produits", 11], ["Avec capacité", 11], ["Capacité", 20], ["Remarque", 44], ["Produits", 9]],
  );

  // Les feuilles de conditionnement, nommées à l'avance pour les liens « Voir » (31 caractères maximum, sans caractère interdit)
  const feuilleDe = new Map<number, string>();
  const pris = new Set(["machines", "fabrication"]);
  const aCreer: [string, MachineExcel[]][] = [];
  for (const famille of familles.filter((f) => f[0].type === "Conditionnement" && produits(f[0].id).length)) {
    const base = `${famille[0].zone || ""} ${propre(famille[0].nom)}`.replace(/[[\]:*?/\\']/g, " ").trim();
    let nom = `${base.slice(0, 24)}${famille.length > 1 ? ` +${famille.length - 1}` : ""}`;
    for (let n = 2; pris.has(nom.toLowerCase()); n++) nom = `${base.slice(0, 22)} (${n})`;
    pris.add(nom.toLowerCase());
    famille.forEach((machine) => feuilleDe.set(machine.id, nom));
    aCreer.push([nom, famille]);
  }
  for (const machine of machines) if (machine.type === "Fabrication") feuilleDe.set(machine.id, "Fabrication");

  const triees = [...machines].sort((a, b) => rangDuType(a.type) - rangDuType(b.type) || parZoneEtNom(a, b));
  for (const machine of triees) {
    const lignes = produits(machine.id);
    const similaires = (familleDe.get(machine.id) ?? []).filter((x) => x.id !== machine.id);
    const cadences = lignes.map((l) => Number(l.capacite)).filter((v) => v > 0);
    const mini = [...lignes.map((l) => l.capacite_min), machine.capacite_min].map(Number).filter((v) => v > 0);
    const maxi = [...lignes.map((l) => l.capacite_max), machine.capacite_max].map(Number).filter((v) => v > 0);
    let capacite = "-";
    let avec: number | string = "-";
    if (machine.type === "Conditionnement") {
      avec = cadences.length;
      if (cadences.length) {
        const bas = Math.min(...cadences);
        const haut = Math.max(...cadences);
        capacite = bas === haut ? `${bas} pièces/min` : `${bas} à ${haut} pièces/min`;
      }
    }
    if (machine.type === "Fabrication") {
      avec = lignes.filter((l) => l.capacite_min || l.capacite_max).length;
      if (mini.length || maxi.length) capacite = `batch de ${mini.length ? Math.min(...mini) : "?"} à ${maxi.length ? Math.max(...maxi) : "?"} kg`;
    }
    const feuille = lignes.length || machine.type === "Fabrication" ? feuilleDe.get(machine.id) : undefined;
    const rangee = poser(
      resume,
      [
        LIBELLE_TYPE[machine.type ?? ""] || machine.type || "-",
        machine.zone || "-",
        propre(machine.nom),
        typesDeProduit(machine),
        similaires.length ? listeMachines(similaires) : "-",
        machine.type === "Energie" ? "-" : lignes.length,
        avec,
        capacite,
        remarque(machine),
        feuille ? { text: "Voir", hyperlink: `#'${feuille}'!A1` } : "-",
      ],
      { centre: [5, 6, 9], gras: [2] },
    );
    if (feuille) rangee.getCell(10).font = { color: { argb: "FF1D4ED8" }, underline: true };
    ajusterHauteur(rangee, resume);
  }
  resume.autoFilter = { from: { row: LIGNE_TITRES, column: 1 }, to: { row: LIGNE_TITRES, column: 10 } };

  // La feuille Fabrication vient juste après le résumé
  const fabrication = nouvelleFeuille(
    "Fabrication",
    "Fabrication : produits et taille des batchs",
    "Min et Max d'un batch en kg · une ligne jaune = aucun produit enregistré sur la machine",
    [["Zone", 13], ["Machines (similaires ensemble)", 40], ["Types de produit", 36], ["Produit", 46], ["Min batch (kg)", 11], ["Max batch (kg)", 11], ["Temps (minutes)", 11]],
  );
  let couleur = CLAIR;
  for (const famille of familles.filter((f) => f[0].type === "Fabrication")) {
    const machine = famille[0];
    const zones = [...new Set(famille.map((x) => x.zone || "-"))].join(", ");
    const noms = famille.map((x) => propre(x.nom)).sort(trier).join(", ");
    const types = [...new Set(famille.flatMap((x) => x.type_produit ?? []))].join(", ") || "-";
    const lignes = [...produits(machine.id)].sort((x, y) => trier(propre(article(x.article_id).nom_article), propre(article(y.article_id).nom_article)));
    couleur = couleur === CLAIR ? BLEU : CLAIR;
    if (!lignes.length) {
      const rangee = poser(fabrication, [zones, noms, types, "Aucun produit enregistré", machine.capacite_min ?? "-", machine.capacite_max ?? "-", "-"], { centre: [4, 5, 6], gras: [1], couleur: JAUNE });
      ajusterHauteur(rangee, fabrication);
      continue;
    }
    for (const lien of lignes) {
      const rangee = poser(
        fabrication,
        [zones, noms, types, propre(article(lien.article_id).nom_article), machine.capacite_min ?? lien.capacite_min ?? "-", machine.capacite_max ?? lien.capacite_max ?? "-", lien.temps_minutes ?? "-"],
        { centre: [4, 5, 6], gras: [1, 3], couleur },
      );
      ajusterHauteur(rangee, fabrication);
    }
  }
  fabrication.autoFilter = { from: { row: LIGNE_TITRES, column: 1 }, to: { row: LIGNE_TITRES, column: 7 } };

  for (const [nom, famille] of aCreer) {
    const lignes = produits(famille[0].id)
      .map((lien) => ({ lien, fiche: article(lien.article_id) }))
      .sort((x, y) => trier(majuscule(x.fiche.type_article), majuscule(y.fiche.type_article)) || trier(propre(x.fiche.nom_article), propre(y.fiche.nom_article)));
    const avec = lignes.filter((l) => Number(l.lien.capacite) > 0).length;
    const feuille = nouvelleFeuille(
      nom,
      listeMachines(famille),
      `${famille.length} machine(s) · ${lignes.length} produit(s), dont ${avec} avec capacité · cases jaunes = capacité à remplir`,
      [["N°", 6], ["Produit", 62], ["Type", 18], ["Capacité (pièces / minute)", 16]],
      "portrait",
    );
    lignes.forEach(({ lien, fiche }, index) => {
      const cadence = Number(lien.capacite) > 0 ? Number(lien.capacite) : null;
      const rangee = poser(feuille, [index + 1, propre(fiche.nom_article), majuscule(fiche.type_article) || "-", cadence], { centre: [0, 3], gras: [3] });
      if (!cadence) rangee.getCell(4).fill = fond(JAUNE);
      ajusterHauteur(rangee, feuille);
    });
    feuille.autoFilter = { from: { row: LIGNE_TITRES, column: 1 }, to: { row: LIGNE_TITRES, column: 4 } };
  }

  return classeur;
}
