"use server";

// Enregistrer une entree de matiere premiere.

import { requireMouvementsMpEntreeWriteAccess, revalidateMouvementsMpPages } from "./droits";
import { supabaseServer } from "@/lib/supabase-server";
import { CATEGORIE_PLASTIQUE, type RecettePlastiqueLigne, computeCoutPlastiqueParPiece } from "@/app/production-plastique/shared";
import { logAudit } from "@/lib/audit-log";

type PendingEntreeMpRow = {
  article_id: number;
  date_reception: string;
  quantite: number;
  unite?: string;
  numero_lot: string;
  date_fabrication?: string;
  date_expiration?: string;
  fournisseur?: string;
  n_doss_erp?: string;
  n_doss_4d?: string;
  emplacement?: string;
  note?: string;
};

export async function createEntreeMpBatchAction(formData: FormData) {
  const currentUser = await requireMouvementsMpEntreeWriteAccess();

  const rawPayload = String(formData.get("payload") || "").trim();

  if (!rawPayload) {
    throw new Error("Aucune entree a approuver.");
  }

  let rows: PendingEntreeMpRow[] = [];

  try {
    rows = JSON.parse(rawPayload) as PendingEntreeMpRow[];
  } catch {
    throw new Error("Le contenu des entrees est invalide.");
  }

  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("Aucune entree a approuver.");
  }

  // Sans depot, l'entree est invisible dans les colonnes "Disponible Depot"
  // (Verifier Stock, TO/TI) et le filtre Depot de Stock MP - meme si la
  // quantite existe bien en base.
  const articleIds = [...new Set(rows.map((row) => Number(row.article_id)).filter(Boolean))];
  const { data: articleDepotRows } = await supabaseServer
    .from("articles_matiere_premiere")
    .select("id, depot_id, categorie, poids_net")
    .in("id", articleIds);
  const articleInfos = (articleDepotRows as
    | { id: number; depot_id: number | null; categorie: string | null; poids_net: number | null }[]
    | null) ?? [];
  const depotIdByArticleId = new Map(articleInfos.map((row) => [row.id, row.depot_id]));

  // Flacons/capsules/pots sont fabriques en interne, jamais achetes - leur
  // entree en stock n'a donc pas de prix a saisir manuellement : on le
  // calcule depuis la recette plastique (% matiere/colorant x cout FEFO
  // reel) au lieu de laisser le lot sans prix (ce qui faussait le cout de
  // revient des articles finis qui en consomment).
  const prixAutoByArticleId = new Map<number, number>();
  const articlesPlastiqueIds = articleInfos.filter((row) => row.categorie === CATEGORIE_PLASTIQUE).map((row) => row.id);

  if (articlesPlastiqueIds.length > 0) {
    const { data: recettesData } = await supabaseServer
      .from("recettes_plastique")
      .select("id, article_produit_id, article_matiere_id, pourcentage")
      .in("article_produit_id", articlesPlastiqueIds);
    const recettes = (recettesData ?? []) as RecettePlastiqueLigne[];
    const lignesParArticle = new Map<number, RecettePlastiqueLigne[]>();
    for (const ligne of recettes) {
      const list = lignesParArticle.get(ligne.article_produit_id) ?? [];
      list.push(ligne);
      lignesParArticle.set(ligne.article_produit_id, list);
    }

    for (const info of articleInfos) {
      if (!articlesPlastiqueIds.includes(info.id)) continue;
      const lignes = lignesParArticle.get(info.id) ?? [];
      const { coutParPiece, lignesSansPrix } = await computeCoutPlastiqueParPiece(info.poids_net, lignes);
      // lignesSansPrix.length > 0 = au moins une matiere de la recette sans
      // prix connu - le total tombe alors a 0 par simple somme (rien a
      // ajouter), jamais un vrai "0 FCFA" - ecrire ce chiffre comme prix
      // reel serait faux et fausserait ensuite le cout de revient de
      // l'article fini qui en consomme.
      if (coutParPiece !== null && lignesSansPrix.length === 0) {
        prixAutoByArticleId.set(info.id, coutParPiece);
      }
    }
  }

  const payload = rows.map((row) => {
    const articleId = Number(row.article_id);
    const quantite = Number(row.quantite);
    const numeroLot = String(row.numero_lot || "").trim();
    const dateReception = String(row.date_reception || "").trim();

    if (!articleId || !numeroLot || !dateReception || !quantite || quantite <= 0) {
      throw new Error("Une entree est incomplete ou invalide.");
    }

    return {
      article_id: articleId,
      date_jour: dateReception,
      date_reception: dateReception,
      numero_lot: numeroLot,
      code_normalise: numeroLot.toUpperCase(),
      date_fabrication: String(row.date_fabrication || "").trim() || null,
      date_expiration: String(row.date_expiration || "").trim() || null,
      qte_entree: quantite,
      qte_sortie: 0,
      unite: String(row.unite || "").trim() || null,
      depot_id: depotIdByArticleId.get(articleId) ?? null,
      prix_unitaire: prixAutoByArticleId.get(articleId) ?? null,
      devise: "FCFA",
      fournisseur: String(row.fournisseur || "").trim() || null,
      n_doss_erp: String(row.n_doss_erp || "").trim() || null,
      n_doss_4d: String(row.n_doss_4d || "").trim() || null,
      emplacement: String(row.emplacement || "").trim() || null,
      note: String(row.note || "").trim() || null,
      utilisateur: currentUser,
      source_import: "web:entree-mp",
    };
  });

  const { data, error } = await supabaseServer
    .from("lots_stock_matiere_premiere")
    .insert(payload)
    .select("id, n_doss_erp, n_doss_4d");

  if (error) {
    throw new Error(error.message);
  }

  // Un seul TE par dossier (Doss ERP + Doss 4D) au sein de ce meme lot
  // d'approbation - pas globalement dans le temps : si des lignes validees
  // ensemble ont des dossiers differents, elles forment plusieurs TE
  // distincts plutot qu'un seul TE melangeant plusieurs dossiers.
  const insertedRows = (data ?? []) as { id: number; n_doss_erp: string | null; n_doss_4d: string | null }[];
  const idsByDossier = new Map<string, number[]>();
  for (const row of insertedRows) {
    const key = `${row.n_doss_erp ?? ""}|||${row.n_doss_4d ?? ""}`;
    const list = idsByDossier.get(key) ?? [];
    list.push(row.id);
    idsByDossier.set(key, list);
  }

  const groupeIds: number[] = [];
  for (const ids of idsByDossier.values()) {
    const groupeId = Math.min(...ids);
    groupeIds.push(groupeId);
    const { error: groupError } = await supabaseServer
      .from("lots_stock_matiere_premiere")
      .update({ mouvement_groupe_id: groupeId })
      .in("id", ids);

    if (groupError) {
      throw new Error(groupError.message);
    }
  }

  const totalQuantite = payload.reduce((sum, row) => sum + row.qte_entree, 0);
  await logAudit({
    utilisateur: currentUser,
    module: "StockMP",
    action: "creation",
    cible: payload.map((row) => row.numero_lot).join(", "),
    resume: `Entree stock MP - ${payload.length} lot(s), ${totalQuantite.toLocaleString("fr-FR")} au total`,
    apres: { lots: payload },
  });

  revalidateMouvementsMpPages();

  return { ok: true, groupe_ids: groupeIds };
}
