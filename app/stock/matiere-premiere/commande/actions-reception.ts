"use server";

// La reception de matiere premiere.

import { lireArticlesMp } from "../lectures";
import { requireEditAccess, revalidateCommandeMpPages } from "./droits";
import { contenanceMpDisponible, conditionnementMpDisponible, lireContenance, lireConditionnement } from "@/lib/contenance-mp";
import { lireDimensionsColis } from "@/lib/volume-colis";
import { parseOptionalText } from "@/lib/lire-formulaire";
import { resolveDevise } from "@/lib/devise-options";
import { supabaseServer } from "@/lib/supabase-server";
import { normalizeArticle } from "../cle-article";
import { revalidatePath } from "next/cache";
import { STATUT_DOSSIER_MP_OPTIONS } from "./constants";
import { recalculerEcritureAchatMp } from "./ecriture-achat";

const fetchAllArticlesMp = async () => (await lireArticlesMp<{ id: number; nom_article: string }>("id, nom_article", null)).rows;

// Enregistre une reception (numero de lot, dates, quantite) pour une ligne
// de commande, depuis le detail d'un dossier Import. Contrairement a
// "Creer import" (bc/actions.ts), la quantite receptionnee peut etre plus
// petite OU plus grande que la quantite commandee - des qu'on receptionne,
// la ligne passe au statut "Receptionne" (vert), quel que soit l'ecart. La
// quantite receptionnee entre aussi reellement dans le stock MP (meme table
// lots_stock_matiere_premiere que les entrees classiques), sinon le Stock MP
// et le Stock Alert MP ne bougeraient jamais suite a une reception.
export async function createReceptionMpAction(formData: FormData) {
  const currentUser = await requireEditAccess();
  // Contenance du lot recu (en kg, ou en pieces pour un article compte a la piece) et son type (Sac, Fut, Barrique,
  // Carton) : obligatoires avec le numero de lot, car un meme
  // article peut arriver avec une contenance differente d'un lot a l'autre. Chaque partie n'est demandee qu'une fois son
  // SQL execute (add_contenance_mp.sql, add_conditionnement_mp.sql).
  const [avecContenance, avecType] = await Promise.all([contenanceMpDisponible(), conditionnementMpDisponible()]);
  const contenance = lireContenance(formData.get("contenance"));
  const conditionnement = lireConditionnement(formData.get("conditionnement"));
  // Dimensions d'un colis (cm), facultatives mais toutes les 3 ensemble : elles restent sur l'article (modifiables aussi sur la
  // fiche Produit) et donnent le volume du dossier ; rien n'est enregistre si les 3 sont vides.
  const dimensionsColis = lireDimensionsColis(formData);

  const bcLigneId = Number(String(formData.get("bc_ligne_id") || "0"));
  const quantiteRaw = String(formData.get("quantite_importee") || "").trim().replace(",", ".");
  const quantiteImportee = quantiteRaw ? Number(quantiteRaw) : null;
  const numeroLot = parseOptionalText(formData, "numero_lot");
  const dateFabrication = parseOptionalText(formData, "date_fabrication");
  const dateExpiration = parseOptionalText(formData, "date_expiration");
  const dateReception = parseOptionalText(formData, "date_reception");
  const nDoss4dImport = parseOptionalText(formData, "n_doss_4d_import");
  const nDossErpImport = parseOptionalText(formData, "n_doss_erp_import");
  const prixUnitaireRaw = String(formData.get("prix_unitaire") || "").trim().replace(",", ".");
  const prixUnitaire = prixUnitaireRaw ? Number(prixUnitaireRaw) : null;
  const devise = resolveDevise(String(formData.get("devise") || ""));
  const tauxChangeRaw = String(formData.get("taux_change") || "").trim().replace(",", ".");
  const tauxChange = tauxChangeRaw ? Number(tauxChangeRaw) : null;

  if (!bcLigneId || quantiteImportee === null || Number.isNaN(quantiteImportee) || quantiteImportee <= 0) {
    throw new Error("Quantite receptionnee invalide.");
  }

  if (prixUnitaireRaw && (prixUnitaire === null || Number.isNaN(prixUnitaire) || prixUnitaire < 0)) {
    throw new Error("Prix unitaire invalide.");
  }

  if (prixUnitaire !== null && devise !== "FCFA" && (tauxChange === null || Number.isNaN(tauxChange) || tauxChange <= 0)) {
    throw new Error("Taux de change invalide.");
  }

  if (!numeroLot) {
    throw new Error("Le numero de lot est obligatoire pour receptionner.");
  }

  if (avecContenance && (contenance === null || contenance <= 0)) {
    throw new Error("La contenance du lot est obligatoire pour receptionner (ex : 25 kg pour un sac de 25 kg, ou 1000 pieces pour un carton de 1000 pieces).");
  }
  if (avecType && conditionnement === null) {
    throw new Error("Le type de contenance du lot est obligatoire pour receptionner : choisis Sac, Fut, Barrique, Carton, Bidon ou Colis.");
  }
  const champContenance = {
    ...(avecContenance ? { contenance } : {}),
    ...(avecType ? { conditionnement } : {}),
  };

  if (!dateFabrication) {
    throw new Error("La date de fabrication est obligatoire pour receptionner.");
  }

  if (!dateExpiration) {
    throw new Error("La date d'expiration est obligatoire pour receptionner.");
  }

  if (!dateReception) {
    throw new Error("La date de reception est obligatoire pour receptionner.");
  }

  const { data: ligneRow, error: ligneError } = await supabaseServer
    .from("bons_commande_matiere_premiere")
    .select("id, article_id, article_label")
    .eq("id", bcLigneId)
    .maybeSingle();

  if (ligneError || !ligneRow) {
    throw new Error("Ligne de commande introuvable.");
  }

  const ligne = ligneRow as { article_id: number | null; article_label: string | null };
  let articleId = ligne.article_id;

  // Certaines lignes de commande plus anciennes ont un article_id reste
  // null (bug de correspondance corrige depuis sur la creation de
  // commande) - on retente ici la resolution par nom avant d'abandonner,
  // pour ne pas bloquer la reception d'une commande deja existante.
  if (!articleId && ligne.article_label) {
    const target = normalizeArticle(ligne.article_label);
    const allArticles = await fetchAllArticlesMp();
    const found = allArticles.find(
      (article) => normalizeArticle(article.nom_article) === target
    );

    if (found) {
      articleId = found.id;
      await supabaseServer
        .from("bons_commande_matiere_premiere")
        .update({ article_id: articleId })
        .eq("id", bcLigneId);
    }
  }

  if (!articleId) {
    throw new Error(
      "Cet article n'est pas reconnu dans Articles Matiere Premiere - impossible de l'ajouter au stock. Verifie l'orthographe de l'article sur la commande."
    );
  }

  const { data: articleRow } = await supabaseServer
    .from("articles_matiere_premiere")
    .select("unite, depot_id, longueur, largeur, hauteur")
    .eq("id", articleId)
    .maybeSingle();

  const articleInfo = articleRow as {
    unite: string | null;
    depot_id: number | null;
    longueur: number | null;
    largeur: number | null;
    hauteur: number | null;
  } | null;
  const unite = articleInfo?.unite ?? null;
  // Sans depot, la reception est invisible dans les colonnes "Disponible
  // Depot" (Verifier Stock, TO/TI) et le filtre Depot de Stock MP - meme si
  // la quantite existe bien en base.
  const depotId = articleInfo?.depot_id ?? null;

  // Dimensions du colis saisies a la reception : enregistrees sur l'article (seulement si elles changent), AVANT toute ecriture
  // de la reception pour qu'une erreur ici ne laisse pas une reception a moitie faite.
  if (
    dimensionsColis &&
    (Number(articleInfo?.longueur) !== dimensionsColis.longueur ||
      Number(articleInfo?.largeur) !== dimensionsColis.largeur ||
      Number(articleInfo?.hauteur) !== dimensionsColis.hauteur)
  ) {
    const { error: dimensionsError } = await supabaseServer
      .from("articles_matiere_premiere")
      .update(dimensionsColis)
      .eq("id", articleId);

    if (dimensionsError) {
      throw new Error(`Dimensions du colis non enregistrees : ${dimensionsError.message}`);
    }
    revalidatePath("/articles/matiere-premiere");
    revalidatePath(`/produit/mp/${articleId}`);
  }

  const fournisseur = parseOptionalText(formData, "fournisseur");

  // Si une "declaration" d'import existe deja pour cette ligne (bouton
  // "Creer import" cote BC, createImportEvenementAction) et pas encore
  // receptionnee, la Reception la reutilise/reconcilie au lieu d'en creer
  // une nouvelle - sinon la declaration reste orpheline pour toujours
  // (jamais cloturee) et s'affiche a tort comme "encore en attente"
  // partout (Import MP, Commande MP, Statistique MP) alors que le lot est
  // deja bien entre en stock. Confirme sur un vrai cas (WHITE SECRET,
  // "1850 date prevue non saisie") et un nettoyage de 40 doublons
  // historiques (7 813 050 unites) le 2026-08-13.
  // La declaration peut etre receptionnee en plusieurs fois (livraison
  // partielle/fractionnee) - une simple egalite exacte de quantite ratait
  // ce cas (declaration de 460200 receptionnee en 339400 + 120800 : aucune
  // des 2 receptions ne correspond exactement, donc l'ancienne version
  // laissait la declaration orpheline). Confirme sur BC17 (6 articles,
  // 5 442 000 unites fantomes) le 2026-08-13.
  const { data: existingDeclaration } = await supabaseServer
    .from("bons_commande_mp_imports")
    .select("id, quantite_importee")
    .eq("bc_ligne_id", bcLigneId)
    .is("lot_stock_id", null)
    .order("id", { ascending: true })
    .limit(1)
    .maybeSingle();

  const declaration = existingDeclaration as { id: number; quantite_importee: number } | null;
  const declarationQuantite = declaration ? Number(declaration.quantite_importee) : null;

  let importId: number;
  if (declaration && declarationQuantite !== null && declarationQuantite > quantiteImportee) {
    // Reception partielle d'une declaration plus grande : on reduit la
    // declaration du montant recu maintenant (elle reste ouverte pour le
    // reste, encore a receptionner) et on cree une ligne separee pour la
    // portion recue.
    const { error: reduceError } = await supabaseServer
      .from("bons_commande_mp_imports")
      .update({ quantite_importee: declarationQuantite - quantiteImportee })
      .eq("id", declaration.id);

    if (reduceError) {
      throw new Error(reduceError.message);
    }

    const { data: importRow, error: insertImportError } = await supabaseServer
      .from("bons_commande_mp_imports")
      .insert([
        {
          bc_ligne_id: bcLigneId,
          quantite_importee: quantiteImportee,
          n_doss_4d_import: nDoss4dImport,
          n_doss_erp_import: nDossErpImport,
          ...champContenance,
          numero_lot: numeroLot,
          date_fabrication: dateFabrication,
          date_expiration: dateExpiration,
          date_import: dateReception,
        },
      ])
      .select("id")
      .single();

    if (insertImportError) {
      throw new Error(insertImportError.message);
    }

    importId = (importRow as { id: number }).id;
  } else if (declaration) {
    // Reception qui couvre exactement, ou depasse, la declaration ouverte
    // (cas exact d'origine + cas d'une reception plus grande que ce qui
    // avait ete declare) : on cloture cette declaration en l'alignant sur
    // la quantite reellement recue au lieu d'en creer une autre.
    importId = declaration.id;
    const { error: updateImportError } = await supabaseServer
      .from("bons_commande_mp_imports")
      .update({
        quantite_importee: quantiteImportee,
        n_doss_4d_import: nDoss4dImport,
        n_doss_erp_import: nDossErpImport,
        ...champContenance,
        numero_lot: numeroLot,
        date_fabrication: dateFabrication,
        date_expiration: dateExpiration,
        date_import: dateReception,
      })
      .eq("id", importId);

    if (updateImportError) {
      throw new Error(updateImportError.message);
    }
  } else {
    const { data: importRow, error: insertImportError } = await supabaseServer
      .from("bons_commande_mp_imports")
      .insert([
        {
          bc_ligne_id: bcLigneId,
          quantite_importee: quantiteImportee,
          n_doss_4d_import: nDoss4dImport,
          n_doss_erp_import: nDossErpImport,
          ...champContenance,
          numero_lot: numeroLot,
          date_fabrication: dateFabrication,
          date_expiration: dateExpiration,
          date_import: dateReception,
        },
      ])
      .select("id")
      .single();

    if (insertImportError) {
      throw new Error(insertImportError.message);
    }

    importId = (importRow as { id: number }).id;
  }

  const { data: lotRow, error: insertLotError } = await supabaseServer
    .from("lots_stock_matiere_premiere")
    .insert([
      {
        article_id: articleId,
        date_jour: dateReception,
        date_reception: dateReception,
        numero_lot: numeroLot,
        code_normalise: numeroLot.toUpperCase(),
        date_fabrication: dateFabrication,
        date_expiration: dateExpiration,
        qte_entree: quantiteImportee,
        qte_sortie: 0,
        prix_unitaire: prixUnitaire,
        devise,
        taux_change: devise !== "FCFA" ? tauxChange : null,
        unite,
        depot_id: depotId,
        fournisseur,
        n_doss_erp: nDossErpImport,
        n_doss_4d: nDoss4dImport,
        ...champContenance,
        utilisateur: currentUser,
        // Tag distinct de l'entree manuelle ("web:entree-mp") pour pouvoir
        // afficher la provenance (Manuel / Import) sur Mouvements MP - reste
        // compte comme une entree TE (voir ENTREE_SOURCES dans shared.ts).
        source_import: "web:reception-mp",
      },
    ])
    .select("id")
    .single();

  if (insertLotError) {
    throw new Error(insertLotError.message);
  }

  const lotId = (lotRow as { id: number }).id;

  const { error: groupError } = await supabaseServer
    .from("lots_stock_matiere_premiere")
    .update({ mouvement_groupe_id: lotId })
    .eq("id", lotId);

  if (groupError) {
    throw new Error(groupError.message);
  }

  // Relie l'evenement d'import a la ligne de stock qu'il a creee, pour
  // pouvoir retirer proprement le stock si cet import (ou tout le dossier,
  // ou la ligne de commande) est supprime plus tard.
  const { error: linkError } = await supabaseServer
    .from("bons_commande_mp_imports")
    .update({ lot_stock_id: lotId })
    .eq("id", importId);

  if (linkError) {
    throw new Error(linkError.message);
  }

  const { error: updateError } = await supabaseServer
    .from("bons_commande_matiere_premiere")
    .update({ statut: "Receptionne" })
    .eq("id", bcLigneId);

  if (updateError) {
    throw new Error(updateError.message);
  }

  // Une Reception fait toujours passer le dossier a "Receptionne Rodis"
  // automatiquement (statut final, verrouille ensuite - voir
  // updateDossierMpStatutAction) - ne touche jamais
  // date_prevue_reception pour ne pas la reecraser (meme bug que le
  // formulaire Statut, corrige le 2026-08-14).
  if (nDoss4dImport || nDossErpImport) {
    let dossierQuery = supabaseServer.from("dossiers_import_mp_statut").select("id");
    dossierQuery = nDoss4dImport
      ? dossierQuery.eq("n_doss_4d", nDoss4dImport)
      : dossierQuery.is("n_doss_4d", null);
    dossierQuery = nDossErpImport
      ? dossierQuery.eq("n_doss_erp", nDossErpImport)
      : dossierQuery.is("n_doss_erp", null);
    const { data: existingDossierStatut } = await dossierQuery.maybeSingle();

    const receptionneRodis = STATUT_DOSSIER_MP_OPTIONS[STATUT_DOSSIER_MP_OPTIONS.length - 1];
    if (existingDossierStatut) {
      await supabaseServer
        .from("dossiers_import_mp_statut")
        .update({ statut: receptionneRodis, updated_at: new Date().toISOString() })
        .eq("id", (existingDossierStatut as { id: number }).id);
    } else {
      await supabaseServer
        .from("dossiers_import_mp_statut")
        .insert([{ n_doss_4d: nDoss4dImport, n_doss_erp: nDossErpImport, statut: receptionneRodis }]);
    }
  }

  // Ecritures comptables automatiques (Achat/Fournisseur + Stock MP/Variation
  // de stock) - volontairement dans un try/catch qui n'interrompt pas la
  // reception : la comptabilite est secondaire par rapport au vrai mouvement
  // de stock, qui doit reussir meme si l'ecriture echoue.
  try {
    await recalculerEcritureAchatMp(lotId, currentUser);
  } catch (comptaError) {
    console.error("Ecriture comptable reception MP echouee:", comptaError);
  }

  revalidateCommandeMpPages();
}
