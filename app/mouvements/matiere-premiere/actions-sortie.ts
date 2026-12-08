"use server";

// Enregistrer une sortie de matiere premiere.

import {
  requireMouvementsMpSortieAdminWriteAccess,
  requireMouvementsMpSortieWriteAccess,
  revalidateMouvementsMpPages,
} from "./droits";
import { trouverMessageStockNegatif } from "@/lib/controle-stock-negatif";
import { supabaseServer } from "@/lib/supabase-server";
import { fetchCoutsReelsMpDepotB } from "@/lib/prix-revient";
import { creerEcriture, COMPTE_PERTES_STOCK, COMPTE_STOCK_MP } from "@/lib/comptabilite";
import { logAudit } from "@/lib/audit-log";

type PendingSortieMpRow = {
  article_id: number;
  numero_lot: string;
  date_sortie: string;
  quantite: number;
  client?: string;
  n_doss_erp?: string;
  n_doss_4d?: string;
  note?: string;
  admin?: boolean;
};

export async function createSortieMpBatchAction(formData: FormData) {
  const rawPayload = String(formData.get("payload") || "").trim();

  if (!rawPayload) {
    throw new Error("Aucune sortie a approuver.");
  }

  let rows: PendingSortieMpRow[] = [];

  try {
    rows = JSON.parse(rawPayload) as PendingSortieMpRow[];
  } catch {
    throw new Error("Le contenu des sorties est invalide.");
  }

  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("Aucune sortie a approuver.");
  }

  // L'autorisation "Sortie Admin" est distincte et separee de la sortie
  // normale - un lot avec au moins une ligne admin exige le droit admin,
  // meme si l'utilisateur a par ailleurs le droit de sortie normale.
  const hasAdminRows = rows.some((row) => Boolean(row.admin));
  const currentUser = hasAdminRows
    ? await requireMouvementsMpSortieAdminWriteAccess()
    : await requireMouvementsMpSortieWriteAccess();

  const lignes = rows.map((row) => {
    const articleId = Number(row.article_id);
    const numeroLot = String(row.numero_lot || "").trim();
    const quantite = Number(row.quantite);
    const dateSortie = String(row.date_sortie || "").trim();

    if (!articleId || !numeroLot || !quantite || quantite <= 0 || !dateSortie) {
      throw new Error("Une sortie est incomplete ou invalide.");
    }

    return {
      article_id: articleId,
      numero_lot: numeroLot,
      code_normalise: numeroLot.toUpperCase(),
      date_sortie: dateSortie,
      quantite,
      client: String(row.client || "").trim(),
      n_doss_erp: String(row.n_doss_erp || "").trim(),
      n_doss_4d: String(row.n_doss_4d || "").trim(),
      note: String(row.note || "").trim(),
      utilisateur: currentUser || "",
      admin: Boolean(row.admin),
    };
  });

  // Aucune sortie ne doit rendre le stock negatif, Sortie Admin comprise
  // (demande explicite : "n'importe quelle sortie"). La RPC ne verifie que
  // les sorties normales ; ce controle couvre aussi le mode admin et cumule
  // les lignes d'un meme lot. Le message est RETOURNE (pas lance) : un throw
  // depuis une Server Action voit son texte efface en production par Next.js.
  const messageStockNegatif = await trouverMessageStockNegatif(
    lignes.map((l) => ({
      articleType: "MP" as const,
      articleId: l.article_id,
      numeroLot: l.numero_lot,
      quantite: l.quantite,
    }))
  );
  if (messageStockNegatif) {
    return { ok: false as const, message: messageStockNegatif };
  }

  const { data: rpcResult, error } = await supabaseServer.rpc("stock_mp_record_sortie_batch", {
    p_lignes: lignes,
  });

  if (error) {
    throw new Error(error.message);
  }

  // Ecriture comptable automatique (Perte sur stock) - une Sortie MP saisie
  // ici n'est jamais liee a une vraie consommation de production (celle-la
  // passe par la reservation Salle de pesage/conditionnement, deja
  // comptabilisee ailleurs) : par definition, cette matiere premiere quitte
  // le stock sans jamais devenir un produit, donc sans contrepartie -
  // demande explicite : toujours une perte, pas de case a cocher. Jamais
  // generee si le prix n'est pas connu (jamais un montant devine). Try/catch
  // qui n'interrompt pas la sortie si la comptabilite echoue.
  try {
    const parArticle = new Map<number, { quantite: number; lots: Set<string> }>();
    for (const l of lignes) {
      const g = parArticle.get(l.article_id) ?? { quantite: 0, lots: new Set<string>() };
      g.quantite += l.quantite;
      g.lots.add(l.numero_lot);
      parArticle.set(l.article_id, g);
    }

    const articleIds = [...parArticle.keys()];
    const [couts, { data: articlesData }] = await Promise.all([
      fetchCoutsReelsMpDepotB(
        [...parArticle.entries()].map(([articleId, info]) => ({ articleMpId: articleId, quantite: info.quantite }))
      ),
      supabaseServer.from("articles_matiere_premiere").select("id, nom_article").in("id", articleIds),
    ]);
    const nomById = new Map(((articlesData ?? []) as { id: number; nom_article: string }[]).map((a) => [a.id, a.nom_article]));
    const dateEcriture = new Date().toISOString().slice(0, 10);
    const batchRef = (rpcResult as { groupes?: number[] } | null)?.groupes?.[0] ?? Date.now();

    // Une ecriture par article DISTINCT, en parallele plutot qu'en
    // sequence - une sortie touchant beaucoup d'articles differents en une
    // fois (chacun avec son propre lookup de compte + insert ecriture +
    // insert lignes) additionnait sinon leurs latences reseau une par une,
    // principale source de lenteur remontee sur "Sortie MP" avec plusieurs
    // lignes. Chaque ecriture est independante (source_id different),
    // aucun risque a les lancer ensemble.
    await Promise.all(
      [...parArticle.entries()].map(([articleId, info]) => {
        const montant = couts.get(articleId)?.coutFcfa;
        if (montant === undefined || montant <= 0) return null;

        const lotsTexte = [...info.lots].join(", ");
        return creerEcriture({
          dateEcriture,
          pieceReference: lotsTexte,
          libelle: `Perte MP - ${nomById.get(articleId) ?? `#${articleId}`} - ${lotsTexte}`,
          sourceType: "perte_mp_sortie",
          sourceId: `${batchRef}-${articleId}`,
          createdBy: lignes[0]?.utilisateur || null,
          lignes: [
            { compteCode: COMPTE_PERTES_STOCK, debit: montant, credit: 0 },
            { compteCode: COMPTE_STOCK_MP, debit: 0, credit: montant },
          ],
        });
      })
    );
  } catch (comptaError) {
    console.error("Ecriture comptable perte MP (Sortie MP) echouee:", comptaError);
  }

  const totalQuantite = lignes.reduce((sum, l) => sum + l.quantite, 0);
  await logAudit({
    utilisateur: currentUser,
    module: "StockMP",
    action: "creation",
    cible: lignes.map((l) => l.numero_lot).join(", "),
    resume: `Sortie stock MP - ${lignes.length} lot(s), ${totalQuantite.toLocaleString("fr-FR")} au total`,
    apres: { lots: lignes },
  });

  revalidateMouvementsMpPages();

  return { ok: true as const };
}
