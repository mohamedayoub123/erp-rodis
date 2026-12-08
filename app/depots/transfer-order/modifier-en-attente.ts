// Modifier les lignes d'un Transfer Order encore en attente.

import { supabaseServer } from "@/lib/supabase-server";
import { parseArticleType } from "./saisie";
import { type ArticleType, fetchLotsInDepot, totalAvailable } from "./stock-lots";
import { fetchTransferOrderLabel } from "@/lib/depot-labels";
import { logAudit } from "@/lib/audit-log";
import { getCurrentStockUser } from "@/lib/stock-auth";

export async function updateTransferOrderLignesEnAttenteCore(formData: FormData, transferOrderId: number) {
  const { data: transferOrderData, error: transferOrderError } = await supabaseServer
    .from("transfer_orders")
    .select("id, depot_source_id, statut")
    .eq("id", transferOrderId)
    .maybeSingle();

  if (transferOrderError || !transferOrderData) {
    throw new Error("Transfer Order introuvable.");
  }
  const transferOrder = transferOrderData as { id: number; depot_source_id: number; statut: string };
  if (transferOrder.statut !== "en_attente") {
    throw new Error("Ce Transfer Order n'est plus en attente - impossible de modifier ses lignes ici.");
  }

  const supprimerIds = new Set(
    formData
      .getAll("supprimer_ligne_id")
      .map((raw) => Number(raw || "0"))
      .filter((id) => id > 0)
  );

  const ligneIdsRaw = formData.getAll("existing_ligne_id");
  const articleTypes = formData.getAll("article_type");
  const articleIds = formData.getAll("article_id");
  const quantites = formData.getAll("quantite_demandee");

  // Les valeurs sont associees aux lignes par POSITION : si une ligne n'a pas envoye sa quantite (champ desactive,
  // vieil ecran reste ouvert...), toutes les quantites suivantes iraient sur la ligne d'avant (bug du TO 3008).
  // On refuse avant d'ecrire quoi que ce soit.
  if (quantites.length !== ligneIdsRaw.length || articleIds.length !== ligneIdsRaw.length) {
    throw new Error(
      "Le formulaire est incomplet (les quantites ne correspondent plus aux lignes) : rien n'a ete modifie. Recharge la page puis recommence."
    );
  }

  const lignes = ligneIdsRaw
    .map((rawLigneId, index) => ({
      ligneId: Number(rawLigneId || "0"),
      articleType: parseArticleType(articleTypes[index]),
      articleId: Number(articleIds[index] || "0"),
      quantiteDemandee: Number(String(quantites[index] || "0").replace(",", ".")),
    }))
    .filter((ligne) => !supprimerIds.has(ligne.ligneId) && ligne.articleId > 0 && ligne.quantiteDemandee > 0);

  if (lignes.length === 0) {
    throw new Error("Ajoute au moins un article avec une quantite.");
  }

  // Le stock n'est controle que pour ce que la personne vient vraiment de changer : une ligne nouvelle, un autre
  // article ou une quantite AUGMENTEE. Une ligne laissee telle quelle (ou diminuee) n'est pas recontrolee : le stock
  // a pu baisser depuis la creation du TO, et cela ne doit pas empecher de corriger ou supprimer une AUTRE ligne
  // (TO 3376 : une base demandee 37,828 pour 37,554 en stock bloquait tout enregistrement, meme la suppression
  // d'un colorant). L'approbation repartit de toute facon le stock reel.
  const { data: anciennesData, error: anciennesError } = await supabaseServer
    .from("transfer_order_lignes")
    .select("id, article_type, article_id, quantite_demandee")
    .eq("transfer_order_id", transferOrderId);
  if (anciennesError) throw new Error(anciennesError.message);
  const anciennes = new Map(
    ((anciennesData ?? []) as { id: number; article_type: ArticleType; article_id: number; quantite_demandee: number }[]).map(
      (ligne) => [ligne.id, ligne]
    )
  );

  const aControler = lignes.filter((ligne) => {
    const ancienne = anciennes.get(ligne.ligneId);
    if (!ancienne) return true;
    if (ancienne.article_type !== ligne.articleType || ancienne.article_id !== ligne.articleId) return true;
    return ligne.quantiteDemandee > Number(ancienne.quantite_demandee ?? 0) + 1e-9;
  });

  const lotsParLigne = await Promise.all(
    aControler.map((ligne) =>
      fetchLotsInDepot(ligne.articleType, ligne.articleId, transferOrder.depot_source_id, transferOrderId)
    )
  );
  const manques = aControler
    .map((ligne, index) => ({ ligne, disponible: totalAvailable(lotsParLigne[index]) }))
    .filter(({ ligne, disponible }) => ligne.quantiteDemandee > disponible + 1e-6);
  if (manques.length > 0) {
    const formater = (valeur: number) => valeur.toLocaleString("fr-FR", { maximumFractionDigits: 6 });
    const details = await Promise.all(
      manques.map(async ({ ligne, disponible }) => {
        const table = ligne.articleType === "MP" ? "articles_matiere_premiere" : "articles";
        const { data: article } = await supabaseServer.from(table).select("nom_article").eq("id", ligne.articleId).maybeSingle();
        const nom = (article as { nom_article: string } | null)?.nom_article ?? `#${ligne.articleId}`;
        return `"${nom}" : demande ${formater(ligne.quantiteDemandee)}, disponible ${formater(disponible)}`;
      })
    );
    throw new Error(`Stock insuffisant dans le depot source - ${details.join(" ; ")}. Rien n'a ete modifie.`);
  }

  if (supprimerIds.size > 0) {
    const { error: deleteError } = await supabaseServer
      .from("transfer_order_lignes")
      .delete()
      .in("id", [...supprimerIds]);
    if (deleteError) throw new Error(deleteError.message);
  }

  const existingLignes = lignes.filter((l) => l.ligneId > 0);
  const newLignes = lignes.filter((l) => l.ligneId <= 0);

  for (const ligne of existingLignes) {
    const { error: updateError } = await supabaseServer
      .from("transfer_order_lignes")
      .update({
        article_type: ligne.articleType,
        article_id: ligne.articleId,
        quantite_demandee: ligne.quantiteDemandee,
      })
      .eq("id", ligne.ligneId);
    if (updateError) throw new Error(updateError.message);
  }

  if (newLignes.length > 0) {
    const { error: insertError } = await supabaseServer.from("transfer_order_lignes").insert(
      newLignes.map((ligne) => ({
        transfer_order_id: transferOrderId,
        article_type: ligne.articleType,
        article_id: ligne.articleId,
        quantite_demandee: ligne.quantiteDemandee,
      }))
    );
    if (insertError) throw new Error(insertError.message);
  }

  const label = await fetchTransferOrderLabel(transferOrderId);
  await logAudit({
    utilisateur: await getCurrentStockUser(),
    module: "TransferOrder",
    action: "modification",
    cible: label,
    resume: `Transfer Order ${label} modifie (lignes, avant approbation)`,
  });
}
