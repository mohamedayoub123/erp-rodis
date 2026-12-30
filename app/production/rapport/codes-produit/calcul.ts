// Rapport Production > Codes par produit : pour chaque produit cherche, tous ses codes avec le vrac fabrique (kg), les cartons fabriques
// (Conditionnement) et ce qu'il reste en stock. Calcul pur, les lectures sont dans page.tsx.
import { codeEffectifEntree } from "@/lib/conditionnement-codes-vrac";
import { portionsCartons, vracDonne, type VracsDonnes } from "@/lib/cartons-par-code-vrac";

export type ArticleProduit = { id: number; nom_article: string; vrac_article_id: number | null };
export type LigneProduit = { id: number; article_id: number | null; numero_lot: string | null };
export type Saisie = { programme_ligne_id: number; code: string | null; quantite: number | string | null; date_jour: string | null };
export type LotStock = {
  article_id: number | null;
  numero_lot: string | null;
  date_fabrication: string | null;
  qte_entree: number | string | null;
  qte_sortie: number | string | null;
};

export type LigneCode = {
  cle: string;
  produit: string;
  code: string;
  // jour de fabrication du code : premiere saisie de vrac, sinon de cartons, sinon date de fabrication du lot en stock
  date: string | null;
  vracKg: number;
  // le meme vrac peut servir a 2 contenances : sert a ne le compter qu'une fois dans le total
  cleVrac: string;
  cartons: number;
  stock: number;
};

const arrondi = (valeur: number) => Math.round(valeur * 100) / 100;
const jour = (date: string | null) => (date ? date.slice(0, 10) : null);
const plusTot = (a: string | null, b: string | null) => (!a ? b : !b || a <= b ? a : b);

export function calculerCodesProduit(params: {
  // les articles cherches
  produits: ArticleProduit[];
  // tous les articles qui partagent leur vrac (les cherches compris)
  articlesDuVrac: ArticleProduit[];
  // lignes de programme de tous ces articles
  lignes: LigneProduit[];
  vrac: Saisie[];
  cartons: Saisie[];
  lots: LotStock[];
  vracsDonnes: VracsDonnes;
}): LigneCode[] {
  const produitParId = new Map(params.produits.map((a) => [a.id, a]));
  const articleParId = new Map(params.articlesDuVrac.map((a) => [a.id, a]));
  const ligneParId = new Map(params.lignes.map((l) => [l.id, l]));
  const cleVracDe = (articleId: number, code: string) => {
    const groupe = code === "-" ? null : articleParId.get(articleId)?.vrac_article_id;
    return `${groupe ? `v${groupe}` : `a${articleId}`}|${code.toUpperCase()}`;
  };

  type EnCours = { articleId: number; code: string; cartons: number; stock: number; dateCartons: string | null; dateLot: string | null };
  const parCode = new Map<string, EnCours>();
  const ligneDe = (articleId: number, code: string) => {
    const cle = `${articleId}|${code.toUpperCase()}`;
    let ligne = parCode.get(cle);
    if (!ligne) {
      ligne = { articleId, code, cartons: 0, stock: 0, dateCartons: null, dateLot: null };
      parCode.set(cle, ligne);
    }
    return ligne;
  };

  const vracParCode = new Map<string, { kg: number; date: string | null }>();
  for (const saisie of params.vrac) {
    const ligne = ligneParId.get(saisie.programme_ligne_id);
    if (!ligne?.article_id) continue;
    const code = codeEffectifEntree(saisie.code, ligne.numero_lot);
    if (!code) continue;
    const cle = cleVracDe(ligne.article_id, code);
    const total = vracParCode.get(cle) ?? { kg: 0, date: null };
    vracParCode.set(cle, { kg: total.kg + Number(saisie.quantite ?? 0), date: plusTot(total.date, jour(saisie.date_jour)) });
    // un vrac fabrique pour ce produit fait sortir son code, meme avant le premier carton
    if (produitParId.has(ligne.article_id)) ligneDe(ligne.article_id, code);
  }

  // Cartons par (ligne, code du programme), puis ranges sous le code vrac donne au Conditionnement : meme regle que Suivi Production
  const parLigneCode = new Map<string, { ligneId: number; articleId: number; code: string; cartons: number; date: string | null }>();
  for (const saisie of params.cartons) {
    const ligne = ligneParId.get(saisie.programme_ligne_id);
    if (!ligne?.article_id || !produitParId.has(ligne.article_id)) continue;
    const code = codeEffectifEntree(saisie.code, ligne.numero_lot);
    if (!code) continue;
    const cle = `${ligne.id}|${code}`;
    const total = parLigneCode.get(cle) ?? { ligneId: ligne.id, articleId: ligne.article_id, code, cartons: 0, date: null };
    total.cartons += Number(saisie.quantite ?? 0);
    total.date = plusTot(total.date, jour(saisie.date_jour));
    parLigneCode.set(cle, total);
  }
  for (const total of parLigneCode.values()) {
    const portions = portionsCartons(
      total.code,
      { cartonDemande: 0, cartonFabrique: total.cartons, cartonEmballe: 0 },
      vracDonne(params.vracsDonnes, total.ligneId, total.code)
    );
    for (const portion of portions) {
      const ligne = ligneDe(total.articleId, portion.code);
      ligne.cartons += portion.cartonFabrique;
      ligne.dateCartons = plusTot(ligne.dateCartons, total.date);
    }
  }

  const stockParCode = new Map<string, { articleId: number; code: string; reste: number; date: string | null }>();
  for (const lot of params.lots) {
    const code = (lot.numero_lot ?? "").trim();
    if (!code || !lot.article_id || !produitParId.has(lot.article_id)) continue;
    const cle = `${lot.article_id}|${code.toUpperCase()}`;
    const total = stockParCode.get(cle) ?? { articleId: lot.article_id, code, reste: 0, date: null };
    total.reste += Number(lot.qte_entree ?? 0) - Number(lot.qte_sortie ?? 0);
    if (Number(lot.qte_entree ?? 0) > 0) total.date = plusTot(total.date, jour(lot.date_fabrication));
    stockParCode.set(cle, total);
  }
  for (const [cle, total] of stockParCode) {
    // un code jamais produit dans Suivi Production (ancien stock importe) ne sort que s'il lui reste du stock
    if (!parCode.has(cle) && Math.abs(total.reste) < 0.001) continue;
    const ligne = ligneDe(total.articleId, total.code);
    ligne.stock = total.reste;
    ligne.dateLot = total.date;
  }

  return [...parCode].map(([cle, ligne]) => {
    const cleVrac = cleVracDe(ligne.articleId, ligne.code);
    const vrac = vracParCode.get(cleVrac);
    return {
      cle,
      produit: produitParId.get(ligne.articleId)?.nom_article ?? "-",
      code: ligne.code,
      date: vrac?.date ?? ligne.dateCartons ?? ligne.dateLot,
      vracKg: arrondi(vrac?.kg ?? 0),
      cleVrac,
      cartons: arrondi(ligne.cartons),
      stock: arrondi(ligne.stock),
    };
  });
}
