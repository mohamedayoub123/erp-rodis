import { supabaseServer } from "@/lib/supabase-server";
import { SOURCE_VRAC_PRODUCTION, lireDepotBId } from "@/lib/vrac-stock-depot-b";
import { kgParCarton, type ArticleInfo } from "@/lib/conditionnement-codes-vrac";

// Fiche "+" du Conditionnement : le N de lot se CHOISIT dans la liste des lots qui ont du stock de vrac au Depot B pour le produit choisi
// (le vrac fabrique entre au Depot B sous l'article vrac du produit, numero de lot = le code : lib/vrac-stock-depot-b.ts). Un lot qui n'a pas
// de stock au Depot B (ou un lot qui n'existe pas) n'est ni propose ni accepte a l'enregistrement.

export type LotVracDepotB = {
  code: string;
  // stock de vrac qui reste au Depot B sur ce code (kg)
  stockKg: number;
  // nombre de cartons que ce stock permet de faire pour le produit choisi (null si sa contenance / ses pieces par carton sont inconnues)
  cartonsPossibles: number | null;
  dateFabrication: string | null;
  // vrac du Test labo "A recuperer" : il est au Depot B mais n'est pas du vrac a conditionner
  aRecuperer: boolean;
};

export type LotsVracDepotB =
  | { ok: true; lots: LotVracDepotB[]; vracNom: string | null; kgParCarton: number }
  | { ok: false; message: string };

// En dessous, le stock n'est que de l'arrondi (les quantites du Depot B ont 2 decimales)
const STOCK_MIN_KG = 0.01;
const MARQUE_A_RECUPERER = "Fabrication vrac A recuperer";

const arrondi2 = (valeur: number) => Math.round(valeur * 100) / 100;

type LigneStockVrac = {
  numero_lot: string | null;
  date_fabrication: string | null;
  qte_entree: number | string | null;
  qte_sortie: number | string | null;
  note: string | null;
};

// Les lots (un par numero de lot) du Depot B qui ont du stock de vrac pour le produit : lecture seule du miroir de production.
export async function lireLotsVracDepotBPourArticle(articleId: number): Promise<LotsVracDepotB> {
  const { data: articleData, error: articleErreur } = await supabaseServer
    .from("articles")
    .select("id, nom_article, vrac_article_id, contenance, piece_par_carton")
    .eq("id", articleId)
    .maybeSingle();
  if (articleErreur) return { ok: false, message: articleErreur.message };
  const article = articleData as ArticleInfo | null;
  if (!article) return { ok: false, message: "Article introuvable." };
  if (!article.vrac_article_id) {
    return { ok: false, message: `L'article ${article.nom_article ?? ""} n'a pas de vrac associe (fiche article).`.replace("  ", " ") };
  }

  const depotBId = await lireDepotBId();
  if (!depotBId) return { ok: false, message: "Depot B introuvable." };

  const lignes: LigneStockVrac[] = [];
  for (let debut = 0; ; debut += 1000) {
    const { data, error } = await supabaseServer
      .from("lots_stock")
      .select("id, numero_lot, date_fabrication, qte_entree, qte_sortie, note")
      .eq("source_import", SOURCE_VRAC_PRODUCTION)
      .eq("depot_id", depotBId)
      .eq("article_id", article.vrac_article_id)
      .order("id", { ascending: true })
      .range(debut, debut + 999);
    if (error) return { ok: false, message: error.message };
    const page = (data ?? []) as LigneStockVrac[];
    lignes.push(...page);
    if (page.length < 1000) break;
  }

  const { data: vracData } = await supabaseServer.from("articles").select("nom_article").eq("id", article.vrac_article_id).maybeSingle();
  const vracNom = (vracData as { nom_article: string | null } | null)?.nom_article ?? null;

  const parCode = new Map<string, { solde: number; dateFabrication: string | null; aRecuperer: boolean }>();
  for (const ligne of lignes) {
    const code = (ligne.numero_lot ?? "").trim();
    if (!code) continue;
    const suivi = parCode.get(code) ?? { solde: 0, dateFabrication: null, aRecuperer: false };
    suivi.solde += Number(ligne.qte_entree ?? 0) - Number(ligne.qte_sortie ?? 0);
    const date = ligne.date_fabrication ? String(ligne.date_fabrication).slice(0, 10) : null;
    if (date && (!suivi.dateFabrication || date > suivi.dateFabrication)) suivi.dateFabrication = date;
    if ((ligne.note ?? "").includes(MARQUE_A_RECUPERER)) suivi.aRecuperer = true;
    parCode.set(code, suivi);
  }

  const kgCarton = kgParCarton(article);
  const lots: LotVracDepotB[] = [];
  for (const [code, suivi] of parCode) {
    const stockKg = arrondi2(suivi.solde);
    if (stockKg < STOCK_MIN_KG) continue;
    lots.push({
      code,
      stockKg,
      cartonsPossibles: kgCarton > 0 ? Math.floor(stockKg / kgCarton + 1e-9) : null,
      dateFabrication: suivi.dateFabrication,
      aRecuperer: suivi.aRecuperer,
    });
  }
  // Les plus recents d'abord
  lots.sort((a, b) => (b.dateFabrication ?? "").localeCompare(a.dateFabrication ?? "") || a.code.localeCompare(b.code));

  return { ok: true, lots, vracNom, kgParCarton: kgCarton };
}

// Controle a l'enregistrement d'une fiche "+" du Conditionnement : le N de lot doit etre un lot qui a du stock de vrac au Depot B pour ce
// produit. Renvoie le message de refus, ou null si le lot est bon. Une verification impossible (lecture en erreur) refuse aussi : on ne laisse
// jamais passer un lot qu'on n'a pas pu verifier.
export async function messageSiLotPasAuDepotB(articleId: number | null, numeroLot: string): Promise<string | null> {
  const code = numeroLot.trim();
  if (!articleId) return "Choisis le produit dans la liste : sans lui on ne peut pas verifier le N de lot.";
  if (!code) return "Choisis un N de lot dans la liste (les lots qui ont du stock de vrac au Depot B).";
  const resultat = await lireLotsVracDepotBPourArticle(articleId);
  if (!resultat.ok) return `Impossible de verifier le N de lot ${code} : ${resultat.message}`;
  if (resultat.lots.some((lot) => lot.code === code)) return null;
  if (resultat.lots.length === 0) {
    return `Le N de lot ${code} n'a pas de stock au Depot B : aucun lot de ce produit n'a de stock de vrac au Depot B${resultat.vracNom ? ` (vrac : ${resultat.vracNom})` : ""}.`;
  }
  const propositions = resultat.lots.slice(0, 8).map((lot) => lot.code).join(", ");
  return (
    `Le N de lot ${code} n'a pas de stock de vrac au Depot B pour ce produit. Choisis un lot dans la liste ` +
    `(lots avec du stock au Depot B : ${propositions}${resultat.lots.length > 8 ? ", ..." : ""}).`
  );
}
