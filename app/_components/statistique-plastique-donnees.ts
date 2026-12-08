// Statistique des articles plastiques : lectures et calculs.

import { type TransferOrderEnCours, lireTransferOrdersEnCoursDepot, type TransferOrdersArticle } from "@/lib/transfer-orders-en-cours";
import {
  type TiLivre,
  type CommandeArticle,
  type ResteCumule,
  lireLivraisonsDepotFVersDepotE,
  calculerResteCumule,
  lireQuantiteCommande,
} from "@/lib/livraisons-depot-f-vers-e";
import { supabaseServer } from "@/lib/supabase-server";
import { CATEGORIE_PLASTIQUE } from "@/app/production-plastique/shared";
import { formaterNombre } from "@/lib/formats";
import { lireStockMpDepotE } from "@/lib/lot-balances-mp";
import { separerUtilisations } from "@/lib/utilisation-article";
import { familyRank } from "@/lib/gamme-families";

// Statistique Article Plastique (E3) : page production-plastique/statistique. La copie qui existait dans Rapport MP
// (stock/matiere-premiere/rapport/plastique) a ete retiree (demande explicite : c'etait la meme page).

type StockActuelMpRpcRow = {
  article_id: number;
  nom_article: string;
  categorie: string | null;
  sous_famille: string | null;
  unite: string | null;
  stock_actuel: number;
};

type ArticleDetailRow = {
  id: number;
  sous_famille: string | null;
  min_stock: number | null;
  max_stock: number | null;
  gamme: string | null;
  avis_fabrication: string | null;
  utilisation: string | null;
  // Colonnes ajoutees par scripts/sql/add_machine_cavites_articles_matiere_premiere.sql
  machine_plastique?: string | null;
  nb_cavites?: number | null;
  // Colonne ajoutee par scripts/sql/add_type_machine_plastique.sql
  type_machine_plastique?: string | null;
};

export type PlastiqueRow = {
  article_id: number;
  nom_article: string;
  categorie: string | null;
  // Type du ou des produits finis dont la recette de conditionnement contient cet article
  // (ex: "Gel douche", "Clarifiant") ; vide si l'article n'est dans aucune recette.
  types_produit: string[];
  // Champ "Utilisation" de l'article (Articles Matiere Premiere) : les produits auxquels il sert, UN PAR ELEMENT (ils sont
  // souvent saisis sur plusieurs lignes ou colles les uns aux autres, voir separerUtilisations)
  utilisations: string[];
  unite: string | null;
  gamme: string | null;
  // Stock du Depot E MOINS ce que les Transfer Orders (TO) partis du Depot E vont encore en sortir : c'est ce chiffre qui
  // sert aux couleurs, a "Demarrer la production ?", a l'export et a la commande enregistree (Save)
  stock_actuel: number;
  // Stock reel du Depot E avant de deduire les TO, la quantite deduite (TO approuves : quantite restante reservee ; TO en
  // attente : quantite demandee) et les TO concernes
  stock_depot_e: number;
  to_deduits: number;
  tos: TransferOrderEnCours[];
  min_stock: number | null;
  max_stock: number | null;
  avis_fabrication: string | null;
  // Saisis a la main : machine sur laquelle l'article travaille (vide = aucune) et cavites du moule
  machine: string | null;
  nb_cavites: number | null;
  // Procede de fabrication choisi a la main : INJECTION, SOUFFLAGE ou PET (null = non renseigne)
  type_machine: string | null;
  // RESTE a fabriquer, CUMULE : ce qui restait des commandes precedentes + chaque nouvelle commande enregistree (Save) MOINS ce qui
  // est deja arrive au Depot E depuis (Transfer Invoice valides du Depot F au Depot E) ; null = l'article n'est dans aucune commande
  a_fabriquer: string | null;
  // Total des commandes enregistrees de cet article, ce qui est deja livre du Depot F au Depot E depuis la premiere, les TI
  // concernes et les commandes (code + quantite) qui le contiennent
  commande_qt: string | null;
  livre_a_e: number;
  tis: TiLivre[];
  commandes: CommandeArticle[];
};

// "gel douche" -> "Gel douche" (articles.type_article est saisi a la main, casse variable).
function typeAffiche(type: string): string {
  const propre = type.trim();
  return propre ? propre.charAt(0).toUpperCase() + propre.slice(1).toLowerCase() : "";
}

// Types des produits finis qui utilisent chaque article plastique : on cherche l'article dans
// les recettes de CONDITIONNEMENT (recettes_pf des produits finis, nature differente de "vrac"),
// puis on prend le type (clarifiant, gel douche...) de chaque produit fini trouve.
async function fetchTypesParArticlePlastique(articleIds: number[]): Promise<Map<number, string[]>> {
  const resultat = new Map<number, string[]>();
  if (articleIds.length === 0) return resultat;

  // article plastique -> produits finis (recettes)
  const produitsParArticle = new Map<number, Set<number>>();
  const tailleLot = 50;
  for (let i = 0; i < articleIds.length; i += tailleLot) {
    const lot = articleIds.slice(i, i + tailleLot);
    const taillePage = 1000;
    for (let depart = 0; ; depart += taillePage) {
      const { data, error } = await supabaseServer
        .from("recettes_pf")
        .select("id, article_pf_id, article_mp_id")
        .in("article_mp_id", lot)
        .order("id", { ascending: true })
        .range(depart, depart + taillePage - 1);
      if (error) return resultat;
      const page = (data ?? []) as { id: number; article_pf_id: number; article_mp_id: number }[];
      for (const ligne of page) {
        const set = produitsParArticle.get(ligne.article_mp_id) ?? new Set<number>();
        set.add(ligne.article_pf_id);
        produitsParArticle.set(ligne.article_mp_id, set);
      }
      if (page.length < taillePage) break;
    }
  }

  // produit fini -> type (seulement les produits finis : la recette de conditionnement)
  const idsProduits = [...new Set([...produitsParArticle.values()].flatMap((s) => [...s]))];
  const typeParProduit = new Map<number, string>();
  for (let i = 0; i < idsProduits.length; i += 200) {
    const { data, error } = await supabaseServer
      .from("articles")
      .select("id, nature, type_article")
      .in("id", idsProduits.slice(i, i + 200));
    if (error) return resultat;
    for (const produit of (data ?? []) as { id: number; nature: string | null; type_article: string | null }[]) {
      if (produit.nature === "vrac") continue;
      const type = typeAffiche(produit.type_article ?? "");
      if (type) typeParProduit.set(produit.id, type);
    }
  }

  for (const [articleId, produits] of produitsParArticle) {
    const types = [...new Set([...produits].map((id) => typeParProduit.get(id)).filter((t): t is string => !!t))];
    types.sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }));
    resultat.set(articleId, types);
  }
  return resultat;
}

// Sous-type precis (sous_famille) deja normalise au catalogue (CAPSULE,
// FLACON, FLACON PET, POT, POT PET...) - FLACON et FLACON PET restent
// distincts ici (demande explicite : l'ordre de tri doit pouvoir les
// distinguer), contrairement a normalizeCategoriePlastique
// (production-plastique/shared.ts) qui n'a plus besoin de les fusionner
// non plus depuis que le catalogue est normalise.
export function displayCategorie(categorie: string | null): string {
  return categorie || "-";
}

// Ordre d'affichage demande explicitement : Flacon, Pot, Capsule, Flacon
// PET - tout le reste (Topette...) vient apres, triees entre elles par nom.
// POT PET place juste apres FLACON PET (meme logique : variante PET
// distincte de sa famille de base, voir displayCategorie).
const CATEGORIE_SORT_ORDER = ["FLACON", "POT", "CAPSULE", "FLACON PET", "POT PET"];

function categorieSortIndex(categorie: string | null): number {
  const index = CATEGORIE_SORT_ORDER.indexOf(displayCategorie(categorie));
  return index === -1 ? CATEGORIE_SORT_ORDER.length : index;
}

// stock_actuel_mp_rows() renvoie une ligne par article MP (2700+) - un
// simple .rpc() sans .range() plafonne silencieusement a 1000 lignes
// (limite par defaut Supabase/PostgREST), qui coupait la table AVANT
// d'atteindre la plupart des articles plastique (aucun ordre garanti sur
// une fonction SQL sans ORDER BY) - cette page revenait vide. Meme
// pagination que fetchAllRows ailleurs dans l'appli.
async function fetchAllStockActuelMpRows(): Promise<{ rows: StockActuelMpRpcRow[]; error: string | null }> {
  const pageSize = 1000;
  const rows: StockActuelMpRpcRow[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await supabaseServer.rpc("stock_actuel_mp_rows").range(from, from + pageSize - 1);
    if (error) return { rows: [], error: error.message };
    const chunk = (data ?? []) as StockActuelMpRpcRow[];
    rows.push(...chunk);
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return { rows, error: null };
}

const COLONNES_DETAIL = "id, sous_famille, min_stock, max_stock, gamme, avis_fabrication, utilisation";

// Lit les details des articles plastique avec Machine/Cavites et Type de machine ; tant qu'un script SQL
// n'a pas ete lance (colonnes absentes), relit sans ces colonnes pour que la page reste utilisable.
async function lireDetailsPlastique(): Promise<{
  data: ArticleDetailRow[] | null;
  error: string | null;
  machineCavitesPret: boolean;
  typeMachinePret: boolean;
}> {
  const avecTypeMachine = await supabaseServer
    .from("articles_matiere_premiere")
    .select(`${COLONNES_DETAIL}, machine_plastique, nb_cavites, type_machine_plastique`)
    .eq("categorie", CATEGORIE_PLASTIQUE);
  if (!avecTypeMachine.error) {
    return {
      data: avecTypeMachine.data as unknown as ArticleDetailRow[],
      error: null,
      machineCavitesPret: true,
      typeMachinePret: true,
    };
  }

  const complet = await supabaseServer
    .from("articles_matiere_premiere")
    .select(`${COLONNES_DETAIL}, machine_plastique, nb_cavites`)
    .eq("categorie", CATEGORIE_PLASTIQUE);
  if (!complet.error) {
    return {
      data: complet.data as unknown as ArticleDetailRow[],
      error: null,
      machineCavitesPret: true,
      typeMachinePret: false,
    };
  }

  const simple = await supabaseServer
    .from("articles_matiere_premiere")
    .select(COLONNES_DETAIL)
    .eq("categorie", CATEGORIE_PLASTIQUE);
  return {
    data: simple.error ? null : (simple.data as unknown as ArticleDetailRow[]),
    error: simple.error?.message ?? null,
    machineCavitesPret: false,
    typeMachinePret: false,
  };
}

// "A fabriquer" = ce qui a ete commande et pas encore livre : TOUTES les commandes enregistrees (bouton Save) s'additionnent (un
// nouveau Save s'AJOUTE a ce qu'il reste, il ne remplace pas - demande explicite) ; avant la premiere commande, la colonne est vide.
// Ce qui est deja arrive au Depot E depuis (Transfer Invoice valides du Depot F au Depot E) est lu en meme temps : le reste BAISSE
// a chaque livraison, voir calculerResteCumule. Une erreur de lecture est remontee (jamais un reste a fabriquer qui ignore une
// commande ou ce qui est deja livre). Une commande supprimee ne compte plus ; plus la plus ancienne commande est vieille, plus il y a de
// Transfer Invoice a relire : supprimer les commandes terminees garde la page legere.
async function lireCommandesEnregistrees(): Promise<{
  code: string | null;
  parArticle: Map<number, ResteCumule>;
  erreur: string | null;
}> {
  const parArticle = new Map<number, ResteCumule>();

  try {
    // 1. toutes les commandes, de la plus ancienne a la plus recente
    const commandes: { id: number; code: string; created_at: string }[] = [];
    for (let debut = 0; ; debut += 1000) {
      const { data, error } = await supabaseServer
        .from("commandes_article_plastique")
        .select("id, code, created_at")
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(debut, debut + 999);
      if (error) throw new Error(error.message);
      const page = (data ?? []) as typeof commandes;
      commandes.push(...page);
      if (page.length < 1000) break;
    }
    if (commandes.length === 0) return { code: null, parArticle, erreur: null };

    // 2. leurs lignes (une par article), regroupees par article dans l'ordre des commandes
    const commandeParId = new Map(commandes.map((commande, rang) => [commande.id, { ...commande, rang }]));
    const parArticleCommandes = new Map<number, (CommandeArticle & { rang: number })[]>();
    for (let i = 0; i < commandes.length; i += 50) {
      const ids = commandes.slice(i, i + 50).map((commande) => commande.id);
      for (let debut = 0; ; debut += 1000) {
        const { data, error } = await supabaseServer
          .from("commandes_article_plastique_lignes")
          .select("id, commande_id, article_id, qt_avis")
          .in("commande_id", ids)
          .order("id", { ascending: true })
          .range(debut, debut + 999);
        if (error) throw new Error(error.message);
        const page = (data ?? []) as { id: number; commande_id: number; article_id: number; qt_avis: string | null }[];
        for (const ligne of page) {
          const quantite = (ligne.qt_avis ?? "").trim();
          const commande = commandeParId.get(ligne.commande_id);
          if (!quantite || !commande) continue;
          const liste = parArticleCommandes.get(ligne.article_id) ?? [];
          liste.push({ code: commande.code, creeLe: commande.created_at, quantite, rang: commande.rang });
          parArticleCommandes.set(ligne.article_id, liste);
        }
        if (page.length < 1000) break;
      }
    }

    // 3. ce qui est deja arrive au Depot E depuis la premiere commande (reparti par commande dans calculerResteCumule)
    let livraisons: Awaited<ReturnType<typeof lireLivraisonsDepotFVersDepotE>>;
    try {
      livraisons = await lireLivraisonsDepotFVersDepotE({
        articleIds: [...parArticleCommandes.keys()],
        depuis: commandes[0].created_at,
      });
    } catch (e) {
      throw new Error(`Livraisons du Depot F au Depot E illisibles : ${e instanceof Error ? e.message : "erreur inconnue"}`);
    }

    for (const [articleId, liste] of parArticleCommandes) {
      const ordonnees = [...liste].sort((a, b) => a.rang - b.rang).map(({ code, creeLe, quantite }) => ({ code, creeLe, quantite }));
      parArticle.set(articleId, calculerResteCumule(ordonnees, livraisons.get(articleId)));
    }
    return { code: commandes[commandes.length - 1].code, parArticle, erreur: null };
  } catch (e) {
    const message = e instanceof Error ? e.message : "erreur inconnue";
    return {
      code: null,
      parArticle: new Map(),
      erreur: message.startsWith("Livraisons") ? message : `Commandes enregistrees illisibles : ${message}`,
    };
  }
}

// La quantite est un texte libre (avis) : un nombre est mis en forme, le reste s'affiche tel quel.
export function formaterAFabriquer(valeur: string | null): string {
  if (!valeur) return "-";
  const nombre = lireQuantiteCommande(valeur);
  return nombre !== null ? formaterNombre(nombre) : valeur;
}

// Reste-t-il encore quelque chose a fabriquer ? Faux quand l'article n'est pas dans la commande ou que tout est deja livre (0) ;
// une quantite qui n'est pas un nombre (texte libre) compte comme "a fabriquer".
export function resteEncoreAFabriquer(valeur: string | null): boolean {
  if (!valeur) return false;
  const nombre = lireQuantiteCommande(valeur);
  return nombre === null || nombre > 0;
}

export async function fetchPlastiqueRows(): Promise<{
  rows: PlastiqueRow[];
  error: string | null;
  machineCavitesPret: boolean;
  typeMachinePret: boolean;
  derniereCommandeCode: string | null;
}> {
  // Stock = celui du Depot E SEULEMENT (demande explicite) : stock_actuel_mp_rows additionne TOUS les depots, il ne sert ici
  // qu'a lister les articles ; le stock affiche vient de lireStockMpDepotE (meme stock que Besoin Conditionnement), MOINS ce
  // que les Transfer Orders partis du Depot E vont encore en sortir (demande explicite : un TO d'articles plastique se deduit
  // du stock de l'E3 sans attendre que le Transfer Invoice soit valide)
  const [stockResult, detailResult, commandes, stockDepotE, transferOrders] = await Promise.all([
    fetchAllStockActuelMpRows(),
    lireDetailsPlastique(),
    lireCommandesEnregistrees(),
    lireStockMpDepotE().then(
      (lignes) => ({ parArticle: new Map(lignes.map((ligne) => [ligne.article_id, ligne.stock])), erreur: null as string | null }),
      (e: unknown) => ({
        parArticle: new Map<number, number>(),
        erreur: `Stock du Depot E illisible : ${e instanceof Error ? e.message : "erreur inconnue"}`,
      })
    ),
    // Une erreur est remontee (jamais un stock sans la deduction des TO, qui ferait croire qu'il en reste plus qu'en realite)
    lireTransferOrdersEnCoursDepot("Depot E").then(
      (parArticle) => ({ parArticle, erreur: null as string | null }),
      (e: unknown) => ({
        parArticle: new Map<number, TransferOrdersArticle>(),
        erreur: `Transfer Orders du Depot E illisibles : ${e instanceof Error ? e.message : "erreur inconnue"}`,
      })
    ),
  ]);

  if (stockResult.error) {
    return { rows: [], error: stockResult.error, machineCavitesPret: false, typeMachinePret: false, derniereCommandeCode: null };
  }
  if (stockDepotE.erreur) {
    return { rows: [], error: stockDepotE.erreur, machineCavitesPret: false, typeMachinePret: false, derniereCommandeCode: null };
  }
  if (transferOrders.erreur) {
    return { rows: [], error: transferOrders.erreur, machineCavitesPret: false, typeMachinePret: false, derniereCommandeCode: null };
  }
  if (commandes.erreur) {
    return { rows: [], error: commandes.erreur, machineCavitesPret: false, typeMachinePret: false, derniereCommandeCode: null };
  }
  if (detailResult.error || !detailResult.data) {
    return {
      rows: [],
      error: detailResult.error ?? "Lecture des articles impossible.",
      machineCavitesPret: false,
      typeMachinePret: false,
      derniereCommandeCode: null,
    };
  }

  const detailById = new Map(detailResult.data.map((row) => [row.id, row]));
  const typesParArticle = await fetchTypesParArticlePlastique(
    stockResult.rows.filter((row) => row.categorie === CATEGORIE_PLASTIQUE).map((row) => row.article_id)
  );

  const rows = stockResult.rows
    .filter((row) => row.categorie === CATEGORIE_PLASTIQUE)
    .map((row) => {
      const detail = detailById.get(row.article_id);
      const stockReel = stockDepotE.parArticle.get(row.article_id) ?? 0;
      const to = transferOrders.parArticle.get(row.article_id);
      const toDeduits = (to?.reserve ?? 0) + (to?.enAttente ?? 0);
      const cumul = commandes.parArticle.get(row.article_id);
      return {
        article_id: row.article_id,
        nom_article: row.nom_article,
        // Sous famille lue sur l'article (la fonction SQL ne la renvoie pas toujours)
        categorie: detail?.sous_famille ?? row.sous_famille ?? null,
        types_produit: typesParArticle.get(row.article_id) ?? [],
        utilisations: separerUtilisations(detail?.utilisation),
        unite: row.unite,
        gamme: detail?.gamme ?? null,
        stock_actuel: Math.round((stockReel - toDeduits) * 1e6) / 1e6 || 0,
        stock_depot_e: stockReel,
        to_deduits: Math.round(toDeduits * 1e6) / 1e6 || 0,
        tos: to?.tos ?? [],
        min_stock: detail?.min_stock ?? null,
        max_stock: detail?.max_stock ?? null,
        avis_fabrication: detail?.avis_fabrication ?? null,
        machine: detail?.machine_plastique ?? null,
        nb_cavites: detail?.nb_cavites ?? null,
        type_machine: detail?.type_machine_plastique ?? null,
        a_fabriquer: cumul?.reste ?? null,
        commande_qt: cumul?.commandeTotal ?? null,
        livre_a_e: cumul?.livre ?? 0,
        tis: cumul?.tis ?? [],
        commandes: cumul?.commandes ?? [],
      };
    })
    .sort((a, b) => {
      return (
        familyRank(a.gamme) - familyRank(b.gamme) ||
        (a.gamme || "").localeCompare(b.gamme || "", "fr", { sensitivity: "base" }) ||
        categorieSortIndex(a.categorie) - categorieSortIndex(b.categorie) ||
        a.nom_article.localeCompare(b.nom_article, "fr", { sensitivity: "base" })
      );
    });

  return {
    rows,
    error: null,
    machineCavitesPret: detailResult.machineCavitesPret,
    typeMachinePret: detailResult.typeMachinePret,
    derniereCommandeCode: commandes.code,
  };
}

// Stock critique = 60 % du stock min (null tant que le stock min n'est pas renseigne).
export const POURCENTAGE_STOCK_CRITIQUE = 0.6;

export function computeStockCritique(row: PlastiqueRow): number | null {
  if (row.min_stock === null) return null;
  return row.min_stock * POURCENTAGE_STOCK_CRITIQUE;
}

// Seuil d'arret = stock max moins 20 % (80 % du max) : une fois le stock arrive
// a ce niveau, on arrete la production (null tant que le stock max n'est pas renseigne).
export const POURCENTAGE_SEUIL_ARRET = 0.8;

export function computeSeuilArret(row: PlastiqueRow): number | null {
  if (row.max_stock === null) return null;
  return row.max_stock * POURCENTAGE_SEUIL_ARRET;
}

// true = le stock a atteint le seuil d'arret ; null = pas de stock max pour decider
export function doitArreterProduction(row: PlastiqueRow): boolean | null {
  const seuil = computeSeuilArret(row);
  if (seuil === null) return null;
  return row.stock_actuel >= seuil;
}
