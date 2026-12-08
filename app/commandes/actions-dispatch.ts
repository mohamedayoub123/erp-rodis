"use server";

// Dispatch (FIFO) d'une commande : calcul, ajout et correction des lots, annulation.

import { requireCommandesEditAccess, revalidateCommandeDependentPages, commandeErreurRedirect } from "./commun";
import { supabaseServer } from "@/lib/supabase-server";
import { sortLignesByFamily, statutBucket } from "@/lib/commandes";
import type { CodeOption } from "./[id]/fifo-code-picker";
import { fetchStockGroupsByArticle, fetchReservedByKey, buildAvailableCodesByArticle } from "./[id]/stock-codes";

export async function calculateFifoForCommandeAction(formData: FormData) {
  const commandeId = Number(String(formData.get("commande_id") || "0"));
  try {
  await requireCommandesEditAccess();

  if (!commandeId) {
    throw new Error("Commande invalide.");
  }

  // Toute la logique metier (verrouillage stock, regles FIFO, ecriture
  // fifo_resultats/commande_lignes/commandes) vit desormais dans le RPC
  // stock_run_fifo (scripts/sql/stock_locking_functions.sql), execute sous
  // verrou pg_advisory_xact_lock par article - seul l'ordre d'affichage des
  // lignes (sortLignesByFamily, tri pur sans acces disque) reste calcule
  // ici et transmis au RPC.
  const { data: commande, error: commandeError } = await supabaseServer
    .from("commandes")
    .select("id, commande_lignes(id, articles(nom_article, gamme))")
    .eq("id", commandeId)
    .single();

  if (commandeError || !commande) {
    throw new Error(commandeError?.message || "Commande introuvable.");
  }

  // Meme ordre que la page detail de la commande (sortLignesByFamily)
  // - le Despatcher traite les lignes dans cet ordre, donc ordre_ligne des
  // resultats FIFO qui en decoule suit le meme ordre.
  const lignes = sortLignesByFamily(commande.commande_lignes ?? []);

  const { error } = await supabaseServer.rpc("stock_run_fifo", {
    p_commande_id: commandeId,
    p_ordered_ligne_ids: lignes.map((ligne) => ligne.id),
  });

  if (error) {
    throw new Error(error.message);
  }

  revalidateCommandeDependentPages(commandeId);
  } catch (err) {
    commandeErreurRedirect(commandeId, err);
  }
}

// Les erreurs "throw new Error(...)" d'une Server Action appelee
// directement depuis du JS client (pas via <form action>, ex: dans
// startTransition) sont redigees en un message generique par Next.js en
// production, MEME pour un message propre ecrit a la main - confirme en
// comparant le texte affiche cote client aux vrais logs Vercel (le digest
// montrait le vrai message, le client un texte generique). Une valeur de
// retour normale ({ error: "..." }) n'est elle jamais redigee (ce n'est
// pas une exception), donc updateAllFifoResultsAction et
// addFifoLigneForNewArticleAction renvoient desormais leurs erreurs au
// lieu de les lancer, pour que le vrai message arrive enfin jusqu'a
// l'utilisateur sans avoir besoin de checker les logs Vercel a chaque fois.
export type FifoActionResult = { error: string } | undefined;

// Ajoute manuellement un lot propose (hors fenetre <= 2 mois pour un
// article clarifiant/container) comme ligne FIFO supplementaire, quand
// l'utilisateur clique "Confirmer" sur une des dates les plus proches
// proposees dans "Articles manquants".
export async function addManualFifoLotAction(formData: FormData) {
  const commandeId = Number(String(formData.get("commande_id") || "0"));
  try {
  await requireCommandesEditAccess();
  const commandeLigneId = Number(String(formData.get("commande_ligne_id") || "0"));
  const lotStockId = Number(String(formData.get("lot_stock_id") || "0"));

  if (!commandeId || !commandeLigneId || !lotStockId) {
    throw new Error("Donnees invalides pour ajouter ce lot.");
  }

  const [{ data: ligne, error: ligneError }, { data: lot, error: lotError }] = await Promise.all([
    supabaseServer
      .from("commande_lignes")
      .select("id, article_id, qt_non_dispo_total")
      .eq("id", commandeLigneId)
      .single(),
    supabaseServer
      .from("lots_stock")
      .select("id, article_id, numero_lot, code_normalise, date_fabrication, chambre")
      .eq("id", lotStockId)
      .single(),
  ]);

  if (ligneError || !ligne) {
    throw new Error(ligneError?.message || "Ligne de commande introuvable.");
  }

  if (lotError || !lot) {
    throw new Error(lotError?.message || "Lot introuvable.");
  }

  // On recalcule le solde reel du lot (net de tous ses mouvements, moins ce
  // que d'autres commandes NON LIVREES ont deja charge dessus) plutot que de
  // faire confiance a une quantite affichee cote client, potentiellement
  // perimee. Une commande LIVREE doit etre exclue (meme principe que
  // fetchAllReservedLotsExcludingCommande) : sa sortie de stock est deja
  // reellement comptabilisee dans qte_sortie du lot (via stock_deliver_commande),
  // donc soustraire EN PLUS son fifo_resultats.quantite_chargee revenait a
  // decompter la meme quantite livree 2 fois - un lot partiellement livre
  // sur plusieurs commandes apparaissait alors a tort a 0 disponible.
  const [{ data: lotRows, error: lotRowsError }, { data: reservedRows, error: reservedError }] =
    await Promise.all([
      supabaseServer
        .from("lots_stock")
        .select("qte_entree, qte_sortie")
        .eq("article_id", lot.article_id)
        .eq("code_normalise", lot.code_normalise || lot.numero_lot),
      supabaseServer
        .from("fifo_resultats")
        .select("quantite_chargee, commandes!inner(statut)")
        .eq("lot_stock_id", lotStockId)
        .neq("commandes.statut", "LIVREE"),
    ]);

  if (lotRowsError) {
    throw new Error(lotRowsError.message);
  }

  if (reservedError) {
    throw new Error(reservedError.message);
  }

  const lotBalance = (lotRows ?? []).reduce(
    (sum, row) => sum + Number(row.qte_entree ?? 0) - Number(row.qte_sortie ?? 0),
    0
  );
  const alreadyReserved = (reservedRows ?? []).reduce(
    (sum, row) => sum + Number(row.quantite_chargee ?? 0),
    0
  );
  const lotAvailable = Math.max(0, lotBalance - alreadyReserved);
  const shortage = Math.max(0, Number(ligne.qt_non_dispo_total ?? 0));
  const quantite = Math.min(lotAvailable, shortage);

  if (shortage <= 0) {
    throw new Error(
      "Il n'y a plus de manque sur cette ligne (deja resolu, peut-etre par un recalcul entretemps) - recharge la page."
    );
  }

  if (lotAvailable <= 0) {
    throw new Error(
      `Plus de stock disponible sur le lot ${lot.numero_lot || lot.code_normalise || ""} (deja pris par une autre commande) - recharge la page pour voir les dates encore disponibles.`
    );
  }

  const { data: maxOrdreRow } = await supabaseServer
    .from("fifo_resultats")
    .select("ordre_ligne")
    .eq("commande_id", commandeId)
    .order("ordre_ligne", { ascending: false })
    .limit(1)
    .maybeSingle();

  const nextOrdre = Number(maxOrdreRow?.ordre_ligne ?? 0) + 1;

  const { error: insertError } = await supabaseServer.from("fifo_resultats").insert({
    commande_id: commandeId,
    commande_ligne_id: commandeLigneId,
    article_id: lot.article_id,
    lot_stock_id: lotStockId,
    numero_lot: lot.numero_lot || lot.code_normalise || "",
    date_fabrication: lot.date_fabrication,
    chambre: lot.chambre,
    quantite_chargee: quantite,
    ordre_ligne: nextOrdre,
    regle_appliquee: "OVERRIDE MANUEL HORS 2 MOIS",
  });

  if (insertError) {
    throw new Error(insertError.message);
  }

  const { error: updateLigneError } = await supabaseServer
    .from("commande_lignes")
    .update({ qt_non_dispo_total: Math.max(0, shortage - quantite) })
    .eq("id", commandeLigneId);

  if (updateLigneError) {
    throw new Error(updateLigneError.message);
  }

  revalidateCommandeDependentPages(commandeId);
  } catch (err) {
    commandeErreurRedirect(commandeId, err);
  }
}

// Annule un batch FIFO deja despatche : supprime la reservation
// (fifo_resultats) et remet la commande a l'etat "pas encore calcule".
// Impossible une fois LIVREE - a ce stade le stock a deja ete physiquement
// sorti, annuler la reservation n'a plus de sens.
export async function cancelFifoBatchAction(formData: FormData) {
  const commandeId = Number(String(formData.get("commande_id") || "0"));
  try {
  await requireCommandesEditAccess();

  if (!commandeId) {
    throw new Error("Commande invalide.");
  }

  const { data: commande, error: commandeError } = await supabaseServer
    .from("commandes")
    .select("id, statut, commentaire, commande_lignes(id, quantite_demandee)")
    .eq("id", commandeId)
    .single();

  if (commandeError || !commande) {
    throw new Error(commandeError?.message || "Commande introuvable.");
  }

  if ((commande.statut || "").toUpperCase() === "LIVREE") {
    throw new Error("Cette commande est deja livree, le batch ne peut plus etre annule.");
  }

  const { error: deleteError } = await supabaseServer
    .from("fifo_resultats")
    .delete()
    .eq("commande_id", commandeId);

  if (deleteError) {
    throw new Error(deleteError.message);
  }

  await Promise.all(
    (commande.commande_lignes ?? []).map(async (ligne) => {
      const { error: updateLigneError } = await supabaseServer
        .from("commande_lignes")
        .update({ qt_non_dispo_total: Number(ligne.quantite_demandee ?? 0) })
        .eq("id", ligne.id);

      if (updateLigneError) {
        throw new Error(updateLigneError.message);
      }
    })
  );

  // Ne pas faire regresser un statut deja avance (Stand/BL transforme) vers
  // "En cours" juste parce que le batch FIFO est annule - meme principe que
  // calculateFifoForCommandeAction/updateManualCommandeAction (statutBucket).
  const finalStatus =
    statutBucket(commande.statut) === "EN_COURS" ? "EN_COURS" : commande.statut || "EN_COURS";

  const { error: updateError } = await supabaseServer
    .from("commandes")
    .update({
      statut: finalStatus,
      commentaire: `${commande.commentaire ? `${commande.commentaire} | ` : ""}Batch FIFO annule manuellement`,
    })
    .eq("id", commandeId);

  if (updateError) {
    throw new Error(updateError.message);
  }

  revalidateCommandeDependentPages(commandeId);
  } catch (err) {
    commandeErreurRedirect(commandeId, err);
  }
}

// Supprime une ligne du dispatch FIFO (sans toucher au stock - le lot
// n'a jamais ete sorti tant que la commande n'est pas Livree). Recalcule
// ensuite le manque de la ligne de commande touchee, meme logique que la
// fin de stock_override_fifo_result. Partagee par updateAllFifoResultsAction
// pour les lignes marquees "a supprimer" au moment de l'Enregistrer.
async function deleteOneFifoResult(fifoId: number, commandeId: number) {
  const { data: fifoRow, error: fifoRowError } = await supabaseServer
    .from("fifo_resultats")
    .select("commande_ligne_id")
    .eq("id", fifoId)
    .eq("commande_id", commandeId)
    .single();

  if (fifoRowError || !fifoRow) {
    throw new Error(fifoRowError?.message || "Ligne FIFO introuvable (deja supprimee ?).");
  }

  const { error: deleteError } = await supabaseServer.from("fifo_resultats").delete().eq("id", fifoId);

  if (deleteError) {
    throw new Error(deleteError.message);
  }

  if (fifoRow.commande_ligne_id) {
    const [{ data: ligneData }, { data: remainingFifo }] = await Promise.all([
      supabaseServer
        .from("commande_lignes")
        .select("quantite_demandee")
        .eq("id", fifoRow.commande_ligne_id)
        .single(),
      supabaseServer
        .from("fifo_resultats")
        .select("quantite_chargee")
        .eq("commande_ligne_id", fifoRow.commande_ligne_id),
    ]);

    const charged = ((remainingFifo as { quantite_chargee: number | null }[] | null) ?? []).reduce(
      (sum, row) => sum + Number(row.quantite_chargee ?? 0),
      0
    );
    const shortage = Math.max(0, Number(ligneData?.quantite_demandee ?? 0) - charged);

    const { error: shortageError } = await supabaseServer
      .from("commande_lignes")
      .update({ qt_non_dispo_total: shortage })
      .eq("id", fifoRow.commande_ligne_id);

    if (shortageError) {
      throw new Error(shortageError.message);
    }
  }
}

// Appelee directement depuis FifoResultsTable (pas via <form action>) :
// code/quantite/preparateur ET les suppressions ne sont que du state local
// cote client jusqu'a ce bouton - rien n'est ecrit en base avant "Enregistrer
// tout", donc quitter sans enregistrer annule aussi bien les modifications
// que les suppressions. Etant appelee directement (comme une fonction JS
// normale, pas un submit de formulaire), une erreur ici rejette simplement
// la promesse et est attrapee cote client - plus besoin de rediriger avec
// un message d'erreur en query string.
//
// Sequentiel (pas Promise.all) : chaque appel relit/reecrit
// commandes.commentaire (valeur de secours), un envoi en parallele
// risquerait de faire perdre l'ecriture d'un appel par un autre.
export async function updateAllFifoResultsAction(formData: FormData): Promise<FifoActionResult> {
  try {
    await requireCommandesEditAccess();
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Erreur inconnue." };
  }

  const commandeId = Number(String(formData.get("commande_id") || "0"));
  const fifoIds = formData
    .getAll("fifo_ids")
    .map((value) => Number(value))
    .filter(Boolean);
  const deletedFifoIds = formData
    .getAll("deleted_fifo_ids")
    .map((value) => Number(value))
    .filter(Boolean);

  if (!commandeId || (fifoIds.length === 0 && deletedFifoIds.length === 0)) {
    return { error: "Commande invalide." };
  }

  try {
    for (const fifoId of deletedFifoIds) {
      await deleteOneFifoResult(fifoId, commandeId);
    }

    for (const fifoId of fifoIds) {
      const numeroLot = String(formData.get(`numero_lot_${fifoId}`) || "").trim();
      const preparateur = String(formData.get(`preparateur_${fifoId}`) || "").trim();
      const quantiteChargee = Number(
        String(formData.get(`quantite_chargee_${fifoId}`) || "0").replace(",", ".")
      );

      if (!numeroLot) {
        return { error: "Le code / numero de lot est obligatoire sur chaque ligne." };
      }

      if (Number.isNaN(quantiteChargee) || quantiteChargee <= 0) {
        return { error: "La quantite chargee doit etre superieure a zero sur chaque ligne." };
      }

      const { error: rpcError } = await supabaseServer.rpc("stock_override_fifo_result", {
        p_fifo_id: fifoId,
        p_commande_id: commandeId,
        p_numero_lot: numeroLot,
        p_preparateur: preparateur,
        p_quantite_chargee: quantiteChargee,
      });

      if (rpcError) {
        return { error: rpcError.message };
      }
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Erreur inconnue." };
  }

  revalidateCommandeDependentPages(commandeId);
}

// Liste de TOUS les articles (id + nom) pour les pickers "Ajouter une
// ligne" et "Modifier cette commande" - recuperee A LA DEMANDE (au premier
// affichage cote client de ces sections, toutes deux repliees par defaut,
// voir LazyDetails) au lieu d'etre precalculee et serialisee dans le rendu
// de CHAQUE fiche commande. Avant, ces ~920 articles etaient envoyes 2 fois
// (une par section) a chaque ouverture de page, meme quand ni l'une ni
// l'autre section n'etait jamais ouverte - part significative du temps de
// rendu observe en production.
export async function fetchArticleOptionsAction(): Promise<{ value: string; label: string }[]> {
  const rows: { id: number; nom_article: string }[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("articles")
      .select("id, nom_article")
      .order("nom_article", { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) break;

    const chunk = (data as { id: number; nom_article: string }[] | null) ?? [];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows.map((article) => ({ value: String(article.id), label: article.nom_article }));
}

// "Ajouter une ligne" sur le Resultat FIFO : dispatcher un produit qui
// n'a jamais ete demande dans cette commande (contrairement a
// addManualFifoLotAction, qui ne fait que combler le manque d'une ligne
// DEJA presente). Cree la ligne "demandee" correspondante (pour que ce
// produit se comporte normalement partout ailleurs : manque, impression...)
// puis un resultat FIFO qu'on resout immediatement via le meme RPC que le
// Save normal, pour ne pas dupliquer sa logique de validation du lot/stock.
// Codes disponibles pour UN article (pas toute la commande) - utilise
// UNIQUEMENT par le picker "Ajouter une ligne" (produit hors commande),
// appele a la demande quand l'utilisateur choisit un article dans ce
// formulaire. Avant, la fiche commande precalculait ce meme resultat pour
// TOUS les articles du systeme (~920) des l'ouverture de la page, meme si
// cette section repliee par defaut n'etait jamais ouverte - cout mesure a
// plusieurs secondes, identique quelle que soit la taille de la commande.
export async function fetchAvailableCodesForNewArticleAction(
  articleId: number,
  commandeId: number
): Promise<CodeOption[]> {
  try {
    await requireCommandesEditAccess();
  } catch {
    return [];
  }

  if (!articleId) return [];

  // excludeCommandeId=0 : compte TOUTES les reservations existantes (y
  // compris celles de cette meme commande) puisqu'il s'agit d'ajouter une
  // NOUVELLE ligne, jamais de modifier une reservation deja faite par cette
  // commande - meme convention que l'ancien availableCodesByArticleForNewLines.
  const [stockGroups, reservedByKey] = await Promise.all([
    fetchStockGroupsByArticle([articleId]),
    fetchReservedByKey([articleId], 0),
  ]);

  const byArticle = buildAvailableCodesByArticle(stockGroups, reservedByKey);
  return byArticle[articleId] ?? [];
}

export async function addFifoLigneForNewArticleAction(
  formData: FormData
): Promise<FifoActionResult> {
  try {
    await requireCommandesEditAccess();
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Erreur inconnue." };
  }

  const commandeId = Number(String(formData.get("commande_id") || "0"));
  const articleId = Number(String(formData.get("article_id") || "0"));
  const numeroLot = String(formData.get("numero_lot") || "").trim();
  const preparateur = String(formData.get("preparateur") || "").trim();
  const quantiteChargee = Number(String(formData.get("quantite_chargee") || "0").replace(",", "."));

  if (!commandeId || !articleId) {
    return { error: "Commande ou article invalide." };
  }

  if (!numeroLot) {
    return { error: "Le code / numero de lot est obligatoire." };
  }

  if (Number.isNaN(quantiteChargee) || quantiteChargee <= 0) {
    return { error: "La quantite doit etre superieure a zero." };
  }

  // Verifie le stock reel AVANT de creer quoi que ce soit : le picker
  // affiche parfois un chiffre perime (page ouverte depuis un moment,
  // stock change entretemps par une autre commande/tentative) - sans ce
  // garde-fou, la ligne de commande + la ligne FIFO etaient creees quand
  // meme puis abandonnees en l'etat (orphelines) des que le RPC rejetait
  // le code juste apres, faute de stock reel (voir commande_lignes 9180 /
  // fifo_resultats 3880, nettoyees manuellement le 2026-08-11).
  const { data: stockRows, error: stockError } = await supabaseServer
    .from("lots_stock")
    .select("qte_entree, qte_sortie")
    .eq("article_id", articleId)
    .or(`numero_lot.eq.${numeroLot},code_normalise.eq.${numeroLot}`);

  if (stockError) {
    return { error: stockError.message };
  }

  const rawStock = (stockRows ?? []).reduce(
    (sum, row) => sum + Number(row.qte_entree ?? 0) - Number(row.qte_sortie ?? 0),
    0
  );

  // Une commande LIVREE ne compte pas comme "reservee" : sa sortie de stock
  // est deja reellement comptabilisee dans qte_sortie (rawStock ci-dessus)
  // - la compter en plus ici revenait a decompter la meme quantite 2 fois
  // et affichait a tort "stock insuffisant" sur un lot partiellement
  // livre sur plusieurs commandes (meme principe que
  // fetchAllReservedLotsExcludingCommande / stock_run_fifo).
  const { data: reservedRows, error: reservedError } = await supabaseServer
    .from("fifo_resultats")
    .select("quantite_chargee, commandes!inner(statut)")
    .eq("article_id", articleId)
    .eq("numero_lot", numeroLot)
    .neq("commandes.statut", "LIVREE");

  if (reservedError) {
    return { error: reservedError.message };
  }

  const alreadyReserved = (reservedRows ?? []).reduce(
    (sum, row) => sum + Number(row.quantite_chargee ?? 0),
    0
  );

  const reallyAvailable = rawStock - alreadyReserved;

  if (reallyAvailable < quantiteChargee) {
    return {
      error: `Stock insuffisant pour le code ${numeroLot} : ${Math.max(0, reallyAvailable)} disponible reellement (la page affichait peut-etre un chiffre perime - recharge la page pour voir le stock a jour).`,
    };
  }

  // Cet article peut deja etre demande sur cette commande (ex: FIFO deja
  // dispatche sur 2 codes qui couvrent tout le besoin, et on veut juste
  // ajouter/remplacer un lot supplementaire) - dans ce cas, on rattache le
  // nouveau resultat FIFO a la ligne EXISTANTE au lieu d'en creer une 2eme,
  // sans jamais toucher a sa quantite_demandee (le "commande" doit rester
  // ce qui a vraiment ete demande, quel que soit ce qui est ajoute ensuite
  // en resultat FIFO - sinon 200 demandes + 100 ajoutes affichait a tort
  // 300 de demande au lieu de 200 demandes / 300 charges).
  // Une commande peut avoir PLUSIEURS lignes du meme article (ex : 200 + 50 saisis separement) : sans le tri + limit(1), maybeSingle()
  // echouait avec "JSON object requested, multiple (or no) rows returned" et on ne pouvait plus ajouter de lot. On rattache a la
  // premiere ligne (la plus ancienne), celle qui porte deja les resultats FIFO de l'article.
  const { data: existingLigne, error: existingLigneError } = await supabaseServer
    .from("commande_lignes")
    .select("id")
    .eq("commande_id", commandeId)
    .eq("article_id", articleId)
    .order("id", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (existingLigneError) {
    return { error: existingLigneError.message };
  }

  let ligneId = existingLigne?.id as number | undefined;
  // Le rollback plus bas ne doit jamais supprimer une ligne qui existait
  // deja AVANT cet appel (elle appartient a la commande, pas a cet ajout).
  const createdNewLigne = !ligneId;

  if (!ligneId) {
    const { data: newLigne, error: ligneError } = await supabaseServer
      .from("commande_lignes")
      .insert({ commande_id: commandeId, article_id: articleId, quantite_demandee: quantiteChargee })
      .select("id")
      .single();

    if (ligneError || !newLigne) {
      return { error: ligneError?.message || "Erreur pendant la creation de la ligne." };
    }

    ligneId = newLigne.id;
  }

  const newLigne = { id: ligneId };

  const { data: maxOrdreRow } = await supabaseServer
    .from("fifo_resultats")
    .select("ordre_ligne")
    .eq("commande_id", commandeId)
    .order("ordre_ligne", { ascending: false })
    .limit(1)
    .maybeSingle();

  const nextOrdre = Number(maxOrdreRow?.ordre_ligne ?? 0) + 1;

  const { data: newFifo, error: fifoError } = await supabaseServer
    .from("fifo_resultats")
    .insert({
      commande_id: commandeId,
      commande_ligne_id: newLigne.id,
      article_id: articleId,
      // numero_lot est NOT NULL en base - mis au code choisi tout de suite
      // (le RPC juste apres le remplace de toute facon par la valeur exacte
      // du lot trouve). Sans ca, cet insert echouait toujours (constraint
      // violation), avant meme d'atteindre le RPC.
      numero_lot: numeroLot,
      // Idem pour quantite_chargee : la contrainte ck_fifo_quantite_chargee
      // interdit 0 en base - mis a la quantite reellement demandee tout de
      // suite (deja validee > 0 plus haut), le RPC la recalcule de toute
      // facon juste apres avec la valeur exacte validee. Sans ca, cet
      // insert echouait toujours (meme constraint violation).
      quantite_chargee: quantiteChargee,
      ordre_ligne: nextOrdre,
    })
    .select("id")
    .single();

  if (fifoError || !newFifo) {
    // La ligne de commande n'est retiree que si elle vient d'etre creee par
    // CET appel (jamais une ligne qui existait deja avant, meme si l'ajout
    // de son resultat FIFO supplementaire echoue).
    if (createdNewLigne) {
      await supabaseServer.from("commande_lignes").delete().eq("id", newLigne.id);
    }
    return { error: fifoError?.message || "Erreur pendant la creation de la ligne FIFO." };
  }

  const { error: rpcError } = await supabaseServer.rpc("stock_override_fifo_result", {
    p_fifo_id: newFifo.id,
    p_commande_id: commandeId,
    p_numero_lot: numeroLot,
    p_preparateur: preparateur,
    p_quantite_chargee: quantiteChargee,
  });

  if (rpcError) {
    // Le RPC a rejete le code (ex: plus de stock reel) - le resultat FIFO
    // cree juste avant est retire pour ne pas laisser de donnee orpheline
    // pointant vers un code sans stock. La ligne de commande n'est retiree
    // que si elle vient d'etre creee par CET appel (jamais une ligne
    // preexistante).
    await supabaseServer.from("fifo_resultats").delete().eq("id", newFifo.id);
    if (createdNewLigne) {
      await supabaseServer.from("commande_lignes").delete().eq("id", newLigne.id);
    }
    return { error: rpcError.message };
  }

  revalidateCommandeDependentPages(commandeId);
}
