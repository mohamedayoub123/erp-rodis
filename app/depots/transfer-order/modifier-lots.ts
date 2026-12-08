// Modifier les lots et les quantites d'un Transfer Order approuve.

import { deleteFlaggedLignes, applyArticleChanges } from "./modifier-lignes";
import { supabaseServer } from "@/lib/supabase-server";
import { type ArticleType, fetchLotsInDepot, fetchArticlesArrondis } from "./stock-lots";
import { type EntreeLigne, planifierLignes } from "./repartition";
import { terminerSiPlusRienATransferer } from "@/lib/transfer-order-statut";
import { fetchTransferOrderLabel } from "@/lib/depot-labels";
import { logAudit } from "@/lib/audit-log";
import { getCurrentStockUser } from "@/lib/stock-auth";
import { revalidatePath } from "next/cache";

// Enregistrement du mode "Modifier" d'un Transfer Order approuve / partiellement fini : l'utilisateur change la quantite
// DEMANDEE (et/ou l'article, le lot prefere, les suppressions) ; la quantite a transferer par lot n'est JAMAIS saisie, elle
// se recalcule toute seule = quantite demandee - deja livre, repartie d'abord sur le(s) lot(s) choisi(s) puis sur les autres
// lots (le plus proche de l'expiration en premier) - voir repartition.ts, meme calcul que l'apercu a l'ecran. La quantite
// demandee ne peut pas descendre sous ce qui est deja livre. Rien n'est ecrit tant que tout n'est pas valide (stock suffisant).
export async function updateAllLigneLotsCore(formData: FormData, transferOrderId: number, depotSourceId: number) {
  // Les valeurs sont associees aux lignes par POSITION (ligne_id[] / numero_lot[], demande_ligne_id[] / nouvelle_demande[]) :
  // un champ manquant decalerait toutes les valeurs suivantes d'une ligne. Verifie AVANT la moindre suppression.
  if (
    formData.getAll("numero_lot").length !== formData.getAll("ligne_id").length ||
    formData.getAll("nouvelle_demande").length !== formData.getAll("demande_ligne_id").length
  ) {
    throw new Error(
      "Le formulaire est incomplet (les quantites ou les lots ne correspondent plus aux lignes) : rien n'a ete modifie. Recharge la page puis recommence."
    );
  }

  const deletedLigneIds = await deleteFlaggedLignes(formData);
  await applyArticleChanges(formData, deletedLigneIds);

  // Lots choisis par ligne (dans l'ordre de saisie) : seulement une preference
  const lotsChoisisParLigne = new Map<number, string[]>();
  const ligneIdsRaw = formData.getAll("ligne_id");
  const numeroLots = formData.getAll("numero_lot");
  ligneIdsRaw.forEach((raw, index) => {
    const ligneId = Number(raw || "0");
    if (ligneId <= 0 || deletedLigneIds.has(ligneId)) return;
    const liste = lotsChoisisParLigne.get(ligneId) ?? [];
    const numeroLot = String(numeroLots[index] ?? "").trim();
    if (numeroLot) liste.push(numeroLot);
    lotsChoisisParLigne.set(ligneId, liste);
  });

  // Nouvelle quantite demandee par ligne (champ vide = inchangee)
  const nouvelleDemandeParLigne = new Map<number, number>();
  const demandeIds = formData.getAll("demande_ligne_id");
  const demandes = formData.getAll("nouvelle_demande");
  demandeIds.forEach((raw, index) => {
    const ligneId = Number(raw || "0");
    const texte = String(demandes[index] ?? "").trim().replace(",", ".");
    if (ligneId <= 0 || deletedLigneIds.has(ligneId) || texte === "") return;
    nouvelleDemandeParLigne.set(ligneId, Number(texte));
  });

  const ligneIds = [...new Set([...lotsChoisisParLigne.keys(), ...nouvelleDemandeParLigne.keys()])];
  // Rien a faire ici ne veut pas forcement dire rien a faire du tout - une suppression ou un changement d'article seul
  // (deja enregistres au-dessus) doit quand meme revalider la page normalement.
  const changementsDemande: { ligne: number; avant: number; apres: number }[] = [];
  if (ligneIds.length > 0) {
    const { data: lignesData, error: lignesError } = await supabaseServer
      .from("transfer_order_lignes")
      .select("id, article_type, article_id, quantite_demandee")
      .eq("transfer_order_id", transferOrderId)
      .in("id", ligneIds)
      .order("id", { ascending: true });
    if (lignesError) throw new Error(lignesError.message);
    const lignes = (lignesData ?? []) as { id: number; article_type: ArticleType; article_id: number; quantite_demandee: number }[];

    // Deja livre par ligne (Transfer Invoice valides)
    const livreParLigne = new Map<number, number>();
    const { data: tiValides, error: tiError } = await supabaseServer
      .from("invoice_orders")
      .select("id")
      .eq("transfer_order_id", transferOrderId)
      .eq("statut", "valide");
    if (tiError) throw new Error(tiError.message);
    const idsTiValides = ((tiValides ?? []) as { id: number }[]).map((ti) => ti.id);
    if (idsTiValides.length > 0) {
      const { data: livraisons, error: livraisonsError } = await supabaseServer
        .from("invoice_order_lignes")
        .select("transfer_order_ligne_id, quantite")
        .in("invoice_order_id", idsTiValides);
      if (livraisonsError) throw new Error(livraisonsError.message);
      for (const livraison of (livraisons ?? []) as { transfer_order_ligne_id: number; quantite: number }[]) {
        livreParLigne.set(
          livraison.transfer_order_ligne_id,
          (livreParLigne.get(livraison.transfer_order_ligne_id) ?? 0) + Number(livraison.quantite ?? 0)
        );
      }
    }

    // Noms des articles (pour les messages) et lots du depot source (net des autres reservations, hors ce TO)
    const nomsParCle = new Map<string, string>();
    for (const type of ["MP", "PF"] as const) {
      const ids = [...new Set(lignes.filter((l) => l.article_type === type).map((l) => l.article_id))];
      if (ids.length === 0) continue;
      const { data: articles } = await supabaseServer
        .from(type === "MP" ? "articles_matiere_premiere" : "articles")
        .select("id, nom_article")
        .in("id", ids);
      for (const article of (articles ?? []) as { id: number; nom_article: string }[]) {
        nomsParCle.set(`${type}::${article.id}`, article.nom_article);
      }
    }
    const lotsParArticle = new Map<string, { numeroLot: string; solde: number }[]>();
    for (const ligne of lignes) {
      const cle = `${ligne.article_type}::${ligne.article_id}`;
      if (lotsParArticle.has(cle)) continue;
      const lots = await fetchLotsInDepot(ligne.article_type, ligne.article_id, depotSourceId, transferOrderId);
      lotsParArticle.set(cle, lots.map((lot) => ({ numeroLot: lot.numeroLot, solde: lot.solde })));
    }

    const arrondis = await fetchArticlesArrondis(lignes);
    const entrees: EntreeLigne[] = lignes.map((ligne) => {
      const cle = `${ligne.article_type}::${ligne.article_id}`;
      const actuelle = Number(ligne.quantite_demandee ?? 0);
      return {
        id: ligne.id,
        articleType: ligne.article_type,
        articleId: ligne.article_id,
        nom: nomsParCle.get(cle) ?? `#${ligne.article_id}`,
        arrondir: arrondis.has(cle),
        actuelle,
        nouvelle: nouvelleDemandeParLigne.get(ligne.id) ?? actuelle,
        livre: livreParLigne.get(ligne.id) ?? 0,
        lotsChoisis: lotsChoisisParLigne.get(ligne.id) ?? [],
      };
    });

    // 1. Calcul et verifications (aucune ecriture tant que tout n'est pas valide)
    const plan = planifierLignes(entrees, lotsParArticle);

    // 2. Ecriture : lots de chaque ligne remplaces, puis nouvelle quantite demandee
    for (const ligne of plan) {
      const { error: deleteError } = await supabaseServer
        .from("transfer_order_ligne_lots")
        .delete()
        .eq("transfer_order_ligne_id", ligne.ligneId);
      if (deleteError) throw new Error(deleteError.message);

      if (ligne.allocations.length > 0) {
        const { error: insertError } = await supabaseServer.from("transfer_order_ligne_lots").insert(
          ligne.allocations.map((allocation) => ({
            transfer_order_ligne_id: ligne.ligneId,
            numero_lot: allocation.numeroLot === "" ? null : allocation.numeroLot,
            quantite: allocation.quantite,
          }))
        );
        if (insertError) throw new Error(insertError.message);
      }

      if (ligne.demandeChangee) {
        const { error: demandeError } = await supabaseServer
          .from("transfer_order_lignes")
          .update({ quantite_demandee: ligne.nouvelle })
          .eq("id", ligne.ligneId);
        if (demandeError) throw new Error(demandeError.message);
        const avant = entrees.find((e) => e.id === ligne.ligneId)?.actuelle ?? 0;
        changementsDemande.push({ ligne: ligne.ligneId, avant, apres: ligne.nouvelle });
      }
    }
  }

  const termine = await terminerSiPlusRienATransferer(transferOrderId);
  const label = await fetchTransferOrderLabel(transferOrderId);
  await logAudit({
    utilisateur: await getCurrentStockUser(),
    module: "TransferOrder",
    action: "modification",
    cible: label,
    resume: `Transfer Order ${label} modifie (lignes/lots)${deletedLigneIds.size > 0 ? ` - ${deletedLigneIds.size} ligne(s) supprimee(s)` : ""}${changementsDemande.length > 0 ? ` - quantite demandee modifiee sur ${changementsDemande.length} ligne(s)` : ""}${termine ? " - statut passe a Poste (plus rien a transferer)" : ""}`,
    ...(changementsDemande.length > 0
      ? {
          avant: { lignes: changementsDemande.map((c) => ({ ligne: c.ligne, quantite_demandee: c.avant })) },
          apres: { lignes: changementsDemande.map((c) => ({ ligne: c.ligne, quantite_demandee: c.apres })) },
        }
      : {}),
  });

  revalidatePath(`/depots/transfer-order/${transferOrderId}`);
  revalidatePath("/depots/transfer-order");
}
