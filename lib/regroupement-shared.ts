import { arrondi2, estRegroupe, kgDesCartons, type ProduitDuCode } from "@/lib/quantite-vrac-shared";
import type { EntreeDetailLot } from "@/lib/diviser-code-vrac-shared";

// UN SEUL ORDRE DE FABRICATION PAR CODE. Un meme code (lot) porte par plusieurs lignes d'un programme (meme jour, meme vrac : 200 ml, 300 ml,
// 500 ml, ou 2 chaines) se fabrique en une fois : UNE ligne (la porteuse) recoit tout le vrac du code, les autres passent a 0 kg et gardent leurs
// cartons au Conditionnement. La part de vrac de chaque produit est gardee dans numero_lot_detail (vrac_produit) : copier le programme, changer une
// contenance, diviser ou supprimer une ligne retrouve ainsi ce qui revient a chaque produit.
//
// Fonctions pures (aucun acces base).

export type LigneProgramme = Record<string, unknown> & {
  id: number;
  groupe_id: number | null;
  date_jour: string | null;
  article_id: number | null;
  produit: string | null;
  numero_lot: string | null;
  numero_lot_detail: EntreeDetailLot[] | null;
  vrac_a_fabriquer: number | null;
  qt_carton: number | null;
};

export type ArticleRegroupement = {
  id: number;
  nom_article: string | null;
  contenance: number | null;
  piece_par_carton: number | null;
  vrac_article_id: number | null;
};

export const codesDeLaLigne = (ligne: Pick<LigneProgramme, "numero_lot">) =>
  (ligne.numero_lot || "")
    .split(",")
    .map((code) => code.trim())
    .filter(Boolean);

const nombreOuNull = (valeur: unknown) => (valeur === null || valeur === undefined ? null : Number(valeur));

export type QuantitesDuCode = { vrac: number | null; cartons: number | null; part: number | null };

// Les quantites d'UN code sur une ligne, comme le Dashboard les affiche : une ligne a un seul code = les quantites de la ligne ; une ligne a
// plusieurs codes = le detail (null = repartition incomplete, la ligne ne se modifie pas). part = sa part de vrac quand le code est regroupe.
export function quantitesDuCode(ligne: LigneProgramme, code: string): QuantitesDuCode | null {
  const codes = codesDeLaLigne(ligne);
  const detail = Array.isArray(ligne.numero_lot_detail) ? ligne.numero_lot_detail : null;
  if (codes.length <= 1) {
    const entree = detail?.find((e) => e.code === code);
    return { vrac: nombreOuNull(ligne.vrac_a_fabriquer), cartons: nombreOuNull(ligne.qt_carton), part: nombreOuNull(entree?.vrac_produit) };
  }
  if (!detail || detail.length !== codes.length || !codes.every((lot) => detail.some((entree) => entree.code === lot))) return null;
  const entree = detail.find((e) => e.code === code);
  if (!entree) return null;
  return { vrac: nombreOuNull(entree.qt_vrac), cartons: nombreOuNull(entree.qt_carton), part: nombreOuNull(entree.vrac_produit) };
}

// part : undefined = ne pas y toucher, null = l'enlever (le code n'est plus regroupe), nombre = la part du produit
export type NouvellesQuantites = { vrac: number | null; cartons: number | null; part?: number | null };

// Les nouvelles valeurs de la ligne de programme quand les quantites d'un code changent
export function modificationDeLaLigne(ligne: LigneProgramme, code: string, quantites: NouvellesQuantites) {
  const codes = codesDeLaLigne(ligne);
  const poser = (entree: EntreeDetailLot): EntreeDetailLot => {
    const nouvelle: EntreeDetailLot = { ...entree, code, qt_vrac: quantites.vrac, qt_carton: quantites.cartons };
    if (quantites.part === null) delete nouvelle.vrac_produit;
    else if (quantites.part !== undefined) nouvelle.vrac_produit = quantites.part;
    return nouvelle;
  };
  let detail = Array.isArray(ligne.numero_lot_detail) ? ligne.numero_lot_detail.map((e) => (e.code === code ? poser(e) : e)) : null;
  if (codes.length <= 1) {
    // une ligne sans detail (ou dont le detail ne cite pas ce code) en recoit un quand il faut garder la part du produit
    if (typeof quantites.part === "number" && !(detail ?? []).some((e) => e.code === code)) {
      detail = [poser({ code, qt_vrac: quantites.vrac, qt_carton: quantites.cartons })];
    }
    return { vrac_a_fabriquer: quantites.vrac, qt_carton: quantites.cartons, ...(detail ? { numero_lot_detail: detail } : {}) };
  }
  const lots = detail!;
  const total = (valeurs: (number | null)[]) => arrondi2(valeurs.reduce<number>((somme, v) => somme + Number(v ?? 0), 0));
  // le total de la ligne ne se recalcule que si la quantite de ce code change (le total du Dispatch peut differer d'un carton de la somme des
  // lots, a cause des arrondis : il ne doit pas bouger tout seul)
  const avant = ligne.numero_lot_detail?.find((e) => e.code === code);
  return {
    numero_lot_detail: lots,
    vrac_a_fabriquer:
      avant && (avant.qt_vrac ?? null) === quantites.vrac
        ? ligne.vrac_a_fabriquer
        : lots.every((e) => e.qt_vrac === null)
          ? null
          : total(lots.map((e) => e.qt_vrac)),
    qt_carton:
      avant && (avant.qt_carton ?? null) === quantites.cartons
        ? ligne.qt_carton
        : lots.every((e) => e.qt_carton !== null && e.qt_carton !== undefined)
          ? total(lots.map((e) => e.qt_carton))
          : ligne.qt_carton,
  };
}

export function produitDuCode(ligne: LigneProgramme, code: string, article: ArticleRegroupement | undefined): ProduitDuCode | null {
  const quantites = quantitesDuCode(ligne, code);
  if (!quantites) return null;
  return {
    ligneId: ligne.id,
    produit: ligne.produit || article?.nom_article || `ligne ${ligne.id}`,
    vrac: quantites.vrac,
    cartons: quantites.cartons,
    part: quantites.part,
    contenance: nombreOuNull(article?.contenance),
    piecesParCarton: nombreOuNull(article?.piece_par_carton),
  };
}

// Les lignes d'un programme qui portent le meme code, le meme jour, pour le meme vrac
export type GroupeDuCode = {
  groupeId: number;
  date: string | null;
  vracArticleId: number;
  code: string;
  membres: { ligne: LigneProgramme; produit: ProduitDuCode }[];
  // pourquoi ce groupe ne se touche pas (donnees incompletes)
  invalide: string | null;
};

export function groupesDuProgramme(lignes: LigneProgramme[], articles: ArticleRegroupement[]): GroupeDuCode[] {
  const articleParId = new Map(articles.map((a) => [a.id, a]));
  const groupes = new Map<string, GroupeDuCode>();
  for (const ligne of [...lignes].sort((a, b) => a.id - b.id)) {
    if (ligne.groupe_id === null) continue;
    const article = ligne.article_id === null ? undefined : articleParId.get(ligne.article_id);
    const vracArticleId = article?.vrac_article_id ?? null;
    if (vracArticleId === null) continue;
    const codes = codesDeLaLigne(ligne);
    for (const code of new Set(codes)) {
      const cle = `${ligne.groupe_id}|${ligne.date_jour ?? ""}|${vracArticleId}|${code}`;
      let groupe = groupes.get(cle);
      if (!groupe) {
        groupe = { groupeId: ligne.groupe_id, date: ligne.date_jour, vracArticleId, code, membres: [], invalide: null };
        groupes.set(cle, groupe);
      }
      const produit = produitDuCode(ligne, code, article);
      if (!produit) {
        groupe.invalide = `la repartition des lots de la ligne ${ligne.id} est incomplete`;
        continue;
      }
      if (codes.filter((c) => c === code).length > 1) groupe.invalide = `le code est ecrit 2 fois sur la ligne ${ligne.id}`;
      groupe.membres.push({ ligne, produit });
    }
  }
  return [...groupes.values()];
}

// propre = la part de vrac du produit ; autres = les kg des autres produits que cette ligne fabrique pour eux
export type Parts = { propre: number | null; autres: number };

export function partsDuCode(membres: ProduitDuCode[]): Map<number, Parts> {
  const parts = new Map<number, Parts>();
  const porteurs = membres.filter((m) => Number(m.vrac ?? 0) > 0);
  const regroupes = membres.filter((m) => estRegroupe(m));
  const propreRegroupe = (m: ProduitDuCode) => m.part ?? kgDesCartons(m, m.cartons);
  // kg des produits regroupes, a retrouver sur la ou les lignes qui fabriquent
  let reste = arrondi2(regroupes.reduce((total, m) => total + Number(propreRegroupe(m) ?? 0), 0));
  for (const porteur of porteurs.filter((m) => m.part !== null && m.part !== undefined)) {
    const propre = Math.min(Number(porteur.part), Number(porteur.vrac));
    const autres = arrondi2(Number(porteur.vrac) - propre);
    parts.set(porteur.ligneId, { propre: arrondi2(propre), autres });
    reste = arrondi2(reste - autres);
  }
  // les lignes sans part notee (regroupement ancien) : la plus grosse porte ce qui reste
  const sansPart = porteurs.filter((m) => m.part === null || m.part === undefined).sort((a, b) => Number(b.vrac) - Number(a.vrac));
  for (const porteur of sansPart) {
    const autres = arrondi2(Math.min(Number(porteur.vrac), Math.max(0, reste)));
    parts.set(porteur.ligneId, { propre: arrondi2(Number(porteur.vrac) - autres), autres });
    reste = arrondi2(reste - autres);
  }
  for (const membre of regroupes) parts.set(membre.ligneId, { propre: propreRegroupe(membre), autres: 0 });
  for (const membre of membres) if (!parts.has(membre.ligneId)) parts.set(membre.ligneId, { propre: membre.vrac, autres: 0 });
  return parts;
}

// Un code est regroupe quand une part est notee, ou quand une ligne fabrique pour une autre qui est a 0 kg avec des cartons
export function estUnRegroupement(membres: ProduitDuCode[]): boolean {
  if (membres.some((m) => m.part !== null && m.part !== undefined)) return true;
  return membres.some((m) => estRegroupe(m)) && membres.some((m) => Number(m.vrac ?? 0) > 0);
}

// Ce que la production a deja fait d'un code sur une ligne
export type FaitsDuCode = { fabKg: number; testLabo: boolean; qualite: string[]; etapes: string[] };

export type ChangementRegroupement = {
  ligneId: number;
  produit: string;
  avant: { vrac: number | null; cartons: number | null };
  apres: { vrac: number; cartons: number | null; part: number };
};

export type PlanRegroupement =
  | { type: "rien" }
  | { type: "refus"; raison: string }
  | { type: "regrouper"; porteur: number; total: number; changements: ChangementRegroupement[] };

// La ligne qui portera le code : celle qui a deja de la Fabrication, sinon celle dont le Test labo est fait (la plus grosse), sinon la plus grosse
export function planRegroupement(groupe: GroupeDuCode, faits: Map<number, FaitsDuCode>): PlanRegroupement {
  const membres = groupe.membres.map((m) => m.produit);
  const aFabriquer = membres.filter((m) => Number(m.vrac ?? 0) > 0);
  if (aFabriquer.length < 2) return { type: "rien" };
  const fait = (ligneId: number) => faits.get(ligneId) ?? { fabKg: 0, testLabo: false, qualite: [], etapes: [] };
  // meme regle que la Fabrication du Dashboard : rien a faire quand moins de 2 lignes du code ont encore quelque chose a fabriquer
  const ouvertes = aFabriquer.filter((m) => !fait(m.ligneId).etapes.includes("vrac") && Number(m.vrac) - fait(m.ligneId).fabKg >= 1);
  if (ouvertes.length < 2) return { type: "rien" };
  if (groupe.invalide) return { type: "refus", raison: groupe.invalide };
  if (membres.some((m) => m.vrac === null)) return { type: "refus", raison: "une ligne n'a pas de quantite de vrac" };
  if (membres.some((m) => fait(m.ligneId).etapes.some((etape) => etape === "vrac" || etape === "pesage"))) {
    return { type: "refus", raison: "le Besoin est deja valide ou la Fin programme Fabrication est deja faite" };
  }
  if (membres.some((m) => fait(m.ligneId).qualite.some((q) => q === "a_recuperer" || q === "a_detruire"))) {
    return { type: "refus", raison: "un Test labo est marque a recuperer ou a detruire" };
  }
  const fabriquees = membres.filter((m) => fait(m.ligneId).fabKg > 0);
  if (fabriquees.length > 1) return { type: "refus", raison: "la Fabrication est deja saisie sur plusieurs lignes" };

  const plusGros = (liste: ProduitDuCode[]) => [...liste].sort((a, b) => Number(b.vrac) - Number(a.vrac) || a.ligneId - b.ligneId)[0];
  const testees = aFabriquer.filter((m) => fait(m.ligneId).testLabo);
  const porteur = fabriquees[0] ?? plusGros(testees.length > 0 ? testees : aFabriquer);
  const sansCartons = membres.find((m) => m.ligneId !== porteur.ligneId && Number(m.vrac) > 0 && !(Number(m.cartons ?? 0) > 0));
  if (sansCartons) return { type: "refus", raison: `${sansCartons.produit} n'a pas de cartons prevus : la ligne disparaitrait` };

  const parts = partsDuCode(membres);
  const total = arrondi2(membres.reduce((somme, m) => somme + Number(m.vrac), 0));
  const changements: ChangementRegroupement[] = [];
  for (const membre of membres) {
    const vrac = membre.ligneId === porteur.ligneId ? total : 0;
    const part = arrondi2(Number(parts.get(membre.ligneId)?.propre ?? 0));
    if (vrac === membre.vrac && part === membre.part) continue;
    changements.push({
      ligneId: membre.ligneId,
      produit: membre.produit,
      avant: { vrac: membre.vrac, cartons: membre.cartons },
      apres: { vrac, cartons: membre.cartons, part },
    });
  }
  changements.sort((a, b) => Number(b.ligneId === porteur.ligneId) - Number(a.ligneId === porteur.ligneId) || a.ligneId - b.ligneId);
  return { type: "regrouper", porteur: porteur.ligneId, total, changements };
}

// Le vrac de CHAQUE produit, comme avant le regroupement : sert a copier un programme (seules les lignes concernees sont retournees)
export function vracDOrigine(lignes: LigneProgramme[], articles: ArticleRegroupement[]): Map<number, number> {
  const differences = new Map<number, number>();
  for (const groupe of groupesDuProgramme(lignes, articles)) {
    const membres = groupe.membres.map((m) => m.produit);
    if (!estUnRegroupement(membres)) continue;
    const parts = partsDuCode(membres);
    for (const membre of membres) {
      const propre = parts.get(membre.ligneId)?.propre;
      if (propre === null || propre === undefined) continue;
      differences.set(membre.ligneId, arrondi2((differences.get(membre.ligneId) ?? 0) + propre - Number(membre.vrac ?? 0)));
    }
  }
  const resultat = new Map<number, number>();
  for (const ligne of lignes) {
    const difference = differences.get(ligne.id);
    if (!difference) continue;
    resultat.set(ligne.id, arrondi2(Number(ligne.vrac_a_fabriquer ?? 0) + difference));
  }
  return resultat;
}

// Une ligne (ou certains de ses codes) va etre SUPPRIMEE : ce que les autres lignes doivent reprendre ou rendre pour que le vrac a fabriquer reste
// juste. groupes = les groupes du programme AVANT la suppression.
export function planSuppression(
  groupes: GroupeDuCode[],
  ligneId: number,
  codes: string[]
): { ligneId: number; code: string; quantites: NouvellesQuantites }[] {
  const ajustements: { ligneId: number; code: string; quantites: NouvellesQuantites }[] = [];
  for (const groupe of groupes) {
    if (!codes.includes(groupe.code)) continue;
    const membres = groupe.membres.map((m) => m.produit);
    const supprime = membres.find((m) => m.ligneId === ligneId);
    if (!supprime || !estUnRegroupement(membres)) continue;
    const parts = partsDuCode(membres);
    const autresMembres = membres.filter((m) => m.ligneId !== ligneId);
    const sien = parts.get(ligneId)!;
    if (sien.autres > 0) {
      // la porteuse part : le plus gros produit qui reste fabrique pour les autres
      const heritier = autresMembres
        .filter((m) => estRegroupe(m))
        .sort((a, b) => Number(parts.get(b.ligneId)?.propre ?? 0) - Number(parts.get(a.ligneId)?.propre ?? 0) || a.ligneId - b.ligneId)[0];
      if (!heritier) continue;
      ajustements.push({
        ligneId: heritier.ligneId,
        code: groupe.code,
        quantites: { vrac: sien.autres, cartons: heritier.cartons, part: Number(parts.get(heritier.ligneId)?.propre ?? 0) },
      });
    } else if (estRegroupe(supprime)) {
      // un produit regroupe part : la porteuse ne fabrique plus sa part
      const porteur = autresMembres.find((m) => (parts.get(m.ligneId)?.autres ?? 0) > 0);
      if (!porteur) continue;
      const propre = Number(parts.get(porteur.ligneId)?.propre ?? 0);
      const retire = Math.min(Number(sien.propre ?? 0), Number(parts.get(porteur.ligneId)?.autres ?? 0));
      ajustements.push({
        ligneId: porteur.ligneId,
        code: groupe.code,
        quantites: { vrac: arrondi2(Number(porteur.vrac) - retire), cartons: porteur.cartons, part: propre },
      });
    }
  }
  return ajustements;
}
