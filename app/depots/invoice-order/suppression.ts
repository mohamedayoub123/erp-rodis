// La suppression d'un Transfer Invoice ou d'une de ses lignes deja approuvee.

import { supabaseServer } from "@/lib/supabase-server";
import { type ArticleType, stockTableFor } from "../transfer-order/stock-lots";
import { fetchInvoiceOrderLabel } from "@/lib/depot-labels";
import { logAudit } from "@/lib/audit-log";
import { getCurrentStockUser } from "@/lib/stock-auth";

// Le stock livre par CE Transfer Invoice (article/lot, depot destination)
// est-il encore intact, ou une partie a-t-elle deja ete consommee ailleurs
// (production, vente...) depuis ? Compare le solde REEL actuel du (article,
// numero_lot) dans le depot destination a la quantite que cette ligne a
// livree - si le solde est retombe en dessous, quelque chose l'a forcement
// pris depuis (le solde ne peut jamais descendre sans une vraie sortie
// ailleurs). Demande explicite : ne jamais pouvoir annuler un Transfer
// Invoice si son stock a deja servi - il faut d'abord annuler ce qui l'a
// consomme (ex: supprimer le programme concerne, qui restitue le stock),
// PUIS le Transfer Invoice redevient annulable.
async function verifierStockLivreEncoreIntact(
  table: string,
  articleId: number,
  numeroLot: string | null,
  depotId: number,
  quantiteLivree: number
): Promise<boolean> {
  let query = supabaseServer.from(table).select("qte_entree, qte_sortie").eq("article_id", articleId).eq("depot_id", depotId);
  query = numeroLot === null ? query.is("numero_lot", null) : query.eq("numero_lot", numeroLot);
  const { data } = await query;

  const solde = ((data ?? []) as { qte_entree: number; qte_sortie: number }[]).reduce(
    (sum, row) => sum + Number(row.qte_entree ?? 0) - Number(row.qte_sortie ?? 0),
    0
  );

  return solde + 1e-6 >= quantiteLivree;
}

// Le stock livre par CE Transfer Invoice (article/lot, depot destination)
// est-il encore intact - definie plus bas (verifierStockLivreEncoreIntact),
// utilisee ici via une reference avant declaration (autorise pour les
// fonctions "function" hissees par JS, jamais pour des const/let).

// Coeur de la suppression d'UNE SEULE ligne d'un Transfer Invoice DEJA
// APPROUVE (demande explicite : "je veux quand je rentre dans 1 TI pouvoir
// effacer une ligne seulement si je veux" - jusqu'ici, une ligne devenait
// intouchable des que le TI passait "valide", il fallait supprimer TOUT le
// Transfer Invoice pour corriger une seule ligne). Reprend exactement la
// meme logique de reversal que deleteInvoiceOrder (verifie que le stock
// livre n'a pas deja servi ailleurs, efface les 2 mouvements de stock reels
// sortie/entree de CETTE ligne, restitue sa quantite au Transfer Order),
// mais scopee a une seule invoice_order_lignes au lieu de toutes - le
// Transfer Invoice et ses autres lignes restent "valide" et intacts.
export async function deleteInvoiceOrderLigneApprouvee(
  invoiceOrderLigneId: number
): Promise<{ invoiceOrderId: number; transferOrderId: number }> {
  const { data: ligneData, error: ligneError } = await supabaseServer
    .from("invoice_order_lignes")
    .select("id, invoice_order_id, transfer_order_ligne_id, numero_lot, quantite, sortie_lot_id, entree_lot_id")
    .eq("id", invoiceOrderLigneId)
    .maybeSingle();

  if (ligneError || !ligneData) {
    throw new Error("Ligne introuvable.");
  }

  const ligne = ligneData as {
    id: number;
    invoice_order_id: number;
    transfer_order_ligne_id: number;
    numero_lot: string | null;
    quantite: number;
    sortie_lot_id: number | null;
    entree_lot_id: number | null;
  };

  const { data: invoiceOrderData, error: invoiceOrderError } = await supabaseServer
    .from("invoice_orders")
    .select("id, transfer_order_id, statut")
    .eq("id", ligne.invoice_order_id)
    .maybeSingle();

  if (invoiceOrderError || !invoiceOrderData) {
    throw new Error("Transfer Invoice introuvable.");
  }
  const invoiceOrder = invoiceOrderData as { id: number; transfer_order_id: number; statut: string };
  if (invoiceOrder.statut !== "valide") {
    throw new Error("Cette action n'est disponible que pour un Transfer Invoice deja approuve.");
  }

  const { data: autresLignesData, error: autresLignesError } = await supabaseServer
    .from("invoice_order_lignes")
    .select("id")
    .eq("invoice_order_id", invoiceOrder.id);
  if (autresLignesError) {
    throw new Error(autresLignesError.message);
  }
  if (((autresLignesData ?? []) as { id: number }[]).length <= 1) {
    throw new Error(
      "Cette ligne est la seule du Transfer Invoice - supprime le Transfer Invoice entier a la place (icone Supprimer en haut de la page)."
    );
  }

  const { data: transferOrderData, error: transferOrderError } = await supabaseServer
    .from("transfer_orders")
    .select("id, depot_source_id, depot_destination_id")
    .eq("id", invoiceOrder.transfer_order_id)
    .maybeSingle();
  if (transferOrderError || !transferOrderData) {
    throw new Error("Transfer Order source introuvable.");
  }
  const transferOrder = transferOrderData as { id: number; depot_source_id: number; depot_destination_id: number };

  const { data: ligneInfoData, error: ligneInfoError } = await supabaseServer
    .from("transfer_order_lignes")
    .select("id, article_type, article_id")
    .eq("id", ligne.transfer_order_ligne_id)
    .maybeSingle();
  if (ligneInfoError || !ligneInfoData) {
    throw new Error("Ligne du Transfer Order introuvable.");
  }
  const ligneInfo = ligneInfoData as { id: number; article_type: ArticleType; article_id: number };
  const table = stockTableFor(ligneInfo.article_type);

  const stockIntact = await verifierStockLivreEncoreIntact(
    table,
    ligneInfo.article_id,
    ligne.numero_lot,
    transferOrder.depot_destination_id,
    ligne.quantite
  );
  if (!stockIntact) {
    throw new Error(
      `Impossible de supprimer : le stock livre par cette ligne (lot ${ligne.numero_lot ?? "-"}) a deja ete utilise. Annule d'abord ce qui l'a consomme (ex: supprime le programme concerne, le stock reviendra au depot), puis tu pourras supprimer cette ligne.`
    );
  }

  const lotIds = [ligne.sortie_lot_id, ligne.entree_lot_id].filter((id): id is number => id !== null);
  if (lotIds.length > 0) {
    const { error } = await supabaseServer.from(table).delete().in("id", lotIds);
    if (error) throw new Error(error.message);
  }

  let existingQuery = supabaseServer
    .from("transfer_order_ligne_lots")
    .select("id, quantite")
    .eq("transfer_order_ligne_id", ligne.transfer_order_ligne_id);
  existingQuery =
    ligne.numero_lot === null ? existingQuery.is("numero_lot", null) : existingQuery.eq("numero_lot", ligne.numero_lot);
  const { data: existingLigneLot, error: existingLigneLotError } = await existingQuery.maybeSingle();
  if (existingLigneLotError) {
    throw new Error(existingLigneLotError.message);
  }

  if (existingLigneLot) {
    const row = existingLigneLot as { id: number; quantite: number };
    const { error } = await supabaseServer
      .from("transfer_order_ligne_lots")
      .update({ quantite: row.quantite + ligne.quantite })
      .eq("id", row.id);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabaseServer.from("transfer_order_ligne_lots").insert({
      transfer_order_ligne_id: ligne.transfer_order_ligne_id,
      numero_lot: ligne.numero_lot,
      quantite: ligne.quantite,
    });
    if (error) throw new Error(error.message);
  }

  const { error: deleteLigneError } = await supabaseServer
    .from("invoice_order_lignes")
    .delete()
    .eq("id", ligne.id);
  if (deleteLigneError) {
    throw new Error(deleteLigneError.message);
  }

  // Cette ligne redevient disponible sur le Transfer Order - jamais
  // "termine" tant que ce reste n'est pas re-invoice (meme convention que
  // validateInvoiceOrder quand il reste du stock a livrer).
  const { error: statutError } = await supabaseServer
    .from("transfer_orders")
    .update({ statut: "partiellement_fini" })
    .eq("id", transferOrder.id);
  if (statutError) {
    throw new Error(statutError.message);
  }

  const label = await fetchInvoiceOrderLabel(invoiceOrder.id);
  await logAudit({
    utilisateur: await getCurrentStockUser(),
    module: "InvoiceOrder",
    action: "modification",
    cible: label,
    resume: `Transfer Invoice ${label} (approuve) : 1 ligne supprimee apres coup - stock livre annule et restitue au Transfer Order`,
  });

  return { invoiceOrderId: invoiceOrder.id, transferOrderId: transferOrder.id };
}

// Coeur de la suppression d'un Transfer Invoice, reutilise par
// deleteInvoiceOrderAction (icone Supprimer, un seul TI) ET par
// deleteTransferOrder (transfer-order/actions.ts, qui doit annuler TOUS les
// TI d'un Transfer Order avant de le supprimer lui-meme) - meme comportement
// dans les 2 cas, jamais 2 implementations a maintenir en parallele.
export async function deleteInvoiceOrder(invoiceOrderId: number): Promise<void> {
  const label = await fetchInvoiceOrderLabel(invoiceOrderId);

  // select("*") (pas juste id/transfer_order_id/statut) : la ligne complete
  // sert de snapshot pour la restauration depuis l'Historique Admin
  // (numero/date_jour/remarque etc, sinon un TI restaure perdrait son
  // numero fige et sa date - bug reel confirme : un ancien snapshot
  // partiel rendait la restauration TransferInvoice impossible).
  const { data: invoiceOrderData, error: invoiceOrderError } = await supabaseServer
    .from("invoice_orders")
    .select("*")
    .eq("id", invoiceOrderId)
    .maybeSingle();

  if (invoiceOrderError || !invoiceOrderData) {
    throw new Error("Transfer Invoice introuvable.");
  }

  const invoiceOrder = invoiceOrderData as { id: number; transfer_order_id: number; statut: string };

  const { data: lignesSnapshot } = await supabaseServer
    .from("invoice_order_lignes")
    .select("*")
    .eq("invoice_order_id", invoiceOrderId);

  const { data: invoiceLignesData, error: invoiceLignesError } = await supabaseServer
    .from("invoice_order_lignes")
    .select("id, transfer_order_ligne_id, numero_lot, quantite, sortie_lot_id, entree_lot_id")
    .eq("invoice_order_id", invoiceOrderId);

  if (invoiceLignesError) {
    throw new Error(invoiceLignesError.message);
  }

  const invoiceLignes = (invoiceLignesData ?? []) as {
    id: number;
    transfer_order_ligne_id: number;
    numero_lot: string | null;
    quantite: number;
    sortie_lot_id: number | null;
    entree_lot_id: number | null;
  }[];

  // Une ligne "En attente" (draft) peut deja avoir un mouvement de stock
  // REEL si une precedente tentative d'Approuver a echoue en cours de route
  // (ex: collision de sequence id) apres avoir traite cette ligne mais avant
  // de finir les autres - jamais rejoue depuis (voir validateInvoiceOrderAction).
  // Il faut annuler CE mouvement reel meme si le Transfer Invoice entier
  // n'est jamais passe "valide".
  const aUneLigneDejaTraitee = invoiceLignes.some((l) => l.sortie_lot_id && l.entree_lot_id);

  if (invoiceOrder.statut === "valide" || aUneLigneDejaTraitee) {
    const { data: transferOrderData, error: transferOrderError } = await supabaseServer
      .from("transfer_orders")
      .select("id, depot_source_id, depot_destination_id, date_jour")
      .eq("id", invoiceOrder.transfer_order_id)
      .maybeSingle();

    if (transferOrderError || !transferOrderData) {
      throw new Error("Transfer Order source introuvable.");
    }

    const transferOrder = transferOrderData as {
      id: number;
      depot_source_id: number;
      depot_destination_id: number;
      date_jour: string;
    };

    const { data: allLignesData, error: allLignesError } = await supabaseServer
      .from("transfer_order_lignes")
      .select("id, article_type, article_id")
      .eq("transfer_order_id", invoiceOrder.transfer_order_id);

    if (allLignesError) {
      throw new Error(allLignesError.message);
    }

    const ligneInfoById = new Map(
      ((allLignesData ?? []) as { id: number; article_type: ArticleType; article_id: number }[]).map((l) => [
        l.id,
        l,
      ])
    );

    for (const ligne of invoiceLignes) {
      // Deja reellement traitee (sortie_lot_id/entree_lot_id connus) - a
      // annuler dans tous les cas (valide ou draft avec reste partiel).
      // Sinon, jamais reellement expediee - rien a annuler cote stock pour
      // une ligne encore draft (aucun mouvement n'a jamais existe pour
      // elle) ; pour une ligne d'un TI valide ancien (avant ce suivi), on
      // tente quand meme le rattrapage par correspondance exacte.
      const dejaTraitee = ligne.sortie_lot_id !== null && ligne.entree_lot_id !== null;
      const rattrapageLegacyPossible = invoiceOrder.statut === "valide" && !dejaTraitee;

      const ligneInfo = ligneInfoById.get(ligne.transfer_order_ligne_id);
      if (ligneInfo && (dejaTraitee || rattrapageLegacyPossible)) {
        const table = stockTableFor(ligneInfo.article_type);

        const stockIntact = await verifierStockLivreEncoreIntact(
          table,
          ligneInfo.article_id,
          ligne.numero_lot,
          transferOrder.depot_destination_id,
          ligne.quantite
        );
        if (!stockIntact) {
          throw new Error(
            `Impossible de supprimer : le stock livre par ce Transfer Invoice (lot ${ligne.numero_lot ?? "-"}) a deja ete utilise. Annule d'abord ce qui l'a consomme (ex: supprime le programme concerne, le stock reviendra au depot), puis tu pourras supprimer ce Transfer Invoice.`
          );
        }

        let lotIds = [ligne.sortie_lot_id, ligne.entree_lot_id].filter((id): id is number => id !== null);

        if (lotIds.length === 0 && rattrapageLegacyPossible) {
          // Ligne validee avant l'ajout du suivi sortie_lot_id/entree_lot_id
          // (TI plus ancien) - on retrouve les 2 lignes de stock par
          // correspondance exacte (article/lot/depot/quantite/date/note),
          // mais seulement si le match est unique, pour ne jamais supprimer
          // la mauvaise ligne de stock.
          let sortieQuery = supabaseServer
            .from(table)
            .select("id")
            .eq("article_id", ligneInfo.article_id)
            .eq("depot_id", transferOrder.depot_source_id)
            .eq("qte_sortie", ligne.quantite)
            .eq("qte_entree", 0)
            .eq("date_jour", transferOrder.date_jour)
            .eq("note", "Transfer Order");
          sortieQuery =
            ligne.numero_lot === null ? sortieQuery.is("numero_lot", null) : sortieQuery.eq("numero_lot", ligne.numero_lot);
          const { data: sortieMatches } = await sortieQuery;

          let entreeQuery = supabaseServer
            .from(table)
            .select("id")
            .eq("article_id", ligneInfo.article_id)
            .eq("depot_id", transferOrder.depot_destination_id)
            .eq("qte_entree", ligne.quantite)
            .eq("qte_sortie", 0)
            .eq("date_jour", transferOrder.date_jour)
            .eq("note", "Transfer Order");
          entreeQuery =
            ligne.numero_lot === null ? entreeQuery.is("numero_lot", null) : entreeQuery.eq("numero_lot", ligne.numero_lot);
          const { data: entreeMatches } = await entreeQuery;

          lotIds = [
            ...((sortieMatches ?? []) as { id: number }[]).length === 1 ? [(sortieMatches as { id: number }[])[0].id] : [],
            ...((entreeMatches ?? []) as { id: number }[]).length === 1 ? [(entreeMatches as { id: number }[])[0].id] : [],
          ];
        }

        if (lotIds.length > 0) {
          const { error } = await supabaseServer.from(table).delete().in("id", lotIds);
          if (error) throw new Error(error.message);
        }
      }

      // Le Transfer Order n'est reconcilie (sa quantite reduite/effacee)
      // qu'a la toute fin d'un Approuver reussi (voir validateInvoiceOrderAction)
      // - jamais pour un Transfer Invoice reste "En attente", meme si une de
      // ses lignes a deja un mouvement reel (la reconciliation n'a jamais
      // tourne pour elle). Ne rendre la quantite au Transfer Order que si ce
      // Transfer Invoice etait "valide" - sinon le Transfer Order affiche
      // deja la bonne quantite non livree, la modifier la doublerait.
      if (invoiceOrder.statut !== "valide") continue;

      let existingQuery = supabaseServer
        .from("transfer_order_ligne_lots")
        .select("id, quantite")
        .eq("transfer_order_ligne_id", ligne.transfer_order_ligne_id);
      existingQuery =
        ligne.numero_lot === null ? existingQuery.is("numero_lot", null) : existingQuery.eq("numero_lot", ligne.numero_lot);
      const { data: existingLigneLot, error: existingLigneLotError } = await existingQuery.maybeSingle();

      if (existingLigneLotError) {
        throw new Error(existingLigneLotError.message);
      }

      if (existingLigneLot) {
        const row = existingLigneLot as { id: number; quantite: number };
        const { error } = await supabaseServer
          .from("transfer_order_ligne_lots")
          .update({ quantite: row.quantite + ligne.quantite })
          .eq("id", row.id);
        if (error) throw new Error(error.message);
      } else {
        const { error } = await supabaseServer.from("transfer_order_ligne_lots").insert({
          transfer_order_ligne_id: ligne.transfer_order_ligne_id,
          numero_lot: ligne.numero_lot,
          quantite: ligne.quantite,
        });
        if (error) throw new Error(error.message);
      }
    }
  }

  const { error: deleteError } = await supabaseServer.from("invoice_orders").delete().eq("id", invoiceOrderId);
  if (deleteError) {
    throw new Error(deleteError.message);
  }

  const { data: autresValidesData, error: autresValidesError } = await supabaseServer
    .from("invoice_orders")
    .select("id")
    .eq("transfer_order_id", invoiceOrder.transfer_order_id)
    .eq("statut", "valide")
    .limit(1);

  if (autresValidesError) {
    throw new Error(autresValidesError.message);
  }

  const dejaLivrePartiellement = ((autresValidesData ?? []) as { id: number }[]).length > 0;

  const { error: statutError } = await supabaseServer
    .from("transfer_orders")
    .update({ statut: dejaLivrePartiellement ? "partiellement_fini" : "approuve" })
    .eq("id", invoiceOrder.transfer_order_id);

  if (statutError) {
    throw new Error(statutError.message);
  }

  await logAudit({
    utilisateur: await getCurrentStockUser(),
    module: "InvoiceOrder",
    action: "suppression",
    cible: label,
    resume: `Transfer Invoice ${label} supprime${invoiceOrder.statut === "valide" ? " (stock livre annule/restitue)" : ""}`,
    avant: { invoiceOrder: invoiceOrderData, lignes: lignesSnapshot ?? [] },
  });
}
