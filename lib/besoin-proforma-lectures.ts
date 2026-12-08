// Besoin conditionnement par proforma : les lectures en base.

import { supabaseServer } from "@/lib/supabase-server";
import { buildCommandeKey } from "@/app/tableau-commandes/family-data";
import { normalizeArticle } from "@/app/tableau-commandes/stock-articles";
import type { CommandeProforma, LigneRow, Arrivages, CommandeEnCours, ImportEnCours } from "@/lib/besoin-conditionnement-proforma";
import { getBaseProforma } from "@/lib/commandes";
import { decouper } from "@/lib/decouper";
import { cleDossier } from "@/lib/cle-dossier";
import { computeStatutBc } from "@/app/stock/matiere-premiere/bc/constants";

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

type CommandeRow = { id: number; client: string | null; statut: string | null; numero_proforma: string | null };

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
export async function lireCommandesActives(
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

export async function lireCommandesProforma(saisie: string): Promise<CommandeProforma[]> {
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
