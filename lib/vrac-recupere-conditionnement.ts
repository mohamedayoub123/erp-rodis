import { supabaseServer } from "@/lib/supabase-server";
import { SOURCE_VRAC_A_RECUPERER } from "@/lib/vrac-a-recuperer";
import { calculerConsommationVrac, cleLigneCode, type ChoixPourConsommation, type DemandeLigneCode } from "@/lib/vrac-consommation";
import { calculerClotures, datePerteDe, type LigneNumeroLot, type MarqueTermine } from "@/lib/vrac-perte";

// VRAC "A RECUPERER" UTILISE AU CONDITIONNEMENT (demande de l'utilisateur : tout vrac disponible au Depot B doit pouvoir etre conditionne,
// meme le vrac a recuperer). Le vrac fabrique d'un code sort d'abord ; ce que les cartons demandent EN PLUS est pris sur le stock "a recuperer"
// du meme code (module Vrac a recuperer, meme article vrac). Le stock baisse par une ligne de sortie recalculee avec la production
// (lib/vrac-stock-depot-b.ts), comme pour le vrac fabrique : corriger ou effacer des cartons la remet juste.

// Source des lignes de sortie recalculees (lots_stock)
export const SOURCE_CONDITIONNEMENT_RECUPERATION = "web:conditionnement-recuperation";
export const NOTE_CONDITIONNEMENT_RECUPERATION = "Vrac a recuperer - utilise au Conditionnement (recalcule automatiquement)";

// Reprise par une nouvelle Fabrication ("Code vrac recupere")
const SOURCE_REPRISE_FABRICATION = "web:fabrication-recuperation";

// Seuls les cartons saisis a partir de ce moment puisent dans le vrac a recuperer. Avant, ce vrac ne pouvait pas etre conditionne : les anciens
// cartons d'un code (souvent faits AVANT que son reste soit mis en recuperation) ne doivent pas le retirer apres coup.
export const DEBUT_VRAC_RECUPERE_AU_CONDITIONNEMENT = "2026-12-07T14:41:00Z";

export function cartonsPuisentDansLeRecupere(saisiLe: string | null | undefined): boolean {
  return !!saisiLe && Date.parse(saisiLe) >= Date.parse(DEBUT_VRAC_RECUPERE_AU_CONDITIONNEMENT);
}

export type StockRecupere = {
  articleId: number;
  // ecriture du code dans le module
  code: string;
  // kg mis en recuperation, moins ce que des Fabrications ont repris (les cartons ne sont pas encore retires ici)
  kg: number;
  // kg deja sortis pour des cartons (lignes recalculees)
  sortiCartons: number;
  dateFabrication: string | null;
};

export function cleStockRecupere(articleId: number, code: string): string {
  return `${articleId}|${code.trim().toUpperCase()}`;
}

type LigneStock = {
  article_id: number;
  numero_lot: string | null;
  qte_entree: number | string | null;
  qte_sortie: number | string | null;
  source_import: string | null;
  date_fabrication: string | null;
};

// Le stock "a recuperer" du Depot B par (article vrac, code). articleIds absent = tous les articles.
export async function lireStockRecupere(articleIds?: number[]): Promise<Map<string, StockRecupere>> {
  const stock = new Map<string, StockRecupere>();
  if (articleIds && articleIds.length === 0) return stock;
  const { data: depot } = await supabaseServer.from("depots").select("id").ilike("nom", "Depot B").maybeSingle();
  const depotBId = (depot as { id: number } | null)?.id ?? null;
  if (!depotBId) throw new Error("Depot B introuvable.");

  const lignes: LigneStock[] = [];
  const paquets: (number[] | null)[] = [];
  if (!articleIds) paquets.push(null);
  else {
    const uniques = [...new Set(articleIds)];
    for (let i = 0; i < uniques.length; i += 100) paquets.push(uniques.slice(i, i + 100));
  }
  for (const paquet of paquets) {
    for (let debut = 0; ; debut += 1000) {
      let requete = supabaseServer
        .from("lots_stock")
        .select("id, article_id, numero_lot, qte_entree, qte_sortie, source_import, date_fabrication")
        .eq("depot_id", depotBId)
        .in("source_import", [SOURCE_VRAC_A_RECUPERER, SOURCE_REPRISE_FABRICATION, SOURCE_CONDITIONNEMENT_RECUPERATION]);
      if (paquet) requete = requete.in("article_id", paquet);
      const { data, error } = await requete.order("id", { ascending: true }).range(debut, debut + 999);
      if (error) throw new Error(error.message);
      const page = (data ?? []) as LigneStock[];
      lignes.push(...page);
      if (page.length < 1000) break;
    }
  }

  // Un code n'est "a recuperer" que s'il a ete enregistre dans le module
  for (const ligne of lignes) {
    const code = (ligne.numero_lot ?? "").trim();
    if (ligne.source_import !== SOURCE_VRAC_A_RECUPERER || !code) continue;
    const cle = cleStockRecupere(ligne.article_id, code);
    if (!stock.has(cle)) stock.set(cle, { articleId: ligne.article_id, code, kg: 0, sortiCartons: 0, dateFabrication: null });
  }
  for (const ligne of lignes) {
    const suivi = stock.get(cleStockRecupere(ligne.article_id, ligne.numero_lot ?? ""));
    if (!suivi) continue;
    if (ligne.source_import === SOURCE_CONDITIONNEMENT_RECUPERATION) {
      suivi.sortiCartons += Number(ligne.qte_sortie ?? 0) - Number(ligne.qte_entree ?? 0);
      continue;
    }
    suivi.kg += Number(ligne.qte_entree ?? 0) - Number(ligne.qte_sortie ?? 0);
    const date = ligne.date_fabrication ? String(ligne.date_fabrication).slice(0, 10) : null;
    if (ligne.source_import === SOURCE_VRAC_A_RECUPERER && date && date > (suivi.dateFabrication ?? "")) suivi.dateFabrication = date;
  }
  for (const suivi of stock.values()) suivi.kg = Math.max(0, Math.round(suivi.kg * 1000) / 1000);
  return stock;
}

export type RepartitionRecupere = {
  // kg pris par cle de stock (cleStockRecupere), et les "ligne::code" qui y ont puise
  parStock: Map<string, number>;
  lignesParStock: Map<string, string[]>;
  // kg pris par "ligne::code" et par choix de code vrac
  parLigneCode: Map<string, number>;
  parChoix: Map<number, number>;
};

// Une fournee de cartons qui peut puiser dans le vrac a recuperer (saisie depuis le debut) : kg demandes et jour de la saisie
export type CartonsRecents = { ligneId: number; code: string; kg: number; jour: string };

// Code vrac -> jour a partir duquel son reste FABRIQUE est perdu (Conditionnement termine, lib/vrac-perte.ts)
export function joursDePerte(lignes: LigneNumeroLot[], termines: MarqueTermine[], choix: ChoixPourConsommation[]): Map<string, string> {
  return new Map([...calculerClotures(lignes, termines, choix)].map(([code, jour]) => [code, datePerteDe(jour)]));
}

type Consommation = {
  choix: ChoixPourConsommation[];
  // TOUS les cartons, par (ligne, code)
  demandes: DemandeLigneCode[];
  recents: CartonsRecents[];
  fabriqueParCodeVrac: Map<string, number>;
  pertes?: Map<string, string>;
};

// Les kg des cartons recents que le vrac FABRIQUE ne couvre pas, par "ligne::code". Les anciens cartons se servent d'abord, puis les recents
// prennent ce qui reste ; apres la perte, le reste fabrique d'un code perdu n'est plus utilisable.
function excesDesCartonsRecents({ choix, demandes, recents, fabriqueParCodeVrac, pertes = new Map() }: Consommation): Map<string, number> {
  const recentsParCle = new Map<string, number>();
  for (const r of recents) recentsParCle.set(cleLigneCode(r.ligneId, r.code), (recentsParCle.get(cleLigneCode(r.ligneId, r.code)) ?? 0) + r.kg);
  const anciennes = demandes.map((d) => ({
    ligneId: d.ligneId,
    code: d.code,
    cartons: d.cartons * d.kgParCarton - Math.max(0, recentsParCle.get(cleLigneCode(d.ligneId, d.code)) ?? 0),
    kgParCarton: 1,
  }));
  const restes = (parCodeVrac: Map<string, { reste: number }>) => new Map([...parCodeVrac].map(([code, bilan]) => [code, bilan.reste]));
  let reste = restes(calculerConsommationVrac({ choix, demandes: anciennes, fabriqueParCodeVrac }).parCodeVrac);

  const premierCode = new Map<string, string>();
  for (const unChoix of [...choix].sort((a, b) => a.id - b.id)) {
    const cle = cleLigneCode(unChoix.ligneId, unChoix.code);
    if (!premierCode.has(cle)) premierCode.set(cle, unChoix.codeVrac);
  }
  const apresLaPerte = (r: CartonsRecents) => {
    const jourPerte = pertes.get(premierCode.get(cleLigneCode(r.ligneId, r.code)) ?? r.code);
    return !!jourPerte && r.jour >= jourPerte;
  };

  const exces = new Map<string, number>();
  for (const perte of [false, true]) {
    const parCle = new Map<string, DemandeLigneCode>();
    for (const r of recents.filter((x) => apresLaPerte(x) === perte)) {
      const cle = cleLigneCode(r.ligneId, r.code);
      const demande = parCle.get(cle) ?? { ligneId: r.ligneId, code: r.code, cartons: 0, kgParCarton: 1 };
      demande.cartons += r.kg;
      parCle.set(cle, demande);
    }
    if (parCle.size === 0) continue;
    const disponible = new Map([...reste].map(([code, kg]) => [code, perte && pertes.has(code) ? 0 : kg]));
    const resultat = calculerConsommationVrac({ choix, demandes: [...parCle.values()], fabriqueParCodeVrac: disponible });
    for (const [cle, kg] of resultat.exces) exces.set(cle, (exces.get(cle) ?? 0) + kg);
    reste = restes(resultat.parCodeVrac);
  }
  return exces;
}

// Ce que les cartons demandent encore au vrac FABRIQUE, une fois retire ce qui a ete pris sur le vrac a recuperer
export function demandesSansRecupere(demandes: DemandeLigneCode[], repartition: RepartitionRecupere): DemandeLigneCode[] {
  return demandes.map((d) => {
    const pris = repartition.parLigneCode.get(cleLigneCode(d.ligneId, d.code)) ?? 0;
    return pris > 0 ? { ...d, cartons: Math.max(0, d.cartons * d.kgParCarton - pris), kgParCarton: 1 } : d;
  });
}

// Calcul pur. Chaque ligne prend sur les codes vrac qu'elle a choisis (dans l'ordre), sinon sur son propre code.
export function repartirVracRecupere(
  params: Consommation & { stock: Map<string, StockRecupere>; articleVracDeLigne: (ligneId: number) => number | null }
): RepartitionRecupere {
  const resultat: RepartitionRecupere = { parStock: new Map(), lignesParStock: new Map(), parLigneCode: new Map(), parChoix: new Map() };
  if (params.recents.length === 0 || params.stock.size === 0) return resultat;
  const reste = new Map([...params.stock].map(([cle, suivi]) => [cle, suivi.kg]));
  const choixParLigneCode = new Map<string, typeof params.choix>();
  for (const unChoix of [...params.choix].sort((a, b) => a.id - b.id)) {
    const cle = `${unChoix.ligneId}::${unChoix.code}`;
    choixParLigneCode.set(cle, [...(choixParLigneCode.get(cle) ?? []), unChoix]);
  }

  // Ordre stable (par ligne) : le meme calcul donne toujours le meme resultat
  const demandes = [...excesDesCartonsRecents(params)].sort(
    (a, b) => Number(a[0].split("::")[0]) - Number(b[0].split("::")[0]) || a[0].localeCompare(b[0])
  );
  for (const [cle, exces] of demandes) {
    let besoin = exces;
    if (!(besoin > 0.0005)) continue;
    const ligneId = Number(cle.slice(0, cle.indexOf("::")));
    const articleId = params.articleVracDeLigne(ligneId);
    if (!articleId) continue;
    const choix = choixParLigneCode.get(cle);
    const cibles = choix
      ? choix.map((c) => ({ choixId: c.id as number | null, codeVrac: c.codeVrac }))
      : [{ choixId: null, codeVrac: cle.slice(cle.indexOf("::") + 2) }];
    for (const cible of cibles) {
      const cleStock = cleStockRecupere(articleId, cible.codeVrac);
      const pris = Math.min(besoin, reste.get(cleStock) ?? 0);
      if (!(pris > 0.0005)) continue;
      reste.set(cleStock, (reste.get(cleStock) ?? 0) - pris);
      besoin -= pris;
      resultat.parStock.set(cleStock, (resultat.parStock.get(cleStock) ?? 0) + pris);
      resultat.lignesParStock.set(cleStock, [...(resultat.lignesParStock.get(cleStock) ?? []), cle]);
      resultat.parLigneCode.set(cle, (resultat.parLigneCode.get(cle) ?? 0) + pris);
      if (cible.choixId !== null) resultat.parChoix.set(cible.choixId, (resultat.parChoix.get(cible.choixId) ?? 0) + pris);
    }
  }
  return resultat;
}
