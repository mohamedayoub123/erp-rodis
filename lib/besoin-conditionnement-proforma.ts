import { supabaseServer } from "@/lib/supabase-server";
import { lireStockMpDepotE } from "@/lib/lot-balances-mp";
import { additionnerQtEnCours, fetchQtEnCoursConditionnementDetaille } from "@/app/tableau-commandes/qt-en-cours";
import { buildCommandeKey } from "@/app/tableau-commandes/family-data";
import { fetchArticleStocksFromStockPage, normalizeArticle } from "@/app/tableau-commandes/stock-articles";
import { getBaseProforma } from "@/lib/commandes";
import { computeStatutBc } from "@/app/stock/matiere-premiere/bc/constants";
import { calculerDeductionTiProgrammes, type DeductionTiMp } from "@/lib/ti-programmes";

// Besoin en articles de conditionnement d'une ou plusieurs proformas (Commandes PF), calcule avec la Recette Conditionnement
// de chaque article commande : la recette (table recettes_pf) donne, pour un lot de "quantite_recette_base" cartons, la quantite
// de chaque article de conditionnement (matiere premiere) ; on la ramene au nombre de cartons commandes puis on la compare au
// stock MP du Depot E (le seul depot utilisable pour conditionner). Les articles commandes qui n'ont pas de recette sont listes a part.
//
// Cartons deja en stock : on ne compte en conditionnement que les cartons a PRODUIRE. Comme le "RESTE" du Tableau de commande
// (stock - total commande), le stock PF est partage entre TOUTES les commandes non livrees : il est attribue aux commandes dans
// l'ordre des colonnes du tableau (de la plus ancienne a la plus recente), et seul ce qui manque pour les proformas saisies
// est a produire - jamais le stock total retire d'une seule proforma.
//
// Pour chaque article de conditionnement, on indique aussi ce qui arrive deja : les commandes (BC) en cours, ou il reste a
// recevoir, et les imports en transit (meme regle que Statistique MP : evenement d'import pas encore receptionne dont le
// dossier n'est pas encore "Receptionne Rodis"). Le reste a recevoir d'un BC deduit tout ce qui en a deja ete importe, donc
// commande + import ne se comptent jamais deux fois.

const STATUT_DOSSIER_MP_TERMINE = "Receptionne Rodis";

export const MAX_PROFORMAS = 30;

export type CommandeProforma = {
  id: number;
  client: string;
  statut: string;
  numeroProforma: string;
};

export type ProformaSaisie = {
  saisie: string;
  commandes: CommandeProforma[];
};

// couvert_stock : tout est deja en stock PF, rien a produire donc pas de recette a verifier
export type StatutRecette = "ok" | "sans_recette" | "lot_inconnu" | "couvert_stock";

// Type d'un article de conditionnement (categorie de l'article MP) : sert a ranger les plastiques avant les cosmetiques
export type TypeConditionnement = "cosmetique" | "plastique" | "autre";

export type ArticleCommande = {
  articleId: number;
  nom: string;
  // cartons commandes sur les proformas saisies
  cartons: number;
  // stock PF actuel de l'article (meme calcul que le Tableau de commande)
  stockPf: number;
  // cartons des proformas saisies deja couverts par le stock PF, et cartons qu'il reste a produire (= cartons - couvert)
  couvertParStock: number;
  // programmes en cours de l'article (Qt en cours de Conditionnement du Tableau de commande) et part qui couvre les proformas
  // saisies ; toujours 0 sans l'option deduireProgrammes
  qtEnProgramme: number;
  couvertParProgramme: number;
  // Cartons que les programmes en cours couvrent pour les ARTICLES DE CONDITIONNEMENT : seulement ce qui est deja emballe (pas encore en stock PF) ;
  // le restant a produire du programme ne couvre rien tant que le flacon / la capsule n'est pas consomme. Toujours <= couvertParProgramme.
  couvertParProgrammeConditionnement: number;
  // Cartons a produire apres TOUS les programmes en cours : sert au vrac (Besoin Fabrication)
  aProduire: number;
  // Cartons dont les articles de conditionnement restent a couvrir (commande - stock PF - cartons deja emballes) : sert au besoin des articles
  // de conditionnement et a la verification de leur recette. Toujours >= aProduire.
  aProduireConditionnement: number;
  // proformas (numero de base) ou cet article est commande, avec les cartons de chacune
  parProforma: { proforma: string; cartons: number }[];
  // proformas dont des cartons de cet article restent a produire (le stock PF ne les couvre pas), avec ces cartons
  aProduireParProforma: { proforma: string; cartons: number }[];
  statutRecette: StatutRecette;
  nbLignesRecette: number;
  // vrac necessaire (kg) pour les cartons a produire, quand l'article a un vrac et que la recette permet de le calculer
  vracKg: number | null;
  // kg de vrac pour UN carton (null si l'article n'a pas de vrac ou si ce n'est pas calculable) : sert a ramener a des kg les cartons
  // commandes, couverts par le stock PF, couverts par les programmes en cours et a produire
  vracKgParCarton: number | null;
  vracNom: string | null;
  // article vrac (articles.id) de cet article fini : sert au Besoin Fabrication, qui applique la Recette Fabrication du vrac
  vracArticleId: number | null;
};

// Commande (BC) en cours : ce qu'il reste a recevoir sur une ligne de bon de commande
export type CommandeEnCours = {
  code: string;
  nDoss4d: string | null;
  nDossErp: string | null;
  quantite: number;
  // date de la commande (date_jour du BC) ; la plus ancienne si le meme BC a plusieurs lignes de cet article
  dateCommande: string | null;
};

// Import en transit : evenement d'import pas encore receptionne, regroupe par dossier
export type ImportEnCours = {
  nDoss4d: string | null;
  nDossErp: string | null;
  quantite: number;
  statutDossier: string;
  // date de l'import (date_import) ; la plus recente si le dossier a plusieurs evenements pour cet article
  dateImport: string | null;
  datePrevueReception: string | null;
};

export type BesoinArticleConditionnement = {
  articleMpId: number;
  nom: string;
  unite: string;
  categorie: string;
  type: TypeConditionnement;
  // besoin pour TOUS les cartons commandes, puis ce qui en est deja couvert par le stock PF et par les cartons deja emballes des programmes
  // en cours (le restant a produire des programmes n'est PAS deduit) ; besoin = besoinTotal - deduitStock - deduitProgramme
  besoinTotal: number;
  deduitStock: number;
  deduitProgramme: number;
  besoin: number;
  stock: number;
  manque: number;
  utilisePar: string[];
  // proformas dont des cartons restent a produire avec cet article de conditionnement
  proformas: string[];
  commandes: CommandeEnCours[];
  commandeTotal: number;
  imports: ImportEnCours[];
  importTotal: number;
  // manque moins ce qui arrive (commandes + imports) ; 0 = le manque est couvert
  resteACouvrir: number;
};

export type ResultatBesoin = {
  proformas: ProformaSaisie[];
  articles: ArticleCommande[];
  besoins: BesoinArticleConditionnement[];
  // vrai si les commandes / imports n'ont pas pu etre lus (le reste du calcul reste valable)
  arrivagesIndisponibles: boolean;
};

type CommandeRow = { id: number; client: string | null; statut: string | null; numero_proforma: string | null };
export type LigneRow = { commande_id: number; article_id: number | null; quantite_demandee: number | null };
type ArticleRow = {
  id: number;
  nom_article: string | null;
  quantite_recette_base: number | null;
  vrac_article_id: number | null;
  vrac_quantite_recette: number | null;
  contenance: number | null;
  piece_par_carton: number | null;
};
type RecetteRow = { article_pf_id: number; article_mp_id: number; quantite: number | null };
type MpRow = { id: number; nom_article: string | null; unite: string | null; categorie: string | null };
type BcLigneRow = {
  id: number;
  article_id: number | null;
  code: string | null;
  n_doss_4d: string | null;
  n_doss_erp: string | null;
  quantite: number | null;
  statut: string | null;
  date_jour: string | null;
};
type ImportEvenementRow = {
  id: number;
  bc_ligne_id: number;
  n_doss_4d_import: string | null;
  n_doss_erp_import: string | null;
  quantite_importee: number | null;
  lot_stock_id: number | null;
  date_import: string | null;
};
type DossierStatutRow = {
  n_doss_4d: string | null;
  n_doss_erp: string | null;
  statut: string | null;
  date_prevue_reception: string | null;
};

export type Arrivages = {
  commandesParMp: Map<number, CommandeEnCours[]>;
  importsParMp: Map<number, ImportEnCours[]>;
};

// "ARTICLE DE CONDITIONNEMENT PLASTIQUE" (capsules, flacons, pots) / "... COSMETIQUE" (cartons, sleeves, etiquettes, etuis...)
export function typeConditionnement(categorie: string | null | undefined): TypeConditionnement {
  const texte = String(categorie ?? "").toUpperCase();
  if (texte.includes("PLASTIQUE")) return "plastique";
  if (texte.includes("CONDITIONNEMENT") && texte.includes("COSMETIQUE")) return "cosmetique";
  return "autre";
}

// Ordre d'affichage des articles de conditionnement : d'abord tous les PLASTIQUES (capsules, pompes, flacons, pots...), puis les COSMETIQUES
// (cartons, sleeves, etiquettes, etuis...), puis les autres. Partage par Besoin Conditionnement et Manque Articles.
export function rangTypeConditionnement(type: TypeConditionnement): number {
  return type === "plastique" ? 0 : type === "cosmetique" ? 1 : 2;
}

// Attribue le stock aux commandes dans l'ordre (la plus ancienne d'abord) et rend, pour chacune, les cartons NON couverts.
// La somme des cartons non couverts de toutes les commandes vaut max(0, total commande - stock), soit le RESTE negatif du tableau.
export function repartirStock(stock: number, ordreCles: string[], quantites: Map<string, number>): Map<string, number> {
  let disponible = Math.max(0, stock);
  const manques = new Map<string, number>();
  for (const cle of ordreCles) {
    const quantite = quantites.get(cle) ?? 0;
    if (!(quantite > 0)) continue;
    const pris = Math.min(quantite, disponible);
    disponible -= pris;
    manques.set(cle, quantite - pris);
  }
  return manques;
}

type CommandeActiveRow = {
  id: number;
  client: string | null;
  mode_chargement: string | null;
  numero_proforma: string | null;
  commande_lignes:
    | {
        quantite_demandee: number | null;
        articles: { nom_article: string | null } | { nom_article: string | null }[] | null;
      }[]
    | null;
};

// Commandes non livrees, dans l'ordre des colonnes du Tableau de commande (creation croissante, un camion = sa proforma de base)
// et, par article (nom normalise comme le tableau), la quantite commandee dans chaque colonne.
// sansStand : comme "Supprimer stand" du Tableau de commande, les commandes STAND ne comptent pas (ni ne prennent de stock PF).
async function lireCommandesActives(
  sansStand = false
): Promise<{ ordreCles: string[]; quantiteParNom: Map<string, Map<string, number>> }> {
  const ordreCles: string[] = [];
  const vues = new Set<string>();
  const quantiteParNom = new Map<string, Map<string, number>>();
  for (let debut = 0; ; debut += 500) {
    let requete = supabaseServer
      .from("commandes")
      .select("id, client, mode_chargement, numero_proforma, commande_lignes(quantite_demandee, articles(nom_article))")
      .neq("statut", "LIVREE");
    if (sansStand) requete = requete.neq("statut", "STAND");
    const { data, error } = await requete
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(debut, debut + 499);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as unknown as CommandeActiveRow[];
    for (const commande of page) {
      const cle = buildCommandeKey(commande);
      if (!vues.has(cle)) {
        vues.add(cle);
        ordreCles.push(cle);
      }
      for (const ligne of commande.commande_lignes ?? []) {
        const relation = ligne.articles;
        const article = Array.isArray(relation) ? relation[0] : relation;
        const nomCle = normalizeArticle(String(article?.nom_article ?? ""));
        const quantite = Number(ligne.quantite_demandee ?? 0);
        if (!nomCle || !(quantite > 0)) continue;
        const parCle = quantiteParNom.get(nomCle) ?? new Map<string, number>();
        parCle.set(cle, (parCle.get(cle) ?? 0) + quantite);
        quantiteParNom.set(nomCle, parCle);
      }
    }
    if (page.length < 500) break;
  }
  return { ordreCles, quantiteParNom };
}

function cleDossier(nDoss4d: string | null, nDossErp: string | null) {
  return `${nDoss4d ?? ""}|||${nDossErp ?? ""}`;
}

// "3685, 3928 03983" -> ["3685", "3928", "03983"] (virgule, point-virgule, espace ou retour a la ligne ; sans doublon)
export function lireProformasSaisies(texte: string): string[] {
  const vus = new Set<string>();
  const liste: string[] = [];
  for (const morceau of texte.split(/[\s,;]+/)) {
    const propre = morceau.trim().replace(/[^A-Za-z0-9_./-]/g, "");
    if (!propre) continue;
    const cle = normaliser(propre);
    if (vus.has(cle)) continue;
    vus.add(cle);
    liste.push(propre);
  }
  return liste.slice(0, MAX_PROFORMAS);
}

// Compare sans tenir compte des majuscules ni des zeros de tete ("03983" = "3983")
function normaliser(numero: string) {
  return numero.trim().toUpperCase().replace(/^0+(?=.)/, "");
}

function aSuffixeCamion(numero: string) {
  return /-\d+$/.test(numero.trim());
}

function decouper<T>(liste: T[], taille: number): T[][] {
  const morceaux: T[][] = [];
  for (let debut = 0; debut < liste.length; debut += taille) morceaux.push(liste.slice(debut, debut + taille));
  return morceaux;
}

async function lireCommandesProforma(saisie: string): Promise<CommandeProforma[]> {
  // Le filtre SQL reste large (contient le numero, sans zeros de tete) ; la correspondance exacte est faite en JS
  const coeur = normaliser(saisie);
  const { data, error } = await supabaseServer
    .from("commandes")
    .select("id, client, statut, numero_proforma")
    .ilike("numero_proforma", `%${coeur}%`)
    .order("id", { ascending: true })
    .limit(1000);
  if (error) throw new Error(error.message);

  const camionPrecis = aSuffixeCamion(saisie);
  return ((data ?? []) as CommandeRow[])
    .filter((commande) => {
      const numero = String(commande.numero_proforma ?? "");
      if (!numero.trim()) return false;
      return camionPrecis
        ? normaliser(numero) === normaliser(saisie)
        : normaliser(getBaseProforma(numero.trim())) === normaliser(saisie);
    })
    .map((commande) => ({
      id: commande.id,
      client: String(commande.client ?? "").trim(),
      statut: String(commande.statut ?? "").trim(),
      numeroProforma: String(commande.numero_proforma ?? "").trim(),
    }));
}

export async function lireLignes(commandeIds: number[]): Promise<LigneRow[]> {
  const lignes: LigneRow[] = [];
  for (const morceau of decouper(commandeIds, 100)) {
    for (let debut = 0; ; debut += 1000) {
      const { data, error } = await supabaseServer
        .from("commande_lignes")
        .select("commande_id, article_id, quantite_demandee")
        .in("commande_id", morceau)
        .order("id", { ascending: true })
        .range(debut, debut + 999);
      if (error) throw new Error(error.message);
      const page = (data ?? []) as LigneRow[];
      lignes.push(...page);
      if (page.length < 1000) break;
    }
  }
  return lignes;
}

export async function lireParIds<T>(table: string, colonnes: string, colonneId: string, ids: (number | string)[]): Promise<T[]> {
  const lignes: T[] = [];
  for (const morceau of decouper(ids, 150)) {
    for (let debut = 0; ; debut += 1000) {
      const { data, error } = await supabaseServer
        .from(table)
        .select(colonnes)
        .in(colonneId, morceau)
        .order("id", { ascending: true })
        .range(debut, debut + 999);
      if (error) throw new Error(error.message);
      const page = (data ?? []) as unknown as T[];
      lignes.push(...page);
      if (page.length < 1000) break;
    }
  }
  return lignes;
}

// Commandes (BC) et imports en cours des articles de conditionnement demandes (mpIds = articles_matiere_premiere.id)
export async function lireArrivagesMp(mpIds: number[]): Promise<Arrivages> {
  const commandesParMp = new Map<number, CommandeEnCours[]>();
  const importsParMp = new Map<number, ImportEnCours[]>();
  if (mpIds.length === 0) return { commandesParMp, importsParMp };

  const bcLignes = await lireParIds<BcLigneRow>(
    "bons_commande_matiere_premiere",
    "id, article_id, code, n_doss_4d, n_doss_erp, quantite, statut, date_jour",
    "article_id",
    mpIds
  );
  const ligneIds = bcLignes.map((ligne) => ligne.id);
  const [evenements, statutsDossier] = await Promise.all([
    ligneIds.length > 0
      ? lireParIds<ImportEvenementRow>(
          "bons_commande_mp_imports",
          "id, bc_ligne_id, n_doss_4d_import, n_doss_erp_import, quantite_importee, lot_stock_id, date_import",
          "bc_ligne_id",
          ligneIds
        )
      : Promise.resolve([] as ImportEvenementRow[]),
    lireTousLesStatutsDossier(),
  ]);

  const statutParDossier = new Map(
    statutsDossier.map((ligne) => [cleDossier(ligne.n_doss_4d, ligne.n_doss_erp), ligne])
  );
  const articleParLigne = new Map<number, number>();
  for (const ligne of bcLignes) if (ligne.article_id) articleParLigne.set(ligne.id, ligne.article_id);

  // Quantite DEJA importee par ligne de BC (tous evenements, receptionnes ou pas) : sert au statut et au reste a recevoir
  const importeeParLigne = new Map<number, number>();
  for (const evenement of evenements) {
    importeeParLigne.set(
      evenement.bc_ligne_id,
      (importeeParLigne.get(evenement.bc_ligne_id) ?? 0) + Number(evenement.quantite_importee ?? 0)
    );
  }

  // Commandes en cours : ligne pas "Termine", reste a recevoir = commande - deja importe
  const commandeParMpEtCode = new Map<string, CommandeEnCours & { mpId: number }>();
  for (const ligne of bcLignes) {
    if (!ligne.article_id) continue;
    const quantite = Number(ligne.quantite ?? 0);
    const importee = importeeParLigne.get(ligne.id) ?? 0;
    if (computeStatutBc(quantite, importee, ligne.statut) === "Termine") continue;
    const reste = Math.max(0, quantite - importee);
    if (!(reste > 0)) continue;
    const code = String(ligne.code ?? "").trim() || `ligne ${ligne.id}`;
    const cle = `${ligne.article_id}::${code}`;
    const dateCommande = ligne.date_jour ? String(ligne.date_jour).slice(0, 10) : null;
    const existant = commandeParMpEtCode.get(cle);
    if (existant) {
      existant.quantite += reste;
      if (dateCommande && (!existant.dateCommande || dateCommande < existant.dateCommande)) existant.dateCommande = dateCommande;
    } else {
      commandeParMpEtCode.set(cle, {
        mpId: ligne.article_id,
        code,
        nDoss4d: ligne.n_doss_4d,
        nDossErp: ligne.n_doss_erp,
        quantite: reste,
        dateCommande,
      });
    }
  }
  for (const { mpId, ...commande } of commandeParMpEtCode.values()) {
    const liste = commandesParMp.get(mpId) ?? [];
    liste.push(commande);
    commandesParMp.set(mpId, liste);
  }

  // Imports en transit : evenement pas encore receptionne (pas de lot de stock) dont le dossier n'est pas "Receptionne Rodis"
  const importParMpEtDossier = new Map<string, ImportEnCours & { mpId: number }>();
  for (const evenement of evenements) {
    if (evenement.lot_stock_id !== null) continue;
    const mpId = articleParLigne.get(evenement.bc_ligne_id);
    if (!mpId) continue;
    const cleDoss = cleDossier(evenement.n_doss_4d_import, evenement.n_doss_erp_import);
    const dossier = statutParDossier.get(cleDoss);
    if (dossier?.statut === STATUT_DOSSIER_MP_TERMINE) continue;
    const quantite = Number(evenement.quantite_importee ?? 0);
    if (!(quantite > 0)) continue;
    const cle = `${mpId}::${cleDoss}`;
    const dateImport = evenement.date_import ? String(evenement.date_import).slice(0, 10) : null;
    const existant = importParMpEtDossier.get(cle);
    if (existant) {
      existant.quantite += quantite;
      if (dateImport && (!existant.dateImport || dateImport > existant.dateImport)) existant.dateImport = dateImport;
    } else {
      importParMpEtDossier.set(cle, {
        mpId,
        nDoss4d: evenement.n_doss_4d_import,
        nDossErp: evenement.n_doss_erp_import,
        quantite,
        statutDossier: dossier?.statut ?? "",
        dateImport,
        datePrevueReception: dossier?.date_prevue_reception ?? null,
      });
    }
  }
  for (const { mpId, ...transit } of importParMpEtDossier.values()) {
    const liste = importsParMp.get(mpId) ?? [];
    liste.push(transit);
    importsParMp.set(mpId, liste);
  }

  return { commandesParMp, importsParMp };
}

async function lireTousLesStatutsDossier(): Promise<DossierStatutRow[]> {
  const lignes: DossierStatutRow[] = [];
  for (let debut = 0; ; debut += 1000) {
    const { data, error } = await supabaseServer
      .from("dossiers_import_mp_statut")
      .select("n_doss_4d, n_doss_erp, statut, date_prevue_reception")
      .order("id", { ascending: true })
      .range(debut, debut + 999);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as DossierStatutRow[];
    lignes.push(...page);
    if (page.length < 1000) break;
  }
  return lignes;
}

// sansBesoinsMp : ne calcule que les cartons a produire et le vrac (Besoin Fabrication) - ni le stock, ni les commandes / imports
// des articles de conditionnement ne sont lus, "besoins" reste alors sans valeur.
export async function calculerBesoinProformas(
  saisies: string[],
  options?: { sansBesoinsMp?: boolean; deduireProgrammes?: boolean }
): Promise<ResultatBesoin> {
  const proformas: ProformaSaisie[] = await Promise.all(
    saisies.map(async (saisie) => ({ saisie, commandes: await lireCommandesProforma(saisie) }))
  );
  return calculerBesoinDepuisProformas(proformas, options);
}

// Meme calcul, a partir de proformas dont les commandes sont deja connues (ex : toutes les commandes ouvertes, sans les taper).
// sansStand : les commandes STAND ne prennent pas de stock PF (a utiliser quand elles sont aussi retirees de "proformas").
// deduireProgrammes : les programmes en cours comptent comme du stock PF a venir (meme "Qt en cours de Conditionnement" que le
// Tableau de commande : emballe pas encore en stock + restant a produire des programmes confirmes) ; les cartons qu'ils couvrent
// ne sont plus a produire (aProduire : vrac / matieres premieres chimiques). Pour les ARTICLES DE CONDITIONNEMENT (flacon, capsule...), un
// programme en cours ne fait PAS disparaitre le besoin (aProduireConditionnement) : seuls les cartons deja emballes sont deduits, car le
// flacon n'est consomme qu'a l'emballage - comme le Tableau de commande. Sans cette option le calcul ne change pas.
export async function calculerBesoinDepuisProformas(
  proformas: ProformaSaisie[],
  options?: { sansBesoinsMp?: boolean; sansStand?: boolean; deduireProgrammes?: boolean }
): Promise<ResultatBesoin> {
  // Une commande trouvee par 2 saisies (ex. "3983" et "03983") n'est comptee qu'une fois
  const commandeParId = new Map<number, CommandeProforma>();
  for (const proforma of proformas) for (const commande of proforma.commandes) commandeParId.set(commande.id, commande);
  if (commandeParId.size === 0) return { proformas, articles: [], besoins: [], arrivagesIndisponibles: false };

  const lignes = await lireLignes([...commandeParId.keys()]);

  const cartonsParArticle = new Map<number, number>();
  const parProformaParArticle = new Map<number, Map<string, number>>();
  for (const ligne of lignes) {
    if (!ligne.article_id) continue;
    const cartons = Number(ligne.quantite_demandee ?? 0);
    if (!(cartons > 0)) continue;
    const commande = commandeParId.get(ligne.commande_id);
    const proforma = getBaseProforma(String(commande?.numeroProforma ?? "").trim()) || "-";
    cartonsParArticle.set(ligne.article_id, (cartonsParArticle.get(ligne.article_id) ?? 0) + cartons);
    const parProforma = parProformaParArticle.get(ligne.article_id) ?? new Map<string, number>();
    parProforma.set(proforma, (parProforma.get(proforma) ?? 0) + cartons);
    parProformaParArticle.set(ligne.article_id, parProforma);
  }

  const articleIds = [...cartonsParArticle.keys()];
  if (articleIds.length === 0) return { proformas, articles: [], besoins: [], arrivagesIndisponibles: false };

  const [articlesRows, recettes] = await Promise.all([
    lireParIds<ArticleRow>(
      "articles",
      "id, nom_article, quantite_recette_base, vrac_article_id, vrac_quantite_recette, contenance, piece_par_carton",
      "id",
      articleIds
    ),
    lireParIds<RecetteRow>("recettes_pf", "id, article_pf_id, article_mp_id, quantite", "article_pf_id", articleIds),
  ]);
  const articleParId = new Map(articlesRows.map((article) => [article.id, article]));

  // Cartons deja en stock PF : meme stock et memes commandes que le Tableau de commande (voir l'en-tete du fichier)
  const nomCleParArticle = new Map<number, string>();
  for (const articleId of articleIds) {
    nomCleParArticle.set(articleId, normalizeArticle(String(articleParId.get(articleId)?.nom_article ?? "")));
  }
  const nomsDistincts = [...new Set(articlesRows.map((article) => article.nom_article).filter((nom): nom is string => !!nom))];
  const [articlesMemeNom, commandesActives, enCoursDetail] = await Promise.all([
    nomsDistincts.length > 0
      ? lireParIds<{ id: number; nom_article: string | null; nature: string | null }>("articles", "id, nom_article, nature", "nom_article", nomsDistincts)
      : Promise.resolve([]),
    lireCommandesActives(options?.sansStand),
    options?.deduireProgrammes ? fetchQtEnCoursConditionnementDetaille() : Promise.resolve([]),
  ]);
  // Programme en cours complet (emballe pas encore en stock + restant a produire) : sert au vrac / matieres premieres chimiques ; et ce qui est deja
  // EMBALLE seulement : les seuls cartons dont les articles de conditionnement (flacon, capsule...) sont deja consommes
  const qtEnCoursParNom = additionnerQtEnCours(enCoursDetail);
  const qtEmballeParNom = additionnerQtEnCours(enCoursDetail.filter((detail) => detail.source === "emballe"));
  const stockPfParNom = await fetchArticleStocksFromStockPage(articlesMemeNom.filter((article) => article.nature !== "vrac"));

  // Par article : cartons saisis dans chaque colonne (proforma) ; le stock est attribue colonne apres colonne
  const saisiParNom = new Map<string, Map<string, number>>();
  for (const articleId of articleIds) {
    const nomCle = nomCleParArticle.get(articleId) ?? "";
    if (!nomCle) continue;
    const parCle = saisiParNom.get(nomCle) ?? new Map<string, number>();
    for (const [proforma, cartonsProforma] of parProformaParArticle.get(articleId) ?? []) {
      const cle = `proforma::${proforma}`;
      parCle.set(cle, (parCle.get(cle) ?? 0) + cartonsProforma);
    }
    saisiParNom.set(nomCle, parCle);
  }
  // partNonCouverte : par colonne (proforma), la part des cartons saisis que le stock PF (et les programmes en cours) ne couvre pas
  // (0 a 1) ; manqueSansProgramme : les cartons non couverts si les programmes en cours n'etaient pas deduits.
  // manqueConditionnement / partNonCouverteConditionnement : meme chose pour les ARTICLES DE CONDITIONNEMENT, ou un programme en cours ne couvre
  // rien (le flacon n'est consomme que quand le carton est emballe) : seuls le stock PF et les cartons deja emballes sont deduits
  const manqueParNom = new Map<
    string,
    {
      manque: number;
      manqueSansProgramme: number;
      manqueConditionnement: number;
      saisi: number;
      partNonCouverte: Map<string, number>;
      partNonCouverteConditionnement: Map<string, number>;
    }
  >();
  for (const [nomCle, saisi] of saisiParNom) {
    const quantites = new Map(commandesActives.quantiteParNom.get(nomCle) ?? []);
    const ordre = [...commandesActives.ordreCles];
    // proforma saisie qui n'est plus dans le tableau (livree) : placee en dernier, avec les cartons saisis
    for (const [cle, quantite] of saisi) {
      if (!quantites.has(cle)) {
        quantites.set(cle, quantite);
        ordre.push(cle);
      }
    }
    const stockPf = Math.max(0, stockPfParNom.get(nomCle) ?? 0);
    const enProgramme = Math.max(0, qtEnCoursParNom.get(nomCle) ?? 0);
    const manques = repartirStock(stockPf + enProgramme, ordre, quantites);
    const manquesSansProgramme = enProgramme > 0 ? repartirStock(stockPf, ordre, quantites) : manques;
    const emballe = Math.min(enProgramme, Math.max(0, qtEmballeParNom.get(nomCle) ?? 0));
    const manquesConditionnement =
      emballe <= 0 ? manquesSansProgramme : emballe >= enProgramme ? manques : repartirStock(stockPf + emballe, ordre, quantites);
    let manque = 0;
    let manqueSansProgramme = 0;
    let manqueConditionnement = 0;
    let saisiTotal = 0;
    const partNonCouverte = new Map<string, number>();
    const partNonCouverteConditionnement = new Map<string, number>();
    for (const [cle, quantite] of saisi) {
      const nonCouvert = Math.min(manques.get(cle) ?? 0, quantite);
      const nonCouvertConditionnement = Math.min(manquesConditionnement.get(cle) ?? 0, quantite);
      manque += nonCouvert;
      manqueSansProgramme += Math.min(manquesSansProgramme.get(cle) ?? 0, quantite);
      manqueConditionnement += nonCouvertConditionnement;
      saisiTotal += quantite;
      partNonCouverte.set(cle, quantite > 0 ? nonCouvert / quantite : 0);
      partNonCouverteConditionnement.set(cle, quantite > 0 ? nonCouvertConditionnement / quantite : 0);
    }
    manqueParNom.set(nomCle, {
      manque,
      manqueSansProgramme,
      manqueConditionnement,
      saisi: saisiTotal,
      partNonCouverte,
      partNonCouverteConditionnement,
    });
  }

  const recettesParArticle = new Map<number, RecetteRow[]>();
  for (const ligne of recettes) {
    if (!(Number(ligne.quantite ?? 0) > 0)) continue;
    const liste = recettesParArticle.get(ligne.article_pf_id) ?? [];
    liste.push(ligne);
    recettesParArticle.set(ligne.article_pf_id, liste);
  }

  const mpIds = options?.sansBesoinsMp ? [] : [...new Set(recettes.map((ligne) => ligne.article_mp_id))];
  const vracIds = [...new Set(articlesRows.map((article) => article.vrac_article_id).filter((id): id is number => !!id))];
  // Un souci de lecture des commandes / imports ne doit pas bloquer le calcul du besoin : on le signale seulement
  let arrivagesIndisponibles = false;
  const [mpRows, vracRows, soldesDepotE, arrivages] = await Promise.all([
    mpIds.length > 0 ? lireParIds<MpRow>("articles_matiere_premiere", "id, nom_article, unite, categorie", "id", mpIds) : Promise.resolve([]),
    vracIds.length > 0 ? lireParIds<{ id: number; nom_article: string | null }>("articles", "id, nom_article", "id", vracIds) : Promise.resolve([]),
    options?.sansBesoinsMp ? Promise.resolve([]) : lireStockMpDepotE(),
    lireArrivagesMp(mpIds).catch((): Arrivages => {
      arrivagesIndisponibles = true;
      return { commandesParMp: new Map(), importsParMp: new Map() };
    }),
  ]);
  const mpParId = new Map(mpRows.map((mp) => [mp.id, mp]));
  const vracParId = new Map(vracRows.map((vrac) => [vrac.id, vrac.nom_article ?? `Article ${vrac.id}`]));
  // Stock = celui du Depot E seulement (le seul utilisable pour conditionner, voir lireStockMpDepotE) : stock total du depot,
  // y compris les quantites entrees sans numero de lot (les soldes par lot les ignoraient : "Capsule Kinder Orange" affichait
  // 675 alors que le Depot E en a 58 683)
  const stockParMp = new Map(soldesDepotE.map((solde) => [solde.article_id, solde.stock]));

  const articles: ArticleCommande[] = [];
  const besoinParMp = new Map<
    number,
    {
      besoinTotal: number;
      deduitStock: number;
      deduitProgramme: number;
      besoin: number;
      // articles a produire qui utilisent cet article de conditionnement ; tousArticles : tous les articles commandes qui l'utilisent
      utilisePar: Set<string>;
      tousArticles: Set<string>;
      proformas: Set<string>;
    }
  >();

  for (const articleId of articleIds) {
    const article = articleParId.get(articleId);
    const nom = article?.nom_article ?? `Article ${articleId}`;
    const cartons = cartonsParArticle.get(articleId) ?? 0;
    const lignesRecette = recettesParArticle.get(articleId) ?? [];
    const base = Number(article?.quantite_recette_base ?? 0);

    // Cartons a produire = ce que le stock PF ne couvre pas (voir repartirStock) ; un nom d'article partage entre plusieurs
    // articles repartit le manque au prorata des cartons de chacun
    const nomCle = nomCleParArticle.get(articleId) ?? "";
    const manqueNom = manqueParNom.get(nomCle);
    const aProduireBrut = manqueNom && manqueNom.saisi > 0 ? (manqueNom.manque * cartons) / manqueNom.saisi : cartons;
    const aProduire = aProduireBrut < 1e-6 ? 0 : aProduireBrut;
    const stockPf = nomCle ? (stockPfParNom.get(nomCle) ?? 0) : 0;
    // Cartons que les programmes en cours couvrent a la place du stock PF (meme repartition au prorata si le nom est partage)
    const couvertParProgrammeBrut =
      manqueNom && manqueNom.saisi > 0 ? ((manqueNom.manqueSansProgramme - manqueNom.manque) * cartons) / manqueNom.saisi : 0;
    const couvertParProgramme = couvertParProgrammeBrut < 1e-6 ? 0 : couvertParProgrammeBrut;
    // Cartons dont les ARTICLES DE CONDITIONNEMENT restent a couvrir : un programme en cours ne fait pas disparaitre ce besoin (sans TI, le flacon
    // n'est pas la), seul ce qui est deja emballe est deduit. couvertParProgrammeConditionnement = cartons deduits du programme (emballes).
    const aProduireConditionnementBrut =
      manqueNom && manqueNom.saisi > 0 ? (manqueNom.manqueConditionnement * cartons) / manqueNom.saisi : cartons;
    const aProduireConditionnement = aProduireConditionnementBrut < 1e-6 ? 0 : aProduireConditionnementBrut;
    const couvertParProgrammeConditionnementBrut =
      manqueNom && manqueNom.saisi > 0
        ? ((manqueNom.manqueSansProgramme - manqueNom.manqueConditionnement) * cartons) / manqueNom.saisi
        : 0;
    const couvertParProgrammeConditionnement = couvertParProgrammeConditionnementBrut < 1e-6 ? 0 : couvertParProgrammeConditionnementBrut;
    // Proformas dont des cartons de cet article restent a produire (part non couverte par le stock PF de chaque colonne)
    const proformasNonCouvertes = (aProduireArticle: number, parts: Map<string, number> | undefined) =>
      aProduireArticle > 0
        ? [...(parProformaParArticle.get(articleId) ?? new Map<string, number>()).entries()]
            .map(([proforma, cartonsProforma]) => ({
              proforma,
              cartons: cartonsProforma * (parts?.get(`proforma::${proforma}`) ?? 1),
            }))
            .filter((ligne) => ligne.cartons > 1e-6)
        : [];
    const aProduireParProforma = proformasNonCouvertes(aProduire, manqueNom?.partNonCouverte);
    const aProduireParProformaConditionnement = proformasNonCouvertes(
      aProduireConditionnement,
      manqueNom?.partNonCouverteConditionnement
    );

    // Recette conditionnement : verifiee des qu'il reste des cartons dont les articles de conditionnement sont a couvrir
    let statutRecette: StatutRecette = "ok";
    if (aProduireConditionnement <= 0) statutRecette = "couvert_stock";
    else if (lignesRecette.length === 0) statutRecette = "sans_recette";
    else if (!(base > 0)) statutRecette = "lot_inconnu";

    // Cartons deja couverts par le stock PF : ce qui n'est ni a produire, ni couvert par un programme en cours (meme valeur pour les articles de
    // conditionnement : le stock PF ne depend pas du programme)
    const couvertParStock = Math.max(0, cartons - aProduire - couvertParProgramme);

    // Recette exploitable (au moins une ligne et le nombre de cartons du lot connu) : le besoin de chaque article de conditionnement
    // pour TOUS les cartons commandes, ce que le stock PF et les cartons deja emballes en couvrent, et ce qu'il reste a couvrir
    if (lignesRecette.length > 0 && base > 0) {
      for (const ligne of lignesRecette) {
        const pourCartons = (nombreCartons: number) => (nombreCartons * Number(ligne.quantite)) / base;
        const courant = besoinParMp.get(ligne.article_mp_id) ?? {
          besoinTotal: 0,
          deduitStock: 0,
          deduitProgramme: 0,
          besoin: 0,
          utilisePar: new Set<string>(),
          tousArticles: new Set<string>(),
          proformas: new Set<string>(),
        };
        courant.besoinTotal += pourCartons(cartons);
        courant.deduitStock += pourCartons(couvertParStock);
        courant.deduitProgramme += pourCartons(couvertParProgrammeConditionnement);
        courant.besoin += pourCartons(aProduireConditionnement);
        courant.tousArticles.add(nom);
        if (aProduireConditionnement > 0) {
          courant.utilisePar.add(nom);
          for (const { proforma } of aProduireParProformaConditionnement) courant.proformas.add(proforma);
        }
        besoinParMp.set(ligne.article_mp_id, courant);
      }
    }

    // Vrac : meme regle que la page de la recette (quantite saisie pour le lot, sinon pieces par carton x contenance)
    let vracKgParCarton: number | null = null;
    if (article?.vrac_article_id) {
      if (article.vrac_quantite_recette !== null && article.vrac_quantite_recette !== undefined) {
        vracKgParCarton = Number(article.vrac_quantite_recette) / (base > 0 ? base : 1);
      } else if (article.piece_par_carton && article.contenance) {
        vracKgParCarton = Number(article.piece_par_carton) * Number(article.contenance);
      }
    }
    const vracKg = vracKgParCarton !== null && aProduire > 0 ? aProduire * vracKgParCarton : null;

    articles.push({
      articleId,
      nom,
      cartons,
      stockPf,
      couvertParStock,
      qtEnProgramme: nomCle ? Math.max(0, qtEnCoursParNom.get(nomCle) ?? 0) : 0,
      couvertParProgramme,
      couvertParProgrammeConditionnement,
      aProduire,
      aProduireConditionnement,
      parProforma: [...(parProformaParArticle.get(articleId) ?? new Map<string, number>()).entries()].map(
        ([proforma, cartonsProforma]) => ({ proforma, cartons: cartonsProforma })
      ),
      aProduireParProforma,
      statutRecette,
      nbLignesRecette: lignesRecette.length,
      vracKg,
      vracKgParCarton,
      vracNom: article?.vrac_article_id ? (vracParId.get(article.vrac_article_id) ?? null) : null,
      vracArticleId: article?.vrac_article_id ?? null,
    });
  }

  // TI deja faits (Depot E vers Depot B) pour les programmes en cours des articles de ces proformas : ce qui est deja sorti pour un programme et pas
  // encore consomme est deduit du besoin (jamais plus que le besoin) et range dans "deduitProgramme" - le besoin reste egal a besoinTotal -
  // deduitStock - deduitProgramme. Comme les autres deductions de programmes, seulement avec l'option deduireProgrammes. Un souci de lecture ne
  // bloque pas le calcul : le besoin est alors montre sans cette deduction (le manque ne peut qu'etre surestime, jamais cache).
  if (options?.deduireProgrammes && !options?.sansBesoinsMp && besoinParMp.size > 0) {
    let tiParMp = new Map<number, DeductionTiMp>();
    try {
      tiParMp = await calculerDeductionTiProgrammes({ articleIds: new Set(articleIds) });
    } catch {
      tiParMp = new Map();
    }
    for (const [articleMpId, valeur] of besoinParMp) {
      const deduitTi = Math.min(tiParMp.get(articleMpId)?.deduction ?? 0, valeur.besoin);
      if (!(deduitTi > 1e-6)) continue;
      valeur.besoin -= deduitTi;
      valeur.deduitProgramme += deduitTi;
    }
  }

  const besoins: BesoinArticleConditionnement[] = [...besoinParMp.entries()].map(([articleMpId, valeur]) => {
    const mp = mpParId.get(articleMpId);
    const stock = stockParMp.get(articleMpId) ?? 0;
    // Un stock negatif (sorties saisies en trop) n'est pas du stock a "rembourser" : on compte au plus 0 de disponible
    const manqueBrut = Math.max(0, valeur.besoin - Math.max(stock, 0));
    // arrondi pour ne pas afficher un manque de 0,0000001 cause par les virgules flottantes
    const manque = manqueBrut < 1e-6 ? 0 : manqueBrut;
    const commandes = (arrivages.commandesParMp.get(articleMpId) ?? []).sort((a, b) => b.quantite - a.quantite);
    const imports = (arrivages.importsParMp.get(articleMpId) ?? []).sort((a, b) => b.quantite - a.quantite);
    const commandeTotal = commandes.reduce((somme, commande) => somme + commande.quantite, 0);
    const importTotal = imports.reduce((somme, transit) => somme + transit.quantite, 0);
    const resteBrut = Math.max(0, manque - commandeTotal - importTotal);
    return {
      articleMpId,
      nom: mp?.nom_article ?? `Article MP ${articleMpId}`,
      unite: mp?.unite ?? "",
      categorie: mp?.categorie ?? "",
      type: typeConditionnement(mp?.categorie),
      besoinTotal: valeur.besoinTotal,
      deduitStock: valeur.deduitStock,
      deduitProgramme: valeur.deduitProgramme,
      besoin: valeur.besoin,
      stock,
      manque,
      // les articles a produire d'abord ; si tout est couvert, tous les articles commandes qui l'utilisent
      utilisePar: [...(valeur.utilisePar.size > 0 ? valeur.utilisePar : valeur.tousArticles)].sort((a, b) =>
        a.localeCompare(b, "fr", { sensitivity: "base" })
      ),
      proformas: [...valeur.proformas].sort((a, b) => a.localeCompare(b, "fr", { numeric: true })),
      commandes,
      commandeTotal,
      imports,
      importTotal,
      resteACouvrir: resteBrut < 1e-6 ? 0 : resteBrut,
    };
  });
  // Par couleur : non couverts d'abord, puis en manque couverts par une commande / un import, puis le reste. Dans chaque
  // couleur : d'abord tous les articles de conditionnement PLASTIQUE, puis les articles de conditionnement COSMETIQUE (sans les melanger),
  // puis les autres.
  const rangBesoin = (besoin: BesoinArticleConditionnement) => (besoin.resteACouvrir > 0 ? 0 : besoin.manque > 0 ? 1 : 2);
  const rangType = (type: TypeConditionnement) => rangTypeConditionnement(type);
  besoins.sort(
    (a, b) =>
      rangBesoin(a) - rangBesoin(b) ||
      rangType(a.type) - rangType(b.type) ||
      a.nom.localeCompare(b.nom, "fr", { sensitivity: "base" })
  );

  articles.sort((a, b) => {
    const rang = (statut: StatutRecette) =>
      statut === "sans_recette" ? 0 : statut === "lot_inconnu" ? 1 : statut === "ok" ? 2 : 3;
    return rang(a.statutRecette) - rang(b.statutRecette) || a.nom.localeCompare(b.nom, "fr", { sensitivity: "base" });
  });

  return { proformas, articles, besoins, arrivagesIndisponibles };
}
