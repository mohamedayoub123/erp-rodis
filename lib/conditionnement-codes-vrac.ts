import { supabaseServer } from "@/lib/supabase-server";
import { calculerConsommationVrac, type DemandeLigneCode } from "@/lib/vrac-consommation";
import { SURPLUS_MAX_CARTONS, messageVracInsuffisant, type SituationVrac } from "@/lib/vrac-surplus";
import { aujourdhuiIso, calculerClotures, datePerteDe, resteEstPerdu, type MarqueTermine } from "@/lib/vrac-perte";
import { lireLotsVracDepotBPourArticle } from "@/lib/lots-vrac-depot-b";
import {
  cartonsPuisentDansLeRecupere,
  cleStockRecupere,
  demandesSansRecupere,
  joursDePerte,
  lireStockRecupere,
  repartirVracRecupere,
  type CartonsRecents,
  type StockRecupere,
} from "@/lib/vrac-recupere-conditionnement";
import { arrondi3 } from "@/lib/arrondi";
import { decouper } from "@/lib/decouper";

// Dashboard > Conditionnement : la colonne N Lot est vide au depart, la personne choisit le ou les CODES VRAC qu'elle conditionne sur la
// ligne. La quantite de vrac consommee sur chaque code n'est plus tapee : elle se CALCULE avec les cartons produits (cartons x contenance x
// pieces par carton), plafonnee au vrac fabrique sur le code, voir lib/vrac-consommation.ts. ChoixCodeVrac.quantite = kg consommes
// (calcules a la lecture). Ici : lecture des choix, calcul des codes vrac DISPONIBLES pour une ligne, regles de controle. Table :
// conditionnement_codes_vrac (scripts/sql/create_conditionnement_codes_vrac.sql) ; sa colonne quantite_vrac n'est plus utilisee (elle doit
// rester > 0 : on y ecrit QUANTITE_VRAC_IGNOREE).

// Valeur ecrite dans conditionnement_codes_vrac.quantite_vrac pour un nouveau choix : la table impose quantite_vrac > 0 mais la quantite
// reellement consommee est calculee avec les cartons, cette valeur n'est jamais lue.
export const QUANTITE_VRAC_IGNOREE = 0.001;

export type ChoixCodeVrac = { id: number; ligneId: number; code: string; codeVrac: string; quantite: number };

export type CodeVracDisponible = {
  code: string;
  // ce qu'il reste a conditionner : vrac fabrique - quantites deja choisies - cartons deja conditionnes sous son propre code
  disponible: number;
  fabrique: number;
  derniereDate: string | null;
  // Fin programme du Conditionnement deja faite sur ce code : il reste propose tant qu'il a du vrac (ex : changer de contenance en urgence)
  clos: boolean;
  // Jour (AAAA-MM-JJ) ou le reste d'un code termine sera PERDU (Fin programme + 5 jours, lib/vrac-perte.ts) ; null si le code n'est pas termine
  perteLe: string | null;
  // false = propose parce que son vrac est au Depot B, mais son Test labo n'est pas encore saisi (signale dans la liste)
  testLaboFait: boolean;
  // part "a recuperer" comprise dans disponible (signalee dans la liste)
  recupereKg: number;
};

export type ResultatChoix =
  | { ok: true; parLigneCode: Map<string, ChoixCodeVrac[]> }
  | { ok: false; erreur: string; tableAbsente: boolean };

// "A recuperer" ne bloque pas : tout vrac disponible peut etre conditionne (demande de l'utilisateur). Seul "A detruire" bloque.
const BLOCAGES_QUALITE = new Set(["a_detruire"]);

export function cleChoix(ligneId: number, code: string): string {
  return `${ligneId}::${code}`;
}

function erreurTableAbsente(message: string | undefined): boolean {
  // "Could not find the table ... in the schema cache" (PGRST205) ou "relation ... does not exist" (42P01) : le script SQL n'est pas lance
  return /does not exist|schema cache|PGRST205|42P01/i.test(message ?? "");
}

type ChoixBrut = { id: number; programme_ligne_id: number; code: string; code_vrac: string; quantite_vrac: number | string };

function versChoix(ligne: ChoixBrut): ChoixCodeVrac {
  return {
    id: ligne.id,
    ligneId: ligne.programme_ligne_id,
    code: ligne.code,
    codeVrac: ligne.code_vrac,
    quantite: Number(ligne.quantite_vrac),
  };
}

function regrouper(lignes: ChoixCodeVrac[]): Map<string, ChoixCodeVrac[]> {
  const parLigneCode = new Map<string, ChoixCodeVrac[]>();
  for (const choix of lignes) {
    const cle = cleChoix(choix.ligneId, choix.code);
    const liste = parLigneCode.get(cle) ?? [];
    liste.push(choix);
    parLigneCode.set(cle, liste);
  }
  return parLigneCode;
}

// Les choix tels qu'ils sont ecrits dans la table (la table reste petite : une ligne par code vrac choisi), SANS la quantite calculee.
// tableAbsente = le script SQL n'a pas encore ete lance : la page se comporte alors comme avant (aucun choix, aucun blocage).
async function lireChoixBruts(): Promise<{ ok: true; choix: ChoixCodeVrac[] } | { ok: false; erreur: string; tableAbsente: boolean }> {
  const lignes: ChoixCodeVrac[] = [];
  for (let debut = 0; ; debut += 1000) {
    const { data, error } = await supabaseServer
      .from("conditionnement_codes_vrac")
      .select("id, programme_ligne_id, code, code_vrac, quantite_vrac")
      .order("id", { ascending: true })
      .range(debut, debut + 999);
    if (error) return { ok: false, erreur: error.message, tableAbsente: erreurTableAbsente(error.message) };
    const page = (data ?? []) as ChoixBrut[];
    lignes.push(...page.map(versChoix));
    if (page.length < 1000) break;
  }
  return { ok: true, choix: lignes };
}

// Tous les choix, avec dans quantite les kg de vrac CONSOMMES (cartons produits x kg par carton, plafonnes au vrac fabrique : voir
// lib/vrac-consommation.ts). Si le calcul ne peut pas se faire (lecture en erreur), les choix sont rendus sans quantite calculee plutot que de
// faire tomber la page.
export async function lireTousLesChoix(): Promise<ResultatChoix> {
  const brut = await lireChoixBruts();
  if (!brut.ok) return brut;
  try {
    return { ok: true, parLigneCode: regrouper(await calculerQuantitesDesChoix(brut.choix)) };
  } catch {
    return { ok: true, parLigneCode: regrouper(brut.choix.map((c) => ({ ...c, quantite: 0 }))) };
  }
}

export async function lireChoixLigneCode(ligneId: number, code: string): Promise<ResultatChoix> {
  const { data, error } = await supabaseServer
    .from("conditionnement_codes_vrac")
    .select("id, programme_ligne_id, code, code_vrac, quantite_vrac")
    .eq("programme_ligne_id", ligneId)
    .eq("code", code)
    .order("id", { ascending: true });
  if (error) return { ok: false, erreur: error.message, tableAbsente: erreurTableAbsente(error.message) };
  return { ok: true, parLigneCode: regrouper(((data ?? []) as ChoixBrut[]).map(versChoix)) };
}

// Lot affiche dans le titre des fiches Conditionnement et Emballage : le ou les codes vrac choisis (colonne N Lot du Dashboard), sinon le code
// programme (ou, pour un lien sans code, les codes de la ligne). Un code choisi REMPLACE le code programme.
export async function lotDuTitre(ligneId: number, code: string, numeroLot: string | null): Promise<string> {
  const resultat = await lireChoixLigneCode(ligneId, code);
  const choisis = resultat.ok
    ? [...new Set([...resultat.parLigneCode.values()].flat().map((choix) => choix.codeVrac))].join(", ")
    : "";
  return choisis || code || numeroLot || "";
}

// Lecture groupee : les paquets de valeurs sont lus EN PARALLELE (pages de 1000 lignes comprises)
async function lireParPaquetsEnParallele<T>(table: string, colonnes: string, colonneFiltre: string, valeurs: (number | string)[], taille = 100): Promise<T[]> {
  const parPaquet = await Promise.all(
    decouper([...new Set(valeurs)], taille).map(async (paquet) => {
      const lignes: T[] = [];
      for (let debut = 0; ; debut += 1000) {
        const { data, error } = await supabaseServer
          .from(table)
          .select(colonnes)
          .in(colonneFiltre, paquet)
          .order("id", { ascending: true })
          .range(debut, debut + 999);
        if (error) throw new Error(error.message);
        const page = (data ?? []) as T[];
        lignes.push(...page);
        if (page.length < 1000) break;
      }
      return lignes;
    })
  );
  return parPaquet.flat();
}

// Code sous lequel une entree de cartons compte pour sa ligne : son propre code ; une ancienne entree sans code (code vide) compte pour le
// code de la ligne quand elle n'en a qu'un (ou "-" quand elle n'en a aucun), sinon elle n'est rattachee a aucun code.
export function codeEffectifEntree(codeEntree: string | null, numeroLotLigne: string | null): string {
  const propre = (codeEntree ?? "").trim();
  if (propre) return propre;
  const codes = (numeroLotLigne ?? "").split(",").map((c) => c.trim()).filter(Boolean);
  if (codes.length === 1) return codes[0];
  return codes.length === 0 ? "-" : "";
}

// Les choix d'une ligne pour un code, avec les kg consommes. A la difference de lireTousLesChoix, une lecture en erreur est JETEE : sert a
// decider si un code peut etre retire, un "0 kg" du a une panne ne doit pas passer pour "pas utilise".
export async function lireChoixAvecKgSurs(ligneId: number, code: string): Promise<ChoixCodeVrac[]> {
  const brut = await lireChoixBruts();
  if (!brut.ok) throw new Error(brut.erreur);
  return (await calculerQuantitesDesChoix(brut.choix, true)).filter((c) => c.ligneId === ligneId && c.code === code);
}

// Les kg de vrac consommes par chaque choix, calcules avec les cartons des lignes concernees et le vrac fabrique sur chaque code vrac choisi
async function calculerQuantitesDesChoix(choix: ChoixCodeVrac[], lectureStricte = false): Promise<ChoixCodeVrac[]> {
  if (choix.length === 0) return choix;
  const ligneIds = [...new Set(choix.map((c) => c.ligneId))];
  const codesVrac = [...new Set(choix.map((c) => c.codeVrac))];

  const [lignes, entreesCarton, entreesVrac] = await Promise.all([
    lireParPaquetsEnParallele<{ id: number; article_id: number | null; numero_lot: string | null }>("programme_lignes", "id, article_id, numero_lot", "id", ligneIds),
    lireParPaquetsEnParallele<{ programme_ligne_id: number; code: string | null; quantite: number | string | null; created_at?: string | null }>(
      "production_carton_entries",
      "id, programme_ligne_id, code, quantite, created_at",
      "programme_ligne_id",
      ligneIds
    ),
    lireParPaquetsEnParallele<{ code: string | null; quantite: number | string | null }>("production_vrac_entries", "id, code, quantite", "code", codesVrac, 50),
  ]);
  const articleIds = lignes.map((l) => l.article_id).filter((id): id is number => id !== null);
  const articles = await lireParPaquetsEnParallele<ArticleInfo>("articles", "id, nom_article, vrac_article_id, contenance, piece_par_carton", "id", articleIds, 150);

  const articleParId = new Map(articles.map((a) => [a.id, a]));
  const ligneParId = new Map(lignes.map((l) => [l.id, l]));

  const cartonsParLigneCode = new Map<string, DemandeLigneCode>();
  const cartonsRecents: CartonsRecents[] = [];
  for (const entree of entreesCarton) {
    const ligne = ligneParId.get(entree.programme_ligne_id);
    const code = codeEffectifEntree(entree.code, ligne?.numero_lot ?? null);
    if (!code) continue;
    const cle = `${entree.programme_ligne_id}::${code}`;
    const existante = cartonsParLigneCode.get(cle) ?? {
      ligneId: entree.programme_ligne_id,
      code,
      cartons: 0,
      kgParCarton: kgParCarton(ligne?.article_id ? articleParId.get(ligne.article_id) : undefined),
    };
    existante.cartons += Number(entree.quantite ?? 0);
    cartonsParLigneCode.set(cle, existante);
    if (cartonsPuisentDansLeRecupere(entree.created_at)) {
      cartonsRecents.push({ ligneId: entree.programme_ligne_id, code, kg: Number(entree.quantite ?? 0) * existante.kgParCarton, jour: String(entree.created_at).slice(0, 10) });
    }
  }

  const fabriqueParCodeVrac = new Map<string, number>();
  for (const entree of entreesVrac) {
    const code = (entree.code ?? "").trim();
    if (code) fabriqueParCodeVrac.set(code, (fabriqueParCodeVrac.get(code) ?? 0) + Number(entree.quantite ?? 0));
  }

  const choixMoteur = choix.map((c) => ({ id: c.id, ligneId: c.ligneId, code: c.code, codeVrac: c.codeVrac }));
  const demandes = [...cartonsParLigneCode.values()];
  // Ce qui est pris sur le vrac "a recuperer" (lib/vrac-recupere-conditionnement.ts), puis le reste sur le vrac fabrique
  const articleVracDeLigne = (ligneId: number) => articleParId.get(ligneParId.get(ligneId)?.article_id ?? -1)?.vrac_article_id ?? null;
  const recupere = repartirVracRecupere({
    choix: choixMoteur,
    demandes,
    recents: cartonsRecents,
    fabriqueParCodeVrac,
    // a l'affichage, une lecture en erreur ne doit pas casser le Dashboard
    stock:
      cartonsRecents.length === 0
        ? new Map()
        : await lireStockRecupere(ligneIds.map(articleVracDeLigne).filter((id): id is number => id !== null)).catch((erreur) => {
            if (lectureStricte) throw erreur;
            return new Map<string, StockRecupere>();
          }),
    articleVracDeLigne,
  });
  const resultat = calculerConsommationVrac({ choix: choixMoteur, demandes: demandesSansRecupere(demandes, recupere), fabriqueParCodeVrac });
  return choix.map((c) => ({ ...c, quantite: arrondi3((resultat.parChoix.get(c.id) ?? 0) + (recupere.parChoix.get(c.id) ?? 0)) }));
}

async function lirePar<T>(table: string, colonnes: string, ligneIds: number[]): Promise<T[]> {
  const lignes: T[] = [];
  for (const ids of decouper(ligneIds, 100)) {
    for (let debut = 0; ; debut += 1000) {
      const { data, error } = await supabaseServer
        .from(table)
        .select(colonnes)
        .in("programme_ligne_id", ids)
        .order("id", { ascending: true })
        .range(debut, debut + 999);
      if (error) throw new Error(error.message);
      const page = (data ?? []) as T[];
      lignes.push(...page);
      if (page.length < 1000) break;
    }
  }
  return lignes;
}

export type ArticleInfo = {
  id: number;
  nom_article: string | null;
  vrac_article_id: number | null;
  contenance: number | null;
  piece_par_carton: number | null;
};

export function kgParCarton(article: ArticleInfo | undefined): number {
  const contenance = Number(article?.contenance ?? 0);
  const pieces = Number(article?.piece_par_carton ?? 0);
  return contenance > 0 && pieces > 0 ? contenance * pieces : 0;
}

export type CodesVracPrets =
  | { ok: true; codes: CodeVracDisponible[]; vracNom: string | null; kgParCarton: number }
  | { ok: false; message: string };

// Les codes vrac que cette ligne peut conditionner : ceux du VRAC de son article (ex : LAIT WHITE SECRET 200 ml -> "vrac lait white secret", donc
// aussi les codes fabriques pour le 300 ml et le 500 ml) qui ont encore du vrac : fabrique (Fabrication ENTREE) ou "a recuperer" (module Vrac a
// recuperer, lib/vrac-recupere-conditionnement.ts), sauf statut "A detruire". Le Test labo n'arrete PAS le Conditionnement quand le vrac du code
// est au Depot B (demande de l'utilisateur) : un code fabrique sans Test labo est propose s'il a du stock au Depot B (et signale), sinon il ne
// l'est pas. Le reste fabrique de chaque code = vrac fabrique (entrees Fabrication, recuperations comprises) - vrac DEJA
// CONSOMME par les cartons produits (cartons x contenance x pieces par carton, plafonne au vrac fabrique : lib/vrac-consommation.ts). Un code
// dont le Conditionnement est termine (Fin programme) reste propose tant qu'il a du vrac : une nouvelle ligne peut le conditionner (autre
// contenance en urgence), ses cartons retirent alors le vrac qui reste.
export async function lireCodesVracPrets(ligneId: number): Promise<CodesVracPrets> {
  const { data: ligneData, error: ligneErreur } = await supabaseServer
    .from("programme_lignes")
    .select("id, article_id")
    .eq("id", ligneId)
    .maybeSingle();
  if (ligneErreur) return { ok: false, message: ligneErreur.message };
  const ligne = ligneData as { id: number; article_id: number | null } | null;
  if (!ligne) return { ok: false, message: "Ligne introuvable (page pas a jour, recharge-la)." };
  if (!ligne.article_id) return { ok: false, message: "Cette ligne n'a pas d'article : impossible de savoir quel vrac utiliser." };
  return lireCodesVracPretsPourArticle(ligne.article_id);
}

// Meme calcul pour un ARTICLE (sans ligne de programme) : sert a la fiche "+" du Conditionnement, avant que sa ligne soit creee.
export async function lireCodesVracPretsPourArticle(articleId: number): Promise<CodesVracPrets> {
  const { data: articleData, error: articleErreur } = await supabaseServer
    .from("articles")
    .select("id, nom_article, vrac_article_id, contenance, piece_par_carton")
    .eq("id", articleId)
    .maybeSingle();
  if (articleErreur) return { ok: false, message: articleErreur.message };
  const article = articleData as ArticleInfo | null;
  if (!article?.vrac_article_id) {
    return { ok: false, message: `L'article ${article?.nom_article ?? ""} n'a pas de vrac associe (fiche article).`.replace("  ", " ") };
  }
  const vracArticleId = article.vrac_article_id;

  const [{ data: vracArticleData }, { data: articlesVracData, error: articlesErreur }] = await Promise.all([
    supabaseServer.from("articles").select("id, nom_article").eq("id", vracArticleId).maybeSingle(),
    supabaseServer
      .from("articles")
      .select("id, nom_article, vrac_article_id, contenance, piece_par_carton")
      .eq("vrac_article_id", vracArticleId),
  ]);
  if (articlesErreur) return { ok: false, message: articlesErreur.message };
  const articlesDuVrac = (articlesVracData ?? []) as ArticleInfo[];
  const articleParId = new Map(articlesDuVrac.map((a) => [a.id, a]));
  const vracNom = (vracArticleData as { nom_article: string } | null)?.nom_article ?? null;

  // Les lignes de programme de tous les articles qui partagent ce vrac
  const lignesDuVrac: { id: number; article_id: number; numero_lot: string | null }[] = [];
  for (const ids of decouper(articlesDuVrac.map((a) => a.id), 50)) {
    for (let debut = 0; ; debut += 1000) {
      const { data, error } = await supabaseServer
        .from("programme_lignes")
        .select("id, article_id, numero_lot")
        .in("article_id", ids)
        .order("id", { ascending: false })
        .range(debut, debut + 999);
      if (error) return { ok: false, message: error.message };
      const page = (data ?? []) as typeof lignesDuVrac;
      lignesDuVrac.push(...page);
      if (page.length < 1000 || lignesDuVrac.length >= 4000) break;
    }
  }
  const ligneIds = lignesDuVrac.map((l) => l.id);
  const articleDeLigne = new Map(lignesDuVrac.map((l) => [l.id, articleParId.get(l.article_id)]));

  let entreesVrac: { programme_ligne_id: number; code: string | null; quantite: number | string | null; date_jour: string | null }[];
  let entreesCarton: { programme_ligne_id: number; code: string | null; quantite: number | string | null; created_at?: string | null }[];
  let rapports: { programme_ligne_id: number; code: string | null; utilisateur_test_labo: string | null; disposition_qualite: string | null }[];
  let termines: MarqueTermine[];
  let stockRecupere: Map<string, StockRecupere>;
  try {
    [entreesVrac, entreesCarton, rapports, termines, stockRecupere] = await Promise.all([
      lirePar<(typeof entreesVrac)[number]>("production_vrac_entries", "id, programme_ligne_id, code, quantite, date_jour", ligneIds),
      lirePar<(typeof entreesCarton)[number]>("production_carton_entries", "id, programme_ligne_id, code, quantite, created_at", ligneIds),
      lirePar<(typeof rapports)[number]>("production_rapports", "id, programme_ligne_id, code, utilisateur_test_labo, disposition_qualite", ligneIds),
      lirePar<(typeof termines)[number]>("production_code_termine", "id, programme_ligne_id, code, stage, termine_date", ligneIds),
      // lecture en erreur : le vrac "a recuperer" n'est pas propose, le reste de la liste continue de marcher
      lireStockRecupere([vracArticleId]).catch(() => new Map<string, StockRecupere>()),
    ]);
  } catch (erreur) {
    return { ok: false, message: erreur instanceof Error ? erreur.message : "Lecture impossible." };
  }

  const tousLesChoix = await lireChoixBruts();
  if (!tousLesChoix.ok) {
    return {
      ok: false,
      message: tousLesChoix.tableAbsente
        ? "Le script SQL create_conditionnement_codes_vrac.sql n'a pas encore ete lance dans Supabase."
        : tousLesChoix.erreur,
    };
  }
  const ligneIdsDuVrac = new Set(ligneIds);
  const choixDuVrac = tousLesChoix.choix.filter((c) => ligneIdsDuVrac.has(c.ligneId));

  type Suivi = { fabrique: number; derniereDate: string | null; testLabo: boolean; bloque: boolean };
  const parCode = new Map<string, Suivi>();
  const suivi = (code: string) => {
    let s = parCode.get(code);
    if (!s) { s = { fabrique: 0, derniereDate: null, testLabo: false, bloque: false }; parCode.set(code, s); }
    return s;
  };

  for (const entree of entreesVrac) {
    const code = (entree.code ?? "").trim();
    if (!code) continue;
    const s = suivi(code);
    s.fabrique += Number(entree.quantite ?? 0);
    const date = entree.date_jour ? String(entree.date_jour).slice(0, 10) : null;
    if (date && (!s.derniereDate || date > s.derniereDate)) s.derniereDate = date;
  }
  for (const rapport of rapports) {
    const code = (rapport.code ?? "").trim();
    if (!code || !parCode.has(code)) continue;
    const s = suivi(code);
    if ((rapport.utilisateur_test_labo ?? "").trim()) s.testLabo = true;
    if (rapport.disposition_qualite && BLOCAGES_QUALITE.has(rapport.disposition_qualite)) s.bloque = true;
  }

  // Vrac consomme par code : cartons produits x kg par carton sur chaque ligne (les choix de code vrac, et pour une ligne SANS choix son propre
  // code comme avant), plafonne au vrac fabrique - voir lib/vrac-consommation.ts
  const numeroLotDeLigne = new Map(lignesDuVrac.map((l) => [l.id, l.numero_lot]));
  const demandes = new Map<string, DemandeLigneCode>();
  const cartonsRecents: CartonsRecents[] = [];
  for (const entree of entreesCarton) {
    const code = codeEffectifEntree(entree.code, numeroLotDeLigne.get(entree.programme_ligne_id) ?? null);
    if (!code) continue;
    const cle = cleChoix(entree.programme_ligne_id, code);
    const existante = demandes.get(cle) ?? {
      ligneId: entree.programme_ligne_id,
      code,
      cartons: 0,
      kgParCarton: kgParCarton(articleDeLigne.get(entree.programme_ligne_id)),
    };
    existante.cartons += Number(entree.quantite ?? 0);
    demandes.set(cle, existante);
    if (cartonsPuisentDansLeRecupere(entree.created_at)) {
      cartonsRecents.push({ ligneId: entree.programme_ligne_id, code, kg: Number(entree.quantite ?? 0) * existante.kgParCarton, jour: String(entree.created_at).slice(0, 10) });
    }
  }
  const choixMoteur = choixDuVrac.map((c) => ({ id: c.id, ligneId: c.ligneId, code: c.code, codeVrac: c.codeVrac }));
  const fabriqueParCodeVrac = new Map([...parCode].map(([code, s]) => [code, s.fabrique]));
  const repartition = repartirVracRecupere({
    choix: choixMoteur,
    demandes: [...demandes.values()],
    recents: cartonsRecents,
    fabriqueParCodeVrac,
    pertes: joursDePerte(lignesDuVrac, termines, choixMoteur),
    stock: stockRecupere,
    articleVracDeLigne: () => vracArticleId,
  });
  const consommation = calculerConsommationVrac({ choix: choixMoteur, demandes: demandesSansRecupere([...demandes.values()], repartition), fabriqueParCodeVrac });
  // Les codes qui n'ont QUE du vrac a recuperer (aucune Fabrication) entrent aussi dans la liste
  for (const recupere of stockRecupere.values()) {
    if ([...parCode.keys()].some((code) => code.toUpperCase() === recupere.code.toUpperCase())) continue;
    const s = suivi(recupere.code);
    s.derniereDate = recupere.dateFabrication;
    s.bloque = rapports.some((r) => (r.code ?? "").trim() === recupere.code && BLOCAGES_QUALITE.has(r.disposition_qualite ?? ""));
  }

  // Un code est propose tant qu'il reste de quoi faire au moins un carton de cette ligne ET au moins 5 % de ce qui a ete fabrique : en dessous,
  // ce sont les pertes habituelles d'un lot deja conditionne (sinon des centaines de vieux codes avec quelques kg seraient proposes). Un code
  // termine (Fin programme) reste propose tant qu'il a du vrac : voir plus haut. Le vrac "a recuperer" n'a pas cette regle des 5 %.
  // Un code termine depuis 5 jours ou plus n'a plus de vrac FABRIQUE a conditionner : son reste est PERDU (lib/vrac-perte.ts)
  // Code termine = Conditionnement fini ("Fin programme") sur les lignes qui ont pris son vrac
  const clotures = calculerClotures(lignesDuVrac, termines, choixMoteur);
  const aujourdhui = aujourdhuiIso();
  const seuilCarton = Math.max(kgParCarton(article), 1);
  // Le vrac fabrique d'un code SANS Test labo ne passe que s'il est au Depot B (lu seulement s'il y en a ; lecture en erreur = pas propose)
  const codesAuDepotB = new Set<string>();
  if ([...parCode.values()].some((s) => s.fabrique > 0 && !s.testLabo && !s.bloque)) {
    const depotB = await lireLotsVracDepotBPourArticle(articleId);
    if (depotB.ok) for (const lot of depotB.lots) if (lot.fabriqueKg > 0) codesAuDepotB.add(lot.code);
  }
  const codes: CodeVracDisponible[] = [];
  for (const [code, s] of parCode) {
    if (s.bloque) continue;
    const cleRecupere = cleStockRecupere(vracArticleId, code);
    const recupereKg = arrondi3(Math.max(0, (stockRecupere.get(cleRecupere)?.kg ?? 0) - (repartition.parStock.get(cleRecupere) ?? 0)));
    const dateCloture = clotures.get(code) ?? null;
    const perdu = dateCloture !== null && resteEstPerdu(dateCloture, aujourdhui);
    let fabriqueKg = 0;
    if (s.fabrique > 0 && !perdu && (s.testLabo || codesAuDepotB.has(code))) {
      fabriqueKg = arrondi3(s.fabrique - (consommation.parCodeVrac.get(code)?.consomme ?? 0));
      if (recupereKg <= 0 && fabriqueKg < s.fabrique * 0.05) continue;
    }
    const disponible = arrondi3(fabriqueKg + recupereKg);
    if (disponible < seuilCarton) continue;
    codes.push({
      code,
      disponible,
      recupereKg,
      fabrique: arrondi3(s.fabrique),
      derniereDate: s.derniereDate,
      clos: clotures.has(code),
      perteLe: dateCloture && !perdu ? datePerteDe(dateCloture) : null,
      testLaboFait: s.testLabo || s.fabrique <= 0,
    });
  }
  // Les codes en cours d'abord (du plus recent au plus ancien), puis les codes dont le Conditionnement est termine
  codes.sort(
    (a, b) =>
      Number(a.clos) - Number(b.clos) ||
      (b.derniereDate ?? "").localeCompare(a.derniereDate ?? "") ||
      a.code.localeCompare(b.code)
  );

  return { ok: true, codes, vracNom, kgParCarton: kgParCarton(article) };
}

export { SURPLUS_MAX_CARTONS };

// Situation du vrac des codes choisis par une ligne pour un code, AVANT une saisie de cartons : ce qu'il reste, le surplus deja saisi et le nombre
// de cartons qu'on peut encore ajouter sans surplus. Sert au refus a l'enregistrement (messageSiVracInsuffisant) ET au message affiche tout de
// suite dans les formulaires du Conditionnement (lib/vrac-surplus.ts). Tient compte de TOUT ce qui est deja consomme sur ces codes (autres lignes,
// autres fournees, ancien fonctionnement). null = pas de controle : la ligne n'a pas de code vrac choisi (ancien fonctionnement) ou le calcul ne
// peut pas se faire (lecture en erreur).
export async function lireSituationVrac(ligneId: number, code: string): Promise<SituationVrac | null> {
  if (!code) return null;
  try {
    const choixLigne = await lireChoixLigneCode(ligneId, code);
    if (!choixLigne.ok) return null;
    const choixDeLaLigne = choixLigne.parLigneCode.get(cleChoix(ligneId, code)) ?? [];
    if (choixDeLaLigne.length === 0) return null;
    // Tous les choix qui touchent ces codes vrac, et les autres codes vrac de ces memes lignes (une ligne a plusieurs codes les remplit dans l'ordre)
    const codesVrac = new Set(choixDeLaLigne.map((c) => c.codeVrac));
    const choixConnus = new Map<number, ChoixCodeVrac>(choixDeLaLigne.map((c) => [c.id, c]));
    for (let tour = 0; tour < 4; tour++) {
      const avant = choixConnus.size;
      const parCode = await lireParPaquetsEnParallele<ChoixBrut>(
        "conditionnement_codes_vrac",
        "id, programme_ligne_id, code, code_vrac, quantite_vrac",
        "code_vrac",
        [...codesVrac],
        50
      );
      const lignesTouchees = [...new Set([ligneId, ...parCode.map((c) => c.programme_ligne_id)])];
      const parLigne = await lireParPaquetsEnParallele<ChoixBrut>(
        "conditionnement_codes_vrac",
        "id, programme_ligne_id, code, code_vrac, quantite_vrac",
        "programme_ligne_id",
        lignesTouchees
      );
      for (const brut of [...parCode, ...parLigne]) {
        const unChoix = versChoix(brut);
        choixConnus.set(unChoix.id, unChoix);
        codesVrac.add(unChoix.codeVrac);
      }
      if (choixConnus.size === avant) break;
    }

    // Lignes de l'ancien fonctionnement (sans choix) qui consomment leur propre code : celles dont le numero de lot contient un de ces codes
    const lignesAncien = new Map<number, { id: number; article_id: number | null; numero_lot: string | null }>();
    const lignesParCodeVrac = await Promise.all(
      [...codesVrac].map(async (codeVrac) => {
        const { data } = await supabaseServer.from("programme_lignes").select("id, article_id, numero_lot").ilike("numero_lot", `%${codeVrac}%`);
        return (data ?? []) as { id: number; article_id: number | null; numero_lot: string | null }[];
      })
    );
    for (const l of lignesParCodeVrac.flat()) lignesAncien.set(l.id, l);
    // Ces lignes ont peut-etre choisi un AUTRE code vrac : sans leurs choix, leurs cartons seraient retires du vrac de leur code de programme,
    // qu'elles n'ont pas pris
    const choixDesAutresLignes = await lireParPaquetsEnParallele<ChoixBrut>(
      "conditionnement_codes_vrac",
      "id, programme_ligne_id, code, code_vrac, quantite_vrac",
      "programme_ligne_id",
      [...lignesAncien.keys()]
    );
    for (const brut of choixDesAutresLignes) choixConnus.set(brut.id, versChoix(brut));
    const tousLesChoix = [...choixConnus.values()];
    const ligneIds = [...new Set([ligneId, ...tousLesChoix.map((c) => c.ligneId), ...lignesAncien.keys()])];

    const [lignes, entreesCarton, entreesVrac, termines] = await Promise.all([
      lireParPaquetsEnParallele<{ id: number; article_id: number | null; numero_lot: string | null }>("programme_lignes", "id, article_id, numero_lot", "id", ligneIds),
      lireParPaquetsEnParallele<{ programme_ligne_id: number; code: string | null; quantite: number | string | null; created_at?: string | null }>(
        "production_carton_entries",
        "id, programme_ligne_id, code, quantite, created_at",
        "programme_ligne_id",
        ligneIds
      ),
      lireParPaquetsEnParallele<{ code: string | null; quantite: number | string | null }>("production_vrac_entries", "id, code, quantite", "code", [...codesVrac], 50),
      lireParPaquetsEnParallele<MarqueTermine>("production_code_termine", "id, programme_ligne_id, code, stage, termine_date", "programme_ligne_id", ligneIds),
    ]);
    const articles = await lireParPaquetsEnParallele<ArticleInfo>(
      "articles",
      "id, nom_article, vrac_article_id, contenance, piece_par_carton",
      "id",
      lignes.map((l) => l.article_id).filter((id): id is number => id !== null),
      150
    );
    const articleParId = new Map(articles.map((a) => [a.id, a]));
    const ligneParId = new Map(lignes.map((l) => [l.id, l]));
    const kgCarton = (id: number) => {
      const articleId = ligneParId.get(id)?.article_id;
      return kgParCarton(articleId ? articleParId.get(articleId) : undefined);
    };
    const kgParCartonLigne = kgCarton(ligneId);
    if (!(kgParCartonLigne > 0)) return null;

    const demandes = new Map<string, DemandeLigneCode>();
    const cartonsRecents: CartonsRecents[] = [];
    for (const entree of entreesCarton) {
      const codeEntree = codeEffectifEntree(entree.code, ligneParId.get(entree.programme_ligne_id)?.numero_lot ?? null);
      if (!codeEntree) continue;
      const cle = cleChoix(entree.programme_ligne_id, codeEntree);
      const existante = demandes.get(cle) ?? { ligneId: entree.programme_ligne_id, code: codeEntree, cartons: 0, kgParCarton: kgCarton(entree.programme_ligne_id) };
      existante.cartons += Number(entree.quantite ?? 0);
      demandes.set(cle, existante);
      if (cartonsPuisentDansLeRecupere(entree.created_at)) {
        cartonsRecents.push({ ligneId: entree.programme_ligne_id, code: codeEntree, kg: Number(entree.quantite ?? 0) * existante.kgParCarton, jour: String(entree.created_at).slice(0, 10) });
      }
    }
    const fabriqueParCodeVrac = new Map<string, number>();
    for (const entree of entreesVrac) {
      const codeVrac = (entree.code ?? "").trim();
      if (codeVrac) fabriqueParCodeVrac.set(codeVrac, (fabriqueParCodeVrac.get(codeVrac) ?? 0) + Number(entree.quantite ?? 0));
    }
    const choixMoteur = tousLesChoix.map((c) => ({ id: c.id, ligneId: c.ligneId, code: c.code, codeVrac: c.codeVrac }));

    // Ce qui est deja pris sur le vrac "a recuperer" ne pese plus sur le vrac fabrique (lib/vrac-recupere-conditionnement.ts)
    const articleVracDeLigne = (id: number) => articleParId.get(ligneParId.get(id)?.article_id ?? -1)?.vrac_article_id ?? null;
    const articleVrac = articleVracDeLigne(ligneId);
    const stock = articleVrac ? await lireStockRecupere([articleVrac]) : new Map<string, StockRecupere>();
    const pertes = joursDePerte(lignes, termines, choixMoteur);
    const repartition = repartirVracRecupere({ choix: choixMoteur, demandes: [...demandes.values()], recents: cartonsRecents, fabriqueParCodeVrac, pertes, stock, articleVracDeLigne });
    const calculer = (liste: DemandeLigneCode[]) => calculerConsommationVrac({ choix: choixMoteur, demandes: demandesSansRecupere(liste, repartition), fabriqueParCodeVrac });

    const avantSaisie = calculer([...demandes.values()]);
    const cleCible = cleChoix(ligneId, code);
    const surplusDejaKg = avantSaisie.exces.get(cleCible) ?? 0;

    // Cartons qu'on peut encore ajouter sans surplus : on ajoute un nombre enorme de cartons, tout ce qui depasse devient du surplus, donc
    // capacite = surplus deja la + cartons ajoutes - surplus apres. Au-dela de cette capacite le surplus augmente carton pour carton.
    const GRAND_NOMBRE_CARTONS = 1000000;
    const avecGrandNombre = new Map(demandes);
    const demandeCible = demandes.get(cleCible) ?? { ligneId, code, cartons: 0, kgParCarton: kgParCartonLigne };
    avecGrandNombre.set(cleCible, { ...demandeCible, cartons: demandeCible.cartons + GRAND_NOMBRE_CARTONS });
    const apresGrandNombre = calculer([...avecGrandNombre.values()]);
    const capaciteKg = Math.max(0, surplusDejaKg + GRAND_NOMBRE_CARTONS * kgParCartonLigne - (apresGrandNombre.exces.get(cleCible) ?? 0));

    const codesDeLaLigne = [...new Set(choixDeLaLigne.map((c) => c.codeVrac))];
    // Le vrac "a recuperer" qui reste sur les codes choisis s'ajoute a ce qu'on peut conditionner. Un code perdu qui a du vrac a recuperer :
    // son reste fabrique ne compte plus (comme dans la liste des codes)
    const aujourdhui = aujourdhuiIso();
    let recupereLibreKg = 0;
    let fabriquePerduKg = 0;
    for (const codeVrac of codesDeLaLigne) {
      const cle = articleVrac ? cleStockRecupere(articleVrac, codeVrac) : "";
      if (!stock.has(cle)) continue;
      recupereLibreKg += Math.max(0, (stock.get(cle)?.kg ?? 0) - (repartition.parStock.get(cle) ?? 0));
      const jourPerte = pertes.get(codeVrac);
      if (jourPerte && jourPerte <= aujourdhui) fabriquePerduKg += avantSaisie.parCodeVrac.get(codeVrac)?.reste ?? 0;
    }
    return {
      kgParCarton: kgParCartonLigne,
      resteKg: codesDeLaLigne.reduce((somme, codeVrac) => somme + (avantSaisie.parCodeVrac.get(codeVrac)?.reste ?? 0), 0) - fabriquePerduKg + recupereLibreKg,
      surplusDejaCartons: surplusDejaKg / kgParCartonLigne,
      capaciteCartons: (Math.max(0, capaciteKg - fabriquePerduKg) + recupereLibreKg) / kgParCartonLigne,
      codes: codesDeLaLigne,
    };
  } catch {
    return null;
  }
}

// Fiche "+" du Conditionnement SANS maximum de cartons (voir lib/limites-saisie-production.ts) : le vrac du code doit pouvoir faire ces cartons.
// Meme regles que la liste des codes vrac du Conditionnement (vrac fabrique ou "a recuperer" qui reste, pas "A detruire") :
// un code qui n'y figure pas n'a pas de vrac utilisable. Aucun surplus tolere ici. Une verification impossible (lecture en erreur, article ou
// contenance inconnus) refuse aussi la saisie : sans maximum, on ne laisse jamais passer une saisie qu'on n'a pas pu verifier.
export async function messageSiVracInsuffisantFichePlus(articleId: number | null, code: string, cartons: number): Promise<string | null> {
  if (!(cartons > 0)) return null;
  if (!articleId) return "Choisis l'article : sans lui on ne peut pas verifier le vrac du code.";
  if (!code) return "Indique le N de lot : sans lui on ne peut pas verifier le vrac.";
  const prets = await lireCodesVracPretsPourArticle(articleId);
  if (!prets.ok) return `Impossible de verifier le vrac du code ${code} : ${prets.message}`;
  if (!(prets.kgParCarton > 0)) return "Impossible de verifier le vrac : la fiche de l'article n'a pas sa contenance ou son nombre de pieces par carton.";
  const dispo = prets.codes.find((c) => c.code === code);
  if (!dispo) {
    return `Pas de vrac utilisable pour le code ${code} : il faut qu'il lui reste du vrac au Depot B (assez pour au moins un carton) et qu'il ne soit pas "a detruire" au Test labo.`;
  }
  const besoinKg = cartons * prets.kgParCarton;
  if (besoinKg <= dispo.disponible + 1e-6) return null;
  const formater = (valeur: number) => valeur.toLocaleString("fr-FR", { maximumFractionDigits: 2 });
  const cartonsPossibles = Math.max(0, Math.floor(dispo.disponible / prets.kgParCarton + 1e-9));
  return (
    `Pas possible : il reste ${formater(dispo.disponible)} kg de vrac sur le code ${code} (environ ${formater(cartonsPossibles)} cartons) ` +
    `et tu veux faire ${formater(cartons)} cartons (${formater(besoinKg)} kg).`
  );
}

// Controle du Conditionnement : ajouter cartonsAjoutes cartons sur (ligne, code) est-il possible avec le vrac des codes choisis ? Renvoie le
// message de refus (le vrac est insuffisant) ou null : le surplus total de la ligne ne depasse jamais SURPLUS_MAX_CARTONS. Pas de controle
// quand la ligne n'a pas de code vrac choisi (ancien fonctionnement) ou quand le calcul ne peut pas se faire (lecture en erreur).
export async function messageSiVracInsuffisant(ligneId: number, code: string, cartonsAjoutes: number): Promise<string | null> {
  if (!(cartonsAjoutes > 0) || !code) return null;
  const situation = await lireSituationVrac(ligneId, code);
  return situation ? messageVracInsuffisant(situation, cartonsAjoutes) : null;
}

// Pour le controle du Conditionnement : parmi ces codes vrac, lesquels sont maintenant marques "A detruire" au Test labo
// (le statut peut changer apres le choix).
export async function codesVracBloquesParQualite(codes: string[]): Promise<string[]> {
  if (codes.length === 0) return [];
  const bloques = new Set<string>();
  for (const lot of decouper([...new Set(codes)], 50)) {
    const { data } = await supabaseServer
      .from("production_rapports")
      .select("code, disposition_qualite")
      .in("code", lot)
      .in("disposition_qualite", [...BLOCAGES_QUALITE]);
    for (const ligne of (data ?? []) as { code: string }[]) bloques.add(ligne.code);
  }
  return [...bloques];
}
