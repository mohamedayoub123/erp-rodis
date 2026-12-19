// Alerte stock matiere premiere : lectures et calcul des lignes en alerte.

import {
  fetchAllArticlesMp,
  fetchAllBcLignes,
  fetchAllImportEvenements,
  fetchAllDossierStatuts,
  type BcRef,
  type DossierRef,
  type AlerteRow,
  couleurAlerte,
  ORDRE_COULEURS,
} from "./donnees";
import { fetchAgregatsMpParArticle } from "@/lib/mp-agregats";
import { lireStockMpDepotE, type StockMpDepotRow } from "@/lib/lot-balances-mp";
import { lireTransferOrdersEnCoursDepot, type TransferOrdersArticle } from "@/lib/transfer-orders-en-cours";
import { dossierKey } from "@/lib/dossier-import-mp";
import { computeStatutBc } from "../bc/constants";
import { matchesArticleSearch } from "@/lib/article-search";
import { correspondALaListe, construireQuery, optionsDistinctes } from "@/lib/filtre-multiple";
import { comparerCategorieEtSousFamille } from "@/lib/ordre-categories-mp";

// Plus de 1100 articles en alerte rendaient ~4 Mo de HTML a chaque ouverture :
// le tableau montre les premiers de la liste triee, "Voir tout" affiche le
// reste (le filtre et l'export Excel portent toujours sur tout).
const LIMITE_LIGNES = 150;

export async function preparerAlertes({
  params,
  q,
  qLower,
  categoriesChoisies,
  sousFamillesChoisies,
  hideLowThreshold,
}: {
  params: { q?: string; categorie?: string | string[]; sous_famille?: string | string[]; hide_low_threshold?: string; tout?: string };
  q: string;
  qLower: string;
  categoriesChoisies: string[];
  sousFamillesChoisies: string[];
  hideLowThreshold: boolean;
}) {
  const [
    { rows: articles, error: articlesError },
    { rows: agregats, error: mouvementsError },
    { rows: bcLignes, error: bcError },
    { rows: importEvenements, error: importError },
    { rows: dossierStatuts, error: statutError },
    { rows: stockDepotE, error: depotEError },
    { parArticle: transferOrders, error: transferOrdersError },
  ] = await Promise.all([
    fetchAllArticlesMp(),
    fetchAgregatsMpParArticle(),
    fetchAllBcLignes(),
    fetchAllImportEvenements(),
    fetchAllDossierStatuts(),
    // lireStockMpDepotE leve une erreur de lecture : on l'affiche comme les autres, jamais un stock a 0 qui ferait croire a une alerte
    lireStockMpDepotE().then(
      (rows) => ({ rows, error: null }),
      (e: unknown) => ({
        rows: [] as StockMpDepotRow[],
        error: { message: `Stock Depot E : ${e instanceof Error ? e.message : String(e)}` },
      })
    ),
    // Ce que les TO partis du Depot E vont encore en sortir : une erreur est affichee (jamais un stock sans la deduction des TO, qui ferait
    // croire qu'il en reste plus qu'en realite)
    lireTransferOrdersEnCoursDepot("Depot E").then(
      (parArticle) => ({ parArticle, error: null }),
      (e: unknown) => ({
        parArticle: new Map<number, TransferOrdersArticle>(),
        error: { message: `Transfer Orders du Depot E : ${e instanceof Error ? e.message : String(e)}` },
      })
    ),
  ]);

  const error = articlesError || mouvementsError || bcError || importError || statutError || depotEError || transferOrdersError;

  const datePrevueByDossier = new Map(
    dossierStatuts.map((row) => [dossierKey(row.n_doss_4d, row.n_doss_erp), row.date_prevue_reception])
  );

  // Stock actuel = stock du Depot E SEULEMENT (decision de l'utilisateur :
  // le stock des autres depots - Depot B, Depot F... - ne compte pas, comme
  // dans "Stock Alert MP par commande"), MOINS ce que les Transfer Orders
  // (TO) partis du Depot E vont encore en sortir (TO approuves : quantite
  // restante reservee ; TO en attente : quantite demandee - comme la
  // Statistique Article Plastique). Un article sans stock au Depot E
  // vaut 0 ; le stock peut etre negatif (sorties saisies en trop). Alerte
  // des que ce stock descend a ou sous le seuil "Stock min" de l'article.
  // Un article SANS AUCUNE consommation sur 12 mois n'a pas de mouvement :
  // il n'est jamais mis en alerte (demande de l'utilisateur).
  //
  // Consommation (sortie) sur plusieurs fenetres glissantes (1/3/6/12 mois)
  // + Entree sur 12/3 mois - date_jour, meme convention "AAAA-MM-JJ" que le
  // reste de l'appli. Donne un apercu de la vitesse de consommation/
  // reapprovisionnement d'un article en alerte, sans avoir a rouvrir Stock MP.
  // Ces sommes sont calculees directement par la base (une ligne par article,
  // voir lib/mp-agregats.ts) au lieu de telecharger tous les mouvements.
  const stockByArticle = new Map<number, number>();
  const consommationByPeriodAndArticle: Record<1 | 3 | 6 | 12, Map<number, number>> = {
    1: new Map(),
    3: new Map(),
    6: new Map(),
    12: new Map(),
  };
  const entree12MoisByArticle = new Map<number, number>();
  const entree3MoisByArticle = new Map<number, number>();

  for (const solde of stockDepotE) stockByArticle.set(solde.article_id, solde.stock);

  for (const row of agregats) {
    consommationByPeriodAndArticle[1].set(row.article_id, Number(row.sortie_1_mois ?? 0));
    consommationByPeriodAndArticle[3].set(row.article_id, Number(row.sortie_3_mois ?? 0));
    consommationByPeriodAndArticle[6].set(row.article_id, Number(row.sortie_6_mois ?? 0));
    consommationByPeriodAndArticle[12].set(row.article_id, Number(row.sortie_12_mois ?? 0));
    entree12MoisByArticle.set(row.article_id, Number(row.entree_12_mois ?? 0));
    entree3MoisByArticle.set(row.article_id, Number(row.entree_3_mois ?? 0));
  }

  // "Qte importee TOTALE" (tous evenements confondus, receptionnes ou pas)
  // sert uniquement a calculer le statut (voir computeStatutBc) - a ne pas
  // confondre avec importRefsByArticle plus bas, filtre sur lot_stock_id
  // null pour l'affichage "en cours d'import pas encore receptionne". Sans
  // ce total non filtre, un BC entierement receptionne retomberait a "Qte
  // importee=0" (plus aucun evenement "encore ouvert" a sommer) et resterait
  // affiche comme si sa quantite etait encore a commander - meme correctif
  // que sur statistique/page.tsx et bc/page.tsx.
  const quantiteImporteeTotaleByLigneId = new Map<number, number>();
  for (const evenement of importEvenements) {
    quantiteImporteeTotaleByLigneId.set(
      evenement.bc_ligne_id,
      (quantiteImporteeTotaleByLigneId.get(evenement.bc_ligne_id) ?? 0) + Number(evenement.quantite_importee ?? 0)
    );
  }

  // Pour chaque article, retrouve les BC (avec leur doss.) qui le
  // concernent, et via leurs lignes les evenements d'import (avec leur
  // propre doss., qui peut differer du doss. de la BC) - pour voir tout de
  // suite si un article en alerte est deja commande/en cours d'import. Un BC
  // deja Termine (entierement receptionne/transfere en stock) est exclu :
  // sinon sa quantite commandee restait affichee ici pour toujours, meme
  // apres avoir ete entierement receptionnee (bug reel signale).
  const bcRefsByArticle = new Map<number, BcRef[]>();
  const articleByLigneId = new Map<number, number>();
  for (const ligne of bcLignes) {
    if (!ligne.article_id) continue;
    articleByLigneId.set(ligne.id, ligne.article_id);
    const quantite = Number(ligne.quantite ?? 0);
    const quantiteImportee = quantiteImporteeTotaleByLigneId.get(ligne.id) ?? 0;
    if (computeStatutBc(quantite, quantiteImportee, ligne.statut) === "Termine") continue;
    const list = bcRefsByArticle.get(ligne.article_id) ?? [];
    list.push({
      code: ligne.code,
      date: ligne.date_jour,
      nDoss4d: ligne.n_doss_4d,
      nDossErp: ligne.n_doss_erp,
      // Reste a recevoir, pas la quantite commandee brute (voir Statistique
      // MP, meme correctif).
      quantite: Math.max(0, quantite - quantiteImportee),
    });
    bcRefsByArticle.set(ligne.article_id, list);
  }

  // Un dossier deja "Receptionne Rodis" n'est plus un import en cours (meme regle que Statistique MP) : il ne met pas la case en vert
  // et n'empeche pas le jaune d'un BC sans import.
  const dossiersRecus = new Set(
    dossierStatuts.filter((row) => row.statut === "Receptionne Rodis").map((row) => dossierKey(row.n_doss_4d, row.n_doss_erp))
  );

  // "Qte importee" par dossier ne compte que les evenements "Creer import"
  // (lot_stock_id null) - une Reception ecrit sa propre ligne dans la meme
  // table pour l'historique, qu'il ne faut pas recompter en plus (meme
  // regle que la page Import, voir commande/[id]/page.tsx).
  const importRefsByArticle = new Map<number, Map<string, DossierRef>>();
  for (const evenement of importEvenements) {
    if (evenement.lot_stock_id !== null) continue;
    const articleId = articleByLigneId.get(evenement.bc_ligne_id);
    if (!articleId) continue;
    const key = dossierKey(evenement.n_doss_4d_import, evenement.n_doss_erp_import);
    if (dossiersRecus.has(key)) continue;
    const map = importRefsByArticle.get(articleId) ?? new Map<string, DossierRef>();
    const existing = map.get(key);
    map.set(key, {
      nDoss4d: evenement.n_doss_4d_import,
      nDossErp: evenement.n_doss_erp_import,
      qteImportee: (existing?.qteImportee ?? 0) + Number(evenement.quantite_importee ?? 0),
      datePrevueReception: datePrevueByDossier.get(key) ?? null,
    });
    importRefsByArticle.set(articleId, map);
  }

  const alertes: AlerteRow[] = articles
    .filter((article) => article.min_stock !== null)
    .map((article) => {
      const stockDepotEReel = stockByArticle.get(article.id) ?? 0;
      const to = transferOrders.get(article.id);
      const toDeduits = Math.round(((to?.reserve ?? 0) + (to?.enAttente ?? 0)) * 1e6) / 1e6 || 0;
      const stockApresTo = Math.round((stockDepotEReel - toDeduits) * 1e6) / 1e6 || 0;
      const consommation3Mois = consommationByPeriodAndArticle[3].get(article.id) ?? 0;
      const consommation12Mois = consommationByPeriodAndArticle[12].get(article.id) ?? 0;
      const bcRefs = bcRefsByArticle.get(article.id) ?? [];
      const importRefs = [...(importRefsByArticle.get(article.id)?.values() ?? [])];
      return {
        article_id: article.id,
        nom_article: article.nom_article,
        categorie: article.categorie,
        sous_famille: article.sous_famille,
        unite: article.unite,
        stock_actuel: stockApresTo,
        stock_depot_e: stockDepotEReel,
        to_deduits: toDeduits,
        tos: to?.tos ?? [],
        couleur: couleurAlerte(stockApresTo, consommation3Mois, bcRefs.length > 0, importRefs.length > 0),
        jours_stock: consommation12Mois > 0 ? Math.max(0, stockApresTo) * 365 / consommation12Mois : null,
        min_stock: article.min_stock as number,
        consommation_1_mois: consommationByPeriodAndArticle[1].get(article.id) ?? 0,
        consommation_3_mois: consommation3Mois,
        consommation_6_mois: consommationByPeriodAndArticle[6].get(article.id) ?? 0,
        consommation_12_mois: consommation12Mois,
        entree_12_mois: entree12MoisByArticle.get(article.id) ?? 0,
        entree_3_mois: entree3MoisByArticle.get(article.id) ?? 0,
        utilisation_produit: article.utilisation,
        bcRefs,
        importRefs,
      };
    })
    .filter((row) => row.stock_actuel <= row.min_stock)
    // aucun mouvement de sortie sur 12 mois : pas d'alerte
    .filter((row) => row.consommation_12_mois > 0)
    .filter((row) => !qLower || matchesArticleSearch(row.nom_article, qLower))
    .filter((row) => correspondALaListe(row.categorie, categoriesChoisies))
    .filter((row) => correspondALaListe(row.sous_famille, sousFamillesChoisies))
    .filter((row) => !hideLowThreshold || row.min_stock > 1)
    // Classement : 1) la categorie (BASE, MP cosmetique... voir ORDRE_CATEGORIES, les autres a la fin par nom) ; 2) la sous-famille (par nom) ;
    // 3) dans chaque sous-famille la couleur, du plus urgent au moins urgent (orange, jaune, vert, puis blanc) ; 4) le nom d'article.
    // L'Excel et les 150 premieres lignes affichees suivent le meme ordre.
    .sort(
      (a, b) =>
        comparerCategorieEtSousFamille(a, b) ||
        (a.couleur ? ORDRE_COULEURS[a.couleur] : ORDRE_COULEURS.blanc) - (b.couleur ? ORDRE_COULEURS[b.couleur] : ORDRE_COULEURS.blanc) ||
        a.nom_article.localeCompare(b.nom_article, "fr", { sensitivity: "base" })
    );

  const toutAffiche = params.tout === "1";
  const alertesAffichees = toutAffiche ? alertes : alertes.slice(0, LIMITE_LIGNES);
  const hrefVoirTout = `/stock/matiere-premiere/alerte?${construireQuery(
    { q, hide_low_threshold: hideLowThreshold ? "1" : undefined, tout: "1" },
    { categorie: categoriesChoisies, sous_famille: sousFamillesChoisies }
  )}`;

  const articleOptions = [...new Set(articles.map((article) => article.nom_article))].map(
    (label, index) => ({ id: index, label })
  );
  const categorieOptions = optionsDistinctes(articles.map((article) => article.categorie));
  const sousFamilleOptions = optionsDistinctes(articles.map((article) => article.sous_famille));

  return {
    error,
    alertes,
    alertesAffichees,
    hrefVoirTout,
    articleOptions,
    categorieOptions,
    sousFamilleOptions,
  };
}
