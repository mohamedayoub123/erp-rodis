// Les lectures que l'assistant de l'Accueil peut faire dans l'ERP. TOUT est en lecture seule, et chaque lecture est
// refusee si l'utilisateur ne peut pas voir la page correspondante (meme regle que dans l'ERP).
import type Anthropic from "@anthropic-ai/sdk";
import { supabaseServer } from "@/lib/supabase-server";
import { canViewPageUser } from "@/lib/stock-auth";
import { lireToutesLesLignes } from "@/lib/lire-toutes-les-lignes";
import { decouper } from "@/lib/decouper";
import { nomCorrespond } from "@/lib/recherche-texte";
import { dossierKey } from "@/lib/dossier-import-mp";
import { fetchPlCodeByGroupeId } from "@/lib/programme-numbering";
import { lireArticlesMp, lireImportsBc, lireLignesBc, lireStatutsDossiers } from "@/app/stock/matiere-premiere/lectures";
import { computeStatutBc } from "@/app/stock/matiere-premiere/bc/constants";
import { DROITS, type FamilleArticle } from "./droits";

export type ResultatOutil = { donnees: unknown; page: string };

// Erreur dont le message est lu par l'IA (et reformule pour l'utilisateur)
export class ErreurOutil extends Error {}

const MAX_ARTICLES = 20;
const MAX_RESULTATS_RECHERCHE = 20;
const MAX_LIGNES_PAR_ARTICLE = 12;
const MAX_COMMANDES_CLIENTS = 30;

async function peutVoirUneDes(utilisateur: string, cles: readonly string[]) {
  for (const cle of cles) if (await canViewPageUser(utilisateur, cle)) return true;
  return false;
}

async function exigerDroit(utilisateur: string, cles: readonly string[], quoi: string) {
  if (!(await peutVoirUneDes(utilisateur, cles))) throw new ErreurOutil(`Cet utilisateur n'a pas le droit de voir ${quoi} dans l'ERP : ne donne aucune information la-dessus.`);
}

function lireFamille(entree: Record<string, unknown>): FamilleArticle {
  if (entree.famille === "mp" || entree.famille === "pf") return entree.famille;
  throw new ErreurOutil('Le champ "famille" doit etre "mp" ou "pf".');
}

function lireIds(entree: Record<string, unknown>): number[] {
  const brut = Array.isArray(entree.article_ids) ? entree.article_ids : [];
  const ids = [...new Set(brut.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (ids.length === 0) throw new ErreurOutil('Donne au moins un "article_ids" (numeros trouves avec chercher_article).');
  if (ids.length > MAX_ARTICLES) throw new ErreurOutil(`Au plus ${MAX_ARTICLES} articles a la fois : precise la recherche.`);
  return ids;
}

function reussir<T>(lecture: { rows: T[]; error: { message: string } | null }, quoi: string) {
  if (lecture.error) throw new ErreurOutil(`Lecture de ${quoi} impossible pour le moment (${lecture.error.message}).`);
  return lecture.rows;
}

const arrondi = (n: number) => Math.round(n * 1000) / 1000;
const jour = (date: string | null) => (date ? date.slice(0, 10) : null);

// --- 1) Chercher un article par son nom ------------------------------------------------------------------------------

type ArticleMp = { id: number; nom_article: string; categorie: string | null; unite: string | null };
type ArticlePf = { id: number; nom_article: string; type_article: string | null };

async function chercherArticle(entree: Record<string, unknown>, utilisateur: string): Promise<ResultatOutil> {
  const famille = lireFamille(entree);
  const texte = typeof entree.texte === "string" ? entree.texte.trim().slice(0, 120) : "";
  if (texte.length < 2) throw new ErreurOutil('Le champ "texte" doit contenir au moins un mot.');

  if (famille === "mp") {
    await exigerDroit(utilisateur, DROITS.chercherMp, "les articles matiere premiere et conditionnement");
    const articles = reussir(await lireArticlesMp<ArticleMp>("id, nom_article, categorie, unite", "nom_article"), "les articles matiere premiere");
    const trouves = articles.filter((a) => nomCorrespond(a.nom_article, texte));
    return {
      page: "Articles > Matiere Premiere",
      donnees: {
        nombre_trouves: trouves.length,
        articles: trouves.slice(0, MAX_RESULTATS_RECHERCHE).map((a) => ({ id: a.id, nom: a.nom_article, categorie: a.categorie, unite: a.unite })),
        ...(trouves.length > MAX_RESULTATS_RECHERCHE ? { note: "Trop de resultats : relance avec des mots plus precis." } : {}),
      },
    };
  }

  await exigerDroit(utilisateur, DROITS.chercherPf, "les articles produit fini");
  const articles = reussir(
    await lireToutesLesLignes<ArticlePf>((from, to) =>
      supabaseServer.from("articles").select("id, nom_article, type_article").or("nature.is.null,nature.neq.vrac").order("id", { ascending: true }).range(from, to)
    ),
    "les articles produit fini"
  );
  const trouves = articles.filter((a) => nomCorrespond(a.nom_article, texte));
  return {
    page: "Articles > Produit Fini",
    donnees: {
      nombre_trouves: trouves.length,
      articles: trouves.slice(0, MAX_RESULTATS_RECHERCHE).map((a) => ({ id: a.id, nom: a.nom_article, type: a.type_article })),
      ...(trouves.length > MAX_RESULTATS_RECHERCHE ? { note: "Trop de resultats : relance avec des mots plus precis." } : {}),
    },
  };
}

// --- 2) Stock actuel ---------------------------------------------------------------------------------------------------

type StockDepotRow = { article_id: number; depot_id: number; stock: number };
type StockPfRow = { article_id: number; nom_article: string; type_article: string | null; stock_actuel: number };

async function stockActuel(entree: Record<string, unknown>, utilisateur: string): Promise<ResultatOutil> {
  const famille = lireFamille(entree);
  const ids = new Set(lireIds(entree));

  if (famille === "mp") {
    await exigerDroit(utilisateur, DROITS.stockMp, "le stock matiere premiere");
    const [articles, depotsLus, stock] = await Promise.all([
      lireArticlesMp<ArticleMp>("id, nom_article, categorie, unite", null),
      supabaseServer.from("depots").select("id, nom"),
      lireToutesLesLignes<StockDepotRow>((from, to) => supabaseServer.rpc("stock_by_article_depot_mp").range(from, to)),
    ]);
    const nomsDepots = new Map(((depotsLus.data ?? []) as { id: number; nom: string }[]).map((d) => [d.id, d.nom]));
    const lignesStock = reussir(stock, "le stock matiere premiere");
    return {
      page: "Stock > Matiere Premiere > Stock Actuel MP",
      donnees: {
        note: "Le Depot E est le seul depot dont la production peut se servir.",
        articles: reussir(articles, "les articles matiere premiere")
          .filter((a) => ids.has(a.id))
          .map((a) => {
            const parDepot = lignesStock
              .filter((s) => s.article_id === a.id && Number(s.stock) !== 0)
              .map((s) => ({ depot: nomsDepots.get(s.depot_id) ?? `depot ${s.depot_id}`, stock: arrondi(Number(s.stock)) }));
            return {
              id: a.id,
              nom: a.nom_article,
              unite: a.unite,
              stock_total: arrondi(parDepot.reduce((somme, d) => somme + d.stock, 0)),
              stock_depot_e: parDepot.find((d) => d.depot === "Depot E")?.stock ?? 0,
              par_depot: parDepot,
            };
          }),
      },
    };
  }

  await exigerDroit(utilisateur, DROITS.stockPf, "le stock produit fini");
  const lignes = reussir(await lireToutesLesLignes<StockPfRow>((from, to) => supabaseServer.rpc("stock_actuel_pf_rows").range(from, to)), "le stock produit fini");
  return {
    page: "Stock > Stock Actuel PF",
    donnees: {
      articles: lignes.filter((l) => ids.has(l.article_id)).map((l) => ({ id: l.article_id, nom: l.nom_article, type: l.type_article, stock_actuel: Number(l.stock_actuel ?? 0) })),
    },
  };
}

// --- 3) Commandes fournisseur (bons de commande) et imports de matiere premiere ---------------------------------

type LigneBc = {
  id: number;
  code: string;
  article_id: number | null;
  quantite: number | null;
  n_doss_4d: string | null;
  n_doss_erp: string | null;
  fournisseur: string | null;
  date_jour: string | null;
  statut: string | null;
};
type ImportBc = {
  bc_ligne_id: number;
  quantite_importee: number | null;
  n_doss_4d_import: string | null;
  n_doss_erp_import: string | null;
  date_import: string | null;
  lot_stock_id: number | null;
};
type DossierStatut = { n_doss_4d: string | null; n_doss_erp: string | null; statut: string | null; date_prevue_reception: string | null };

async function commandesFournisseurMp(entree: Record<string, unknown>, utilisateur: string): Promise<ResultatOutil> {
  const ids = lireIds(entree);
  await exigerDroit(utilisateur, DROITS.commandesMp, "les commandes et imports de matiere premiere");

  const [articles, lignes, imports, dossiers] = await Promise.all([
    lireArticlesMp<ArticleMp>("id, nom_article, categorie, unite", null),
    lireLignesBc<LigneBc>("id, code, article_id, quantite, n_doss_4d, n_doss_erp, fournisseur, date_jour, statut", null),
    lireImportsBc<ImportBc>("bc_ligne_id, quantite_importee, n_doss_4d_import, n_doss_erp_import, date_import, lot_stock_id", null),
    lireStatutsDossiers<DossierStatut>(),
  ]);
  const statutDossier = new Map(reussir(dossiers, "les dossiers d'import").map((d) => [dossierKey(d.n_doss_4d, d.n_doss_erp), d]));
  const importsParLigne = new Map<number, ImportBc[]>();
  for (const imp of reussir(imports, "les imports")) importsParLigne.set(imp.bc_ligne_id, [...(importsParLigne.get(imp.bc_ligne_id) ?? []), imp]);
  const toutesLesLignes = reussir(lignes, "les bons de commande");

  return {
    page: "Stock > Matiere Premiere > Commande MP - BC (commandes) et Import MP (imports)",
    donnees: {
      explication:
        "Une ligne = un article sur un bon de commande (BC). quantite_importee = tout ce qui a ete importe sur la ligne ; recu_en_stock = la partie deja receptionnee en stock ; importe_pas_encore_en_stock = importe mais pas encore receptionne. statut_bc se deduit de la quantite importee (Stand = rien importe, En cours = partiel, Termine = tout importe).",
      articles: reussir(articles, "les articles matiere premiere")
        .filter((a) => ids.includes(a.id))
        .map((a) => {
          const siennes = toutesLesLignes
            .filter((l) => l.article_id === a.id)
            .sort((x, y) => (y.date_jour ?? "").localeCompare(x.date_jour ?? "") || y.id - x.id);
          const detail = siennes.map((l) => {
            const quantite = Number(l.quantite ?? 0);
            const evenements = importsParLigne.get(l.id) ?? [];
            const importee = evenements.reduce((s, e) => s + Number(e.quantite_importee ?? 0), 0);
            const recue = evenements.filter((e) => e.lot_stock_id !== null).reduce((s, e) => s + Number(e.quantite_importee ?? 0), 0);
            return {
              bc: l.code,
              fournisseur: l.fournisseur,
              date_bc: jour(l.date_jour),
              dossier_bc: { n_4d: l.n_doss_4d, n_erp: l.n_doss_erp },
              quantite_commandee: quantite,
              quantite_importee: importee,
              recu_en_stock: recue,
              importe_pas_encore_en_stock: arrondi(importee - recue),
              reste_a_importer: Math.max(arrondi(quantite - importee), 0),
              statut_bc: computeStatutBc(quantite, importee, l.statut),
              imports: evenements
                .sort((x, y) => (y.date_import ?? "").localeCompare(x.date_import ?? ""))
                .slice(0, 4)
                .map((e) => {
                  const d = statutDossier.get(dossierKey(e.n_doss_4d_import, e.n_doss_erp_import));
                  return {
                    date_import: jour(e.date_import),
                    quantite: Number(e.quantite_importee ?? 0),
                    dossier_import: { n_4d: e.n_doss_4d_import, n_erp: e.n_doss_erp_import },
                    statut_dossier: d?.statut ?? null,
                    date_prevue_reception: jour(d?.date_prevue_reception ?? null),
                    recu_en_stock: e.lot_stock_id !== null,
                  };
                }),
            };
          });
          const nonTerminees = detail.filter((d) => d.statut_bc !== "Termine");
          return {
            id: a.id,
            nom: a.nom_article,
            unite: a.unite,
            nombre_lignes_bc: detail.length,
            resume: {
              lignes_pas_terminees: nonTerminees.length,
              quantite_restant_a_importer: arrondi(nonTerminees.reduce((s, d) => s + d.reste_a_importer, 0)),
              quantite_importee_pas_encore_en_stock: arrondi(detail.reduce((s, d) => s + d.importe_pas_encore_en_stock, 0)),
            },
            lignes: detail.slice(0, MAX_LIGNES_PAR_ARTICLE),
            ...(detail.length > MAX_LIGNES_PAR_ARTICLE ? { lignes_non_montrees: detail.length - MAX_LIGNES_PAR_ARTICLE } : {}),
          };
        }),
    },
  };
}

// --- 4) Commandes des clients (produits finis) ---------------------------------------------------------------------

type LigneCommande = { commande_id: number; article_id: number; quantite_demandee: number | null };
type CommandeClient = { id: number; numero_proforma: string | null; client: string | null; statut: string | null; created_at: string | null };

async function commandesClientsPf(entree: Record<string, unknown>, utilisateur: string): Promise<ResultatOutil> {
  const ids = lireIds(entree);
  await exigerDroit(utilisateur, DROITS.commandesClients, "les commandes des clients");
  const avecLivrees = entree.inclure_livrees === true;

  const lignes = reussir(
    await lireToutesLesLignes<LigneCommande>((from, to) =>
      supabaseServer.from("commande_lignes").select("commande_id, article_id, quantite_demandee").in("article_id", ids).order("id", { ascending: true }).range(from, to)
    ),
    "les lignes de commande"
  );
  const commandeIds = [...new Set(lignes.map((l) => l.commande_id))];
  const commandes: CommandeClient[] = [];
  for (const paquet of decouper(commandeIds, 500)) {
    const { data, error } = await supabaseServer.from("commandes").select("id, numero_proforma, client, statut, created_at").in("id", paquet);
    if (error) throw new ErreurOutil(`Lecture des commandes impossible pour le moment (${error.message}).`);
    commandes.push(...((data ?? []) as CommandeClient[]));
  }
  const parId = new Map(commandes.map((c) => [c.id, c]));
  const { data: articlesLus, error: erreurArticles } = await supabaseServer.from("articles").select("id, nom_article").in("id", ids);
  if (erreurArticles) throw new ErreurOutil(`Lecture des articles impossible pour le moment (${erreurArticles.message}).`);
  const noms = new Map(((articlesLus ?? []) as { id: number; nom_article: string }[]).map((a) => [a.id, a.nom_article]));

  const detail = lignes
    .map((l) => ({ ligne: l, commande: parId.get(l.commande_id) }))
    .filter((x): x is { ligne: LigneCommande; commande: CommandeClient } => !!x.commande && (avecLivrees || x.commande.statut !== "LIVREE"))
    .sort((a, b) => (b.commande.created_at ?? "").localeCompare(a.commande.created_at ?? "") || b.commande.id - a.commande.id);

  return {
    page: "Commandes (liste) et Tableau commandes",
    donnees: {
      explication: 'statut tel qu\'enregistre : STAND = en attente, EN_COURS = en cours, BL_TRANSFORME = bon de livraison cree, LIVREE = livree. Les commandes LIVREE ne sont comptees que si "inclure_livrees" est vrai.',
      nombre_lignes_de_commande: detail.length,
      lignes: detail.slice(0, MAX_COMMANDES_CLIENTS).map(({ ligne, commande }) => ({
        article: noms.get(ligne.article_id) ?? `article ${ligne.article_id}`,
        proforma: commande.numero_proforma,
        client: commande.client,
        statut: commande.statut,
        date: jour(commande.created_at),
        quantite_demandee: Number(ligne.quantite_demandee ?? 0),
      })),
      ...(detail.length > MAX_COMMANDES_CLIENTS ? { lignes_non_montrees: detail.length - MAX_COMMANDES_CLIENTS } : {}),
    },
  };
}

// --- 4) D'ou vient le stock de produit fini : les codes en stock et la PL qui les a fabriques ---------------------------------

type LotPf = {
  article_id: number;
  numero_lot: string | null;
  depot_id: number | null;
  date_jour: string | null;
  date_fabrication: string | null;
  qte_entree: number | null;
  qte_sortie: number | null;
  source_import: string | null;
};
type LigneProgramme = { id: number; groupe_id: number | null; produit: string | null; article_id: number | null; programe: string | null; numero_lot: string | null };

const MAX_CODES_PAR_ARTICLE = 25;
const RECHERCHES_EN_PARALLELE = 6;

function origineDeLaSaisie(source: string | null) {
  if (!source) return "inconnue";
  if (source.startsWith("web:entree-production")) return "entree de production (ERP)";
  if (source.startsWith("entrer:")) return "ancienne saisie (Entrer)";
  return source;
}

async function origineStockPf(entree: Record<string, unknown>, utilisateur: string): Promise<ResultatOutil> {
  const ids = lireIds(entree);
  await exigerDroit(utilisateur, DROITS.stockPf, "le stock produit fini");
  const peutVoirPl = await peutVoirUneDes(utilisateur, DROITS.programmesPf);

  const [articlesLus, depotsLus, lotsLus] = await Promise.all([
    supabaseServer.from("articles").select("id, nom_article, depot_id").in("id", ids),
    supabaseServer.from("depots").select("id, nom"),
    lireToutesLesLignes<LotPf>((from, to) =>
      supabaseServer
        .from("lots_stock")
        .select("article_id, numero_lot, depot_id, date_jour, date_fabrication, qte_entree, qte_sortie, source_import")
        .in("article_id", ids)
        .order("id", { ascending: true })
        .range(from, to)
    ),
  ]);
  if (articlesLus.error) throw new ErreurOutil(`Lecture des articles impossible pour le moment (${articlesLus.error.message}).`);
  const articles = (articlesLus.data ?? []) as { id: number; nom_article: string; depot_id: number | null }[];
  const nomsDepots = new Map(((depotsLus.data ?? []) as { id: number; nom: string }[]).map((d) => [d.id, d.nom]));
  const lots = reussir(lotsLus, "le stock produit fini par code");

  // Un code = un numero de lot du produit fini ; le depot d'un lot sans depot est celui de la fiche de l'article (comme le stock actuel)
  type Code = { code: string; stock: number; depots: Map<string, number>; derniereEntree: string | null; dateFabrication: string | null; sources: Set<string> };
  const parArticle = new Map<number, Map<string, Code>>();
  for (const lot of lots) {
    const article = articles.find((a) => a.id === lot.article_id);
    const codes = parArticle.get(lot.article_id) ?? new Map<string, Code>();
    parArticle.set(lot.article_id, codes);
    const cle = (lot.numero_lot ?? "").trim() || "(sans code)";
    const fiche = codes.get(cle) ?? { code: cle, stock: 0, depots: new Map<string, number>(), derniereEntree: null, dateFabrication: null, sources: new Set<string>() };
    codes.set(cle, fiche);
    const quantite = Number(lot.qte_entree ?? 0) - Number(lot.qte_sortie ?? 0);
    fiche.stock += quantite;
    const depot = nomsDepots.get(lot.depot_id ?? article?.depot_id ?? -1) ?? "depot inconnu";
    fiche.depots.set(depot, (fiche.depots.get(depot) ?? 0) + quantite);
    if (Number(lot.qte_entree ?? 0) > 0) {
      if (lot.date_jour && (!fiche.derniereEntree || lot.date_jour > fiche.derniereEntree)) fiche.derniereEntree = lot.date_jour;
      if (lot.date_fabrication && (!fiche.dateFabrication || lot.date_fabrication > fiche.dateFabrication)) fiche.dateFabrication = lot.date_fabrication;
      fiche.sources.add(origineDeLaSaisie(lot.source_import));
    }
  }

  // Les codes qui ont du stock, du plus gros au plus petit (au plus MAX_CODES_PAR_ARTICLE par article)
  const gardes = new Map<number, { codes: Code[]; total: number; ignores: number }>();
  for (const article of articles) {
    const tous = [...(parArticle.get(article.id)?.values() ?? [])];
    const enStock = tous.filter((c) => Math.abs(c.stock) > 0.0001).sort((a, b) => b.stock - a.stock);
    gardes.set(article.id, { codes: enStock.slice(0, MAX_CODES_PAR_ARTICLE), total: tous.reduce((s, c) => s + c.stock, 0), ignores: Math.max(0, enStock.length - MAX_CODES_PAR_ARTICLE) });
  }

  // Les PL de chaque code pour CE produit : les lignes de programme qui portent le code (dans numero_lot, plusieurs codes separes par des virgules).
  // Un meme code peut etre sur plusieurs PL : celle qui l'a vraiment fabrique est celle ou des cartons / emballages ont ete saisis avec ce code.
  type PlDuCode = { pl: string | null; mb: string | null; aFabrique: boolean };
  const plParCleCode = new Map<string, PlDuCode[]>();
  if (peutVoirPl) {
    const paires = [...gardes.entries()].flatMap(([articleId, g]) => g.codes.filter((c) => c.code !== "(sans code)").map((c) => ({ articleId, code: c.code })));
    const codesAChercher = [...new Set(paires.map((p) => p.code))];

    const lignesParCode = new Map<string, LigneProgramme[]>();
    for (const paquet of decouper(codesAChercher, RECHERCHES_EN_PARALLELE)) {
      const reponses = await Promise.all(
        paquet.map((code) =>
          supabaseServer
            .from("programme_lignes")
            .select("id, groupe_id, produit, article_id, programe, numero_lot")
            .ilike("numero_lot", `%${code.replace(/[%_\\]/g, (c) => "\\" + c)}%`)
            .order("id", { ascending: true })
            .limit(100)
        )
      );
      reponses.forEach((r, i) => {
        if (r.error) throw new ErreurOutil(`Lecture des programmes impossible pour le moment (${r.error.message}).`);
        const code = paquet[i].toLowerCase();
        lignesParCode.set(
          paquet[i],
          ((r.data ?? []) as LigneProgramme[]).filter((l) => (l.numero_lot ?? "").split(",").some((m) => m.trim().toLowerCase() === code))
        );
      });
    }

    // Les lignes ou ce code a ete saisi (cartons, emballage, vrac, rapport de fabrication) : celles qui ont reellement travaille
    const lignesTravaillees = new Set<string>();
    for (const table of ["production_carton_entries", "production_emballage_entries", "production_vrac_entries", "production_rapports"]) {
      for (const paquet of decouper(codesAChercher, 100)) {
        const lues = await lireToutesLesLignes<{ code: string; programme_ligne_id: number | null }>((from, to) =>
          supabaseServer.from(table).select("code, programme_ligne_id").in("code", paquet).order("id", { ascending: true }).range(from, to)
        );
        for (const l of reussir(lues, "les saisies de production")) if (l.programme_ligne_id !== null) lignesTravaillees.add(`${l.code.toLowerCase()}::${l.programme_ligne_id}`);
      }
    }

    const codesPl = [...lignesParCode.values()].some((ls) => ls.some((l) => l.groupe_id !== null)) ? await fetchPlCodeByGroupeId() : new Map<number, string>();
    for (const { articleId, code } of paires) {
      const nomArticle = (articles.find((a) => a.id === articleId)?.nom_article ?? "").trim().toLowerCase();
      const memeProduit = (lignesParCode.get(code) ?? []).filter((l) => l.article_id === articleId || (l.produit ?? "").trim().toLowerCase() === nomArticle);
      const parPl = new Map<string, PlDuCode>();
      for (const ligne of memeProduit) {
        const aFabrique = lignesTravaillees.has(`${code.toLowerCase()}::${ligne.id}`);
        // Une fiche ajoutee a la main hors de tout PL (pas de groupe) n'est montree que si elle a fabrique
        if (ligne.groupe_id === null && !aFabrique) continue;
        const nom = ligne.groupe_id !== null ? (codesPl.get(ligne.groupe_id) ?? `PL-${ligne.groupe_id}`) : null;
        const cle = nom ?? "(hors PL)";
        const deja = parPl.get(cle);
        parPl.set(cle, { pl: nom, mb: deja?.mb ?? (ligne.programe?.trim() || null), aFabrique: (deja?.aFabrique ?? false) || aFabrique });
      }
      plParCleCode.set(`${articleId}::${code}`, [...parPl.values()].sort((a, b) => Number(b.aFabrique) - Number(a.aFabrique) || (a.pl ?? "").localeCompare(b.pl ?? "")));
    }
  }

  return {
    page: peutVoirPl ? "Stock > Stock Actuel PF (codes en stock) et Production > Rapport > Flux par Code (PL de chaque code)" : "Stock > Stock Actuel PF",
    donnees: {
      explication:
        "Chaque code est un lot fabrique ; le stock est en cartons. pl = les programmes de production (PL) qui portent ce code pour ce produit : un code peut etre sur plusieurs PL ; celle(s) avec a_fabrique_ce_code = true ont vraiment fabrique (cartons ou emballages saisis avec ce code), les autres etaient seulement prevues. pl vide = aucune PL retrouvee pour ce code (souvent une ancienne entree). mb = champ Programme de la ligne.",
      ...(peutVoirPl ? {} : { pl_non_visible: "Cet utilisateur ne voit pas les pages des programmes : ne donne aucune PL, seulement les codes." }),
      articles: articles.map((article) => {
        const g = gardes.get(article.id) ?? { codes: [], total: 0, ignores: 0 };
        return {
          id: article.id,
          nom: article.nom_article,
          stock_total_cartons: arrondi(g.total),
          codes_en_stock: g.codes.map((c) => {
            const pls = plParCleCode.get(`${article.id}::${c.code}`);
            return {
              code: c.code,
              cartons_en_stock: arrondi(c.stock),
              depots: [...c.depots.entries()].filter(([, q]) => Math.abs(q) > 0.0001).map(([depot, q]) => ({ depot, cartons: arrondi(q) })),
              derniere_entree_en_stock: jour(c.derniereEntree),
              date_fabrication: jour(c.dateFabrication),
              saisie: [...c.sources].join(", ") || null,
              ...(peutVoirPl ? { pl: (pls ?? []).map((p) => ({ pl: p.pl ?? "fiche ajoutee hors PL", mb: p.mb, a_fabrique_ce_code: p.aFabrique })) } : {}),
            };
          }),
          ...(g.ignores > 0 ? { codes_non_montres: g.ignores } : {}),
        };
      }),
    },
  };
}

// --- Les outils donnes a l'IA -------------------------------------------------------------------------------------------

type Outil = {
  definition: Anthropic.Tool;
  // L'outil n'est propose a l'IA que si l'utilisateur voit au moins une de ces pages
  droits: readonly string[];
  executer: (entree: Record<string, unknown>, utilisateur: string) => Promise<ResultatOutil>;
};

const OUTILS: Outil[] = [
  {
    droits: [...DROITS.chercherMp, ...DROITS.chercherPf],
    executer: chercherArticle,
    definition: {
      name: "chercher_article",
      description:
        "Cherche des articles par leur nom et rend leurs numeros (id). A faire en premier : les autres outils demandent ces numeros. famille \"mp\" = matiere premiere ET articles de conditionnement vides (etiquettes, flacons, bouchons, cartons d'emballage...) ; famille \"pf\" = produits finis (ce que l'usine fabrique et vend, stock en cartons : \"les cartons de la creme X en stock\" = le produit fini X). Mets quelques mots courts du nom, sans faute si possible (ex: \"etiquette gel 500ml\"). Si rien n'est trouve, reessaie avec moins de mots ou dans l'autre famille.",
      input_schema: {
        type: "object",
        properties: {
          famille: { type: "string", enum: ["mp", "pf"] },
          texte: { type: "string", description: "Quelques mots du nom de l'article" },
        },
        required: ["famille", "texte"],
      },
    },
  },
  {
    droits: [...DROITS.stockMp, ...DROITS.stockPf],
    executer: stockActuel,
    definition: {
      name: "stock_actuel",
      description: "Stock actuel d'articles (jusqu'a 20 a la fois) : pour la matiere premiere, le stock total et par depot (dont le Depot E, utilisable par la production) ; pour les produits finis, le stock actuel.",
      input_schema: {
        type: "object",
        properties: {
          famille: { type: "string", enum: ["mp", "pf"] },
          article_ids: { type: "array", items: { type: "integer" }, description: "Numeros trouves avec chercher_article" },
        },
        required: ["famille", "article_ids"],
      },
    },
  },
  {
    droits: DROITS.stockPf,
    executer: origineStockPf,
    definition: {
      name: "origine_stock_pf",
      description:
        "D'ou vient le stock d'un PRODUIT FINI (jusqu'a 20 articles) : les codes (lots) qui sont en stock avec leurs cartons, le depot, la date d'entree en stock, et de quelle PL (programme de production) chaque code a ete fabrique. A utiliser pour \"de quelle PL viennent les cartons en stock\", \"quels codes sont en stock\".",
      input_schema: {
        type: "object",
        properties: { article_ids: { type: "array", items: { type: "integer" }, description: "Numeros d'articles produit fini trouves avec chercher_article (famille pf)" } },
        required: ["article_ids"],
      },
    },
  },
  {
    droits: DROITS.commandesMp,
    executer: commandesFournisseurMp,
    definition: {
      name: "commandes_et_imports_mp",
      description:
        "Commandes aux fournisseurs (bons de commande, BC) et imports de matiere premiere ou d'articles de conditionnement : pour chaque article (jusqu'a 20), les lignes de BC avec quantite commandee, importee, deja recue en stock, reste a importer, statut, dossier d'import et date de reception prevue. A utiliser pour savoir s'il y a une commande ou un import en cours / en route.",
      input_schema: {
        type: "object",
        properties: { article_ids: { type: "array", items: { type: "integer" }, description: "Numeros d'articles matiere premiere trouves avec chercher_article (famille mp)" } },
        required: ["article_ids"],
      },
    },
  },
  {
    droits: DROITS.commandesClients,
    executer: commandesClientsPf,
    definition: {
      name: "commandes_clients_pf",
      description: "Commandes des clients pour des produits finis (jusqu'a 20 articles) : proforma, client, statut, date et quantite demandee. Par defaut sans les commandes deja livrees.",
      input_schema: {
        type: "object",
        properties: {
          article_ids: { type: "array", items: { type: "integer" }, description: "Numeros d'articles produit fini trouves avec chercher_article (famille pf)" },
          inclure_livrees: { type: "boolean", description: "Compter aussi les commandes deja livrees (faux par defaut)" },
        },
        required: ["article_ids"],
      },
    },
  },
];

// Les outils que CET utilisateur a le droit d'utiliser
export async function outilsDisponibles(utilisateur: string): Promise<Anthropic.Tool[]> {
  const disponibles: Anthropic.Tool[] = [];
  for (const outil of OUTILS) if (await peutVoirUneDes(utilisateur, outil.droits)) disponibles.push(outil.definition);
  return disponibles;
}

// Execute un outil demande par l'IA. Un refus ou une panne rend un texte d'erreur (jamais une exception) : l'IA l'explique.
export async function executerOutil(
  nom: string,
  entree: unknown,
  utilisateur: string
): Promise<{ texte: string; page: string | null; erreur: boolean }> {
  const outil = OUTILS.find((o) => o.definition.name === nom);
  if (!outil) return { texte: `Outil inconnu : ${nom}.`, page: null, erreur: true };
  try {
    const { donnees, page } = await outil.executer(entree && typeof entree === "object" ? (entree as Record<string, unknown>) : {}, utilisateur);
    const texte = JSON.stringify(donnees);
    return { texte: texte.length > 24000 ? `${texte.slice(0, 24000)} ...(reponse coupee : precise la recherche)` : texte, page, erreur: false };
  } catch (error) {
    if (error instanceof ErreurOutil) return { texte: error.message, page: null, erreur: true };
    console.error("assistant: lecture impossible", nom, error);
    return { texte: "Lecture impossible pour le moment (panne de la base). Dis a l'utilisateur de reessayer dans un moment.", page: null, erreur: true };
  }
}
