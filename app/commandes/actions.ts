"use server";

// Saisie d'une commande : creation et modification. Le dispatch, le statut et les paiements ont leur propre
// fichier d'actions a cote (actions-dispatch, actions-statut, actions-paiements).

import { requireCommandesWriteAccess, revalidateCommandeDependentPages, requireCommandesEditAccess, commandeErreurRedirect } from "./commun";
import { parseLines, normalizeArticle } from "./lignes-saisie";
import { fetchAllArticlesForCreateManualCommande, getArticleAvailabilityMap, getReservedByArticle, fetchAllArticlesForUpdateManualCommande } from "./lectures-saisie";
import { supabaseServer } from "@/lib/supabase-server";
import { applyTransitionDateComment, applyStatusDateComment, stampStatusDatesIfNeeded } from "./marqueurs-statut";
import { logAudit } from "@/lib/audit-log";
import { getCurrentStockUser } from "@/lib/stock-auth";
import { redirect } from "next/navigation";
import { statutBucket } from "@/lib/commandes";

export async function createManualCommandeAction(formData: FormData) {
  await requireCommandesWriteAccess();
  const numeroProforma = String(formData.get("numero_proforma") || "").trim();
  const client = String(formData.get("client") || "").trim();
  const statut = String(formData.get("statut") || "").trim().toUpperCase();
  const modeChargement = String(formData.get("mode_chargement") || "").trim();
  const rawLines = String(formData.get("lignes") || "").trim();
  const nombreCamionRaw = Number(String(formData.get("nombre_camion") || "1").replace(",", "."));
  const nombreCamion = Number.isFinite(nombreCamionRaw) && nombreCamionRaw > 0 ? nombreCamionRaw : 1;
  // type_tc actually stores the truck/container COUNT (mode_chargement holds
  // the truck type - CAMION/CONTINAIR/TC20/TC40).
  const typeTc = String(nombreCamion);

  if (!numeroProforma || !client || !rawLines) {
    throw new Error("Numero proforma, client et lignes sont obligatoires.");
  }

  // One truck/container = one separate commande row, all sharing the same
  // numero_proforma. Each row keeps the per-truck quantity as typed (not
  // multiplied) so delivering one truck only affects that row - the others
  // stay "en cours" under the same proforma.
  const lignes = parseLines(rawLines);

  const { data: articlesData, error: articlesError } = await fetchAllArticlesForCreateManualCommande();

  if (articlesError) {
    throw new Error(articlesError.message);
  }

  const articleMap = new Map(
    (articlesData ?? []).map((article) => [article.article_normalise, article])
  );

  const missingArticles = lignes
    .filter((line) => !articleMap.has(normalizeArticle(line.article)))
    .map((line) => line.article);

  if (missingArticles.length > 0) {
    throw new Error(`Articles introuvables: ${missingArticles.join(", ")}`);
  }

  const { data: existingCommande } = await supabaseServer
    .from("commandes")
    .select("id")
    .eq("numero_proforma", numeroProforma)
    .maybeSingle();

  if (existingCommande) {
    throw new Error(`La proforma ${numeroProforma} existe deja.`);
  }

  const stockByArticleId = await getArticleAvailabilityMap(
    lignes.map((line) => articleMap.get(normalizeArticle(line.article))?.id).filter(Boolean) as number[]
  );
  const reservedMap = await getReservedByArticle();
  // Every truck created in this same batch competes for the same stock, so
  // track what each earlier truck in the loop already claimed and subtract
  // it too, on top of what's reserved by other commandes.
  const claimedByThisBatch = new Map<number, number>();

  for (let truckIndex = 0; truckIndex < nombreCamion; truckIndex += 1) {
    // numero_proforma has a unique constraint in the DB, so trucks after the
    // first need a suffix to stay distinct rows. The suffix is stripped
    // everywhere the proforma is displayed, so the user only ever sees the
    // plain number.
    const truckProforma = truckIndex === 0 ? numeroProforma : `${numeroProforma}-${truckIndex + 1}`;

    const { data: insertedCommandes, error: commandeError } = await supabaseServer
      .from("commandes")
      .insert([
        {
          numero_proforma: truckProforma,
          client,
          mode_chargement: modeChargement || null,
          type_tc: typeTc || null,
          statut: statut || "EN_COURS",
          commentaire: applyTransitionDateComment(
            applyStatusDateComment("Commande creee depuis la web", statut || "EN_COURS"),
            statut || "EN_COURS"
          ),
        },
      ])
      .select("id");

    if (commandeError || !insertedCommandes || insertedCommandes.length === 0) {
      throw new Error(commandeError?.message || "Impossible de creer la commande.");
    }

    const commandeId = insertedCommandes[0].id;

    const payload = lignes.map((line) => {
      const article = articleMap.get(normalizeArticle(line.article))!;
      const stock = stockByArticleId.get(article.id);
      const reserved =
        Number(reservedMap.get(article.id) ?? 0) + Number(claimedByThisBatch.get(article.id) ?? 0);
      const stockTotal = Math.max(0, Number(stock?.stock_total ?? 0) - reserved);
      const stock2 = Math.max(0, Number(stock?.stock_2_mois ?? 0) - reserved);
      const stock4 = Math.max(0, Number(stock?.stock_4_mois ?? 0) - reserved);
      const stock6 = Math.max(0, Number(stock?.stock_6_mois ?? 0) - reserved);

      claimedByThisBatch.set(article.id, Number(claimedByThisBatch.get(article.id) ?? 0) + line.quantite);

      return {
        commande_id: commandeId,
        article_id: article.id,
        quantite_demandee: line.quantite,
        qt_non_dispo_total: Math.max(0, line.quantite - stockTotal),
        qt_non_dispo_2_mois: Math.max(0, line.quantite - stock2),
        qt_non_dispo_4_mois: Math.max(0, line.quantite - stock4),
        qt_non_dispo_6_mois: Math.max(0, line.quantite - stock6),
      };
    });

    const { error: lignesError } = await supabaseServer
      .from("commande_lignes")
      .insert(payload);

    if (lignesError) {
      throw new Error(lignesError.message);
    }
  }

  await logAudit({
    utilisateur: await getCurrentStockUser(),
    module: "Commandes",
    action: "creation",
    cible: numeroProforma,
    resume: `Commande ${numeroProforma} creee (${client}, ${nombreCamion} camion${nombreCamion > 1 ? "s" : ""})`,
    apres: {
      numero_proforma: numeroProforma,
      client,
      mode_chargement: modeChargement || null,
      statut: statut || "EN_COURS",
      lignes,
    },
  });

  revalidateCommandeDependentPages();
  redirect("/commandes");
}

export async function updateManualCommandeAction(formData: FormData) {
  const commandeId = Number(String(formData.get("commande_id") || "0"));
  try {
  await requireCommandesEditAccess();
  const numeroProforma = String(formData.get("numero_proforma") || "").trim();
  const client = String(formData.get("client") || "").trim();
  const statut = String(formData.get("statut") || "").trim().toUpperCase();
  const modeChargement = String(formData.get("mode_chargement") || "").trim();
  const typeTc = String(formData.get("type_tc") || "").trim();
  const rawLines = String(formData.get("lignes") || "").trim();

  if (!commandeId || !numeroProforma || !client || !rawLines) {
    throw new Error("Commande, numero proforma, client et lignes sont obligatoires.");
  }

  const { data: existingCommande, error: existingCommandeError } = await supabaseServer
    .from("commandes")
    .select("statut, commentaire, numero_proforma, client, mode_chargement, type_tc, commande_lignes(quantite_demandee, articles(nom_article))")
    .eq("id", commandeId)
    .single();

  if (existingCommandeError || !existingCommande) {
    throw new Error(existingCommandeError?.message || "Commande introuvable.");
  }

  // Snapshot "avant" (proforma/client/lignes lisibles) pour le diff affiche
  // sur la page Historique - capture avant tout DELETE/UPDATE plus bas.
  const avantModification = {
    numero_proforma: existingCommande.numero_proforma,
    client: existingCommande.client,
    mode_chargement: existingCommande.mode_chargement,
    type_tc: existingCommande.type_tc,
    statut: existingCommande.statut,
    lignes: (existingCommande.commande_lignes ?? []).map((ligne) => {
      const articleRelation = ligne.articles as
        | { nom_article?: string | null }
        | { nom_article?: string | null }[]
        | null
        | undefined;
      const nomArticle = Array.isArray(articleRelation) ? articleRelation[0]?.nom_article : articleRelation?.nom_article;
      return { article: nomArticle || "?", quantite: ligne.quantite_demandee };
    }),
  };

  // Une fois livree, le stock est deja sorti - la modifier (lignes,
  // statut...) apres coup creerait un decalage avec le stock reel.
  if ((existingCommande.statut || "").toUpperCase() === "LIVREE") {
    throw new Error("Commande deja livree : modification desactivee.");
  }

  const lignes = parseLines(rawLines);

  const { data: articlesData, error: articlesError } = await fetchAllArticlesForUpdateManualCommande();

  if (articlesError) {
    throw new Error(articlesError.message);
  }

  const articleMap = new Map(
    (articlesData ?? []).map((article) => [article.article_normalise, article])
  );
  const stockByArticleId = await getArticleAvailabilityMap(
    lignes.map((line) => articleMap.get(normalizeArticle(line.article))?.id).filter(Boolean) as number[]
  );
  const reservedMap = await getReservedByArticle(commandeId);

  const missingArticles = lignes
    .filter((line) => !articleMap.has(normalizeArticle(line.article)))
    .map((line) => line.article);

  if (missingArticles.length > 0) {
    throw new Error(`Articles introuvables: ${missingArticles.join(", ")}`);
  }

  const { data: duplicateCommande } = await supabaseServer
    .from("commandes")
    .select("id")
    .eq("numero_proforma", numeroProforma)
    .neq("id", commandeId)
    .maybeSingle();

  if (duplicateCommande) {
    throw new Error(`La proforma ${numeroProforma} existe deja sur une autre commande.`);
  }

  // Save sans avoir change le menu statut (meme bucket qu'avant) : garde le
  // statut technique existant (FIFO_CALCULE...) au lieu de l'ecraser par
  // "EN_COURS" juste parce que c'est ce que le select affichait.
  const finalStatut =
    statutBucket(statut) === statutBucket(existingCommande.statut)
      ? existingCommande.statut || "EN_COURS"
      : statut || "EN_COURS";

  const { error: updateCommandeError } = await supabaseServer
    .from("commandes")
    .update({
      numero_proforma: numeroProforma,
      client,
      mode_chargement: modeChargement || null,
      type_tc: typeTc || null,
      statut: finalStatut,
      commentaire: stampStatusDatesIfNeeded(existingCommande.commentaire, existingCommande.statut, finalStatut),
    })
    .eq("id", commandeId);

  if (updateCommandeError) {
    throw new Error(updateCommandeError.message);
  }

  const { error: deleteFifoError } = await supabaseServer
    .from("fifo_resultats")
    .delete()
    .eq("commande_id", commandeId);

  if (deleteFifoError) {
    throw new Error(deleteFifoError.message);
  }

  const { error: deleteLinesError } = await supabaseServer
    .from("commande_lignes")
    .delete()
    .eq("commande_id", commandeId);

  if (deleteLinesError) {
    throw new Error(deleteLinesError.message);
  }

  const payload = lignes.map((line) => {
    const article = articleMap.get(normalizeArticle(line.article))!;
    const stock = stockByArticleId.get(article.id);
    const reserved = Number(reservedMap.get(article.id) ?? 0);
    const stockTotal = Math.max(0, Number(stock?.stock_total ?? 0) - reserved);
    const stock2 = Math.max(0, Number(stock?.stock_2_mois ?? 0) - reserved);
    const stock4 = Math.max(0, Number(stock?.stock_4_mois ?? 0) - reserved);
    const stock6 = Math.max(0, Number(stock?.stock_6_mois ?? 0) - reserved);

    return {
      commande_id: commandeId,
      article_id: article.id,
      quantite_demandee: line.quantite,
      qt_non_dispo_total: Math.max(0, line.quantite - stockTotal),
      qt_non_dispo_2_mois: Math.max(0, line.quantite - stock2),
      qt_non_dispo_4_mois: Math.max(0, line.quantite - stock4),
      qt_non_dispo_6_mois: Math.max(0, line.quantite - stock6),
    };
  });

  const { error: insertLinesError } = await supabaseServer
    .from("commande_lignes")
    .insert(payload);

  if (insertLinesError) {
    throw new Error(insertLinesError.message);
  }

  await logAudit({
    utilisateur: await getCurrentStockUser(),
    module: "Commandes",
    action: "modification",
    cible: numeroProforma,
    resume: `Commande ${numeroProforma} (${client}) modifiee`,
    avant: avantModification,
    apres: {
      numero_proforma: numeroProforma,
      client,
      mode_chargement: modeChargement || null,
      type_tc: typeTc || null,
      statut: finalStatut,
      lignes,
    },
  });

  revalidateCommandeDependentPages(commandeId);
  } catch (err) {
    commandeErreurRedirect(commandeId, err);
  }
}
