"use server";

// Vie d'une commande : pret dans le stock, changement de statut, livraison, suppression.

import { supabaseServer } from "@/lib/supabase-server";
import { supprimerEcriturePourSource } from "@/lib/comptabilite";
import { requireCommandesDeleteAccess, revalidateCommandeDependentPages, commandeErreurRedirect, requireCommandesChangeStatusAccess, requireCommandesEditAccess } from "./commun";
import { logAudit } from "@/lib/audit-log";
import { getCurrentStockUser } from "@/lib/stock-auth";
import { redirect } from "next/navigation";
import { upsertPretStockComment, applyTransitionDateComment, applyStatusDateComment } from "./marqueurs-statut";
import { ecrireNumeroBl } from "./ecrire-numero-bl";
import { statutBucket } from "@/lib/commandes";
import { verifierSortiesSansStockNegatif } from "@/lib/controle-stock-negatif";
import { creerEcritureVente } from "@/lib/ecriture-vente";
import { revalidatePath } from "next/cache";

// Coche/decoche "Pret dans le stock" pour TOUTE la proforma d'un coup
// (tous les camions freres) - c'est un etat global de la commande, pas par
// camion, meme regroupement que deleteProformaGroupAction ci-dessus. Le
// commentaire de chaque camion garde ses propres marqueurs existants
// (STATUT_DATE_, DATE_TRANSITION_...), donc chaque ligne est mise a jour
// individuellement plutot qu'avec un seul .update() en masse.
export async function togglePretStockAction(formData: FormData) {
  await requireCommandesChangeStatusAccess();
  const numeroProforma = String(formData.get("numero_proforma") || "").trim();
  const checked = formData.get("pret_stock") === "on";

  if (!numeroProforma) {
    throw new Error("Proforma invalide.");
  }

  const { data: rows, error } = await supabaseServer
    .from("commandes")
    .select("id, commentaire")
    .or(`numero_proforma.eq.${numeroProforma},numero_proforma.like.${numeroProforma}-%`);

  if (error) {
    throw new Error(error.message);
  }

  for (const row of (rows as { id: number; commentaire: string | null }[] | null) ?? []) {
    const { error: updateError } = await supabaseServer
      .from("commandes")
      .update({ commentaire: upsertPretStockComment(row.commentaire, checked) })
      .eq("id", row.id);

    if (updateError) {
      throw new Error(updateError.message);
    }
  }

  revalidateCommandeDependentPages();
}

export async function changeCommandeStatusAction(formData: FormData) {
  await requireCommandesChangeStatusAccess();
  const commandeId = Number(String(formData.get("commande_id") || "0"));
  const statut = String(formData.get("statut") || "")
    .trim()
    .toUpperCase();

  if (!commandeId) {
    throw new Error("Commande invalide.");
  }

  if (!["EN_COURS", "STAND", "BL_TRANSFORME", "LIVREE"].includes(statut)) {
    throw new Error("Statut invalide.");
  }

  const { data: commande, error: commandeError } = await supabaseServer
    .from("commandes")
    .select("id, statut, commentaire, numero_proforma")
    .eq("id", commandeId)
    .single();

  if (commandeError || !commande) {
    throw new Error(commandeError?.message || "Commande introuvable.");
  }

  // Une fois livree, le stock est deja sorti - changer le statut ensuite
  // (y compris re-selectionner "Livree" par erreur, ce qui redeclencherait
  // deliverCommandeAction) creerait un decalage avec le stock reel.
  if ((commande.statut || "").toUpperCase() === "LIVREE") {
    throw new Error("Commande deja livree : le statut ne peut plus etre change.");
  }

  // Save sans avoir change le menu (meme bucket qu'avant) : ne touche a
  // rien, pour ne jamais ecraser un statut technique (FIFO_CALCULE...) par
  // "EN_COURS" juste parce que c'est ce que le select affichait.
  if (statutBucket(statut) === statutBucket(commande.statut)) {
    return;
  }

  const commentaire = applyTransitionDateComment(
    applyStatusDateComment(commande.commentaire, statut),
    statut
  );

  const { error: updateError } = await supabaseServer
    .from("commandes")
    .update({
      statut,
      commentaire,
    })
    .eq("id", commandeId);

  if (updateError) {
    throw new Error(updateError.message);
  }

  await logAudit({
    utilisateur: await getCurrentStockUser(),
    module: "Commandes",
    action: "modification",
    cible: commande.numero_proforma,
    resume: `Commande ${commande.numero_proforma} : statut change de ${commande.statut || "-"} a ${statut}`,
    avant: { statut: commande.statut },
    apres: { statut },
  });

  revalidateCommandeDependentPages(commandeId);
}

export async function deliverCommandeAction(formData: FormData) {
  const commandeId = Number(String(formData.get("commande_id") || "0"));
  let ecritureVenteResult: { ok: boolean; message?: string } = { ok: true };
  try {
  await requireCommandesEditAccess();

  if (!commandeId) {
    throw new Error("Commande invalide.");
  }

  const currentUser = await getCurrentStockUser();
  const numeroBl = String(formData.get("numero_bl") || "").trim();

  const { data: commandeAvantLivraison } = await supabaseServer
    .from("commandes")
    .select("numero_proforma, statut")
    .eq("id", commandeId)
    .maybeSingle();

  // La livraison sort du stock les lots choisis par le FIFO : refuse si l'un
  // d'eux (cumule par lot) descendrait sous zero depuis le calcul du FIFO
  // (ex: sortie ou Transfer Invoice entre-temps). Avant toute ecriture ; le
  // message passe par commandeErreurRedirect (affiche sur la fiche commande).
  if (commandeAvantLivraison?.statut !== "LIVREE") {
    const { data: fifoLivraison, error: fifoLivraisonError } = await supabaseServer
      .from("fifo_resultats")
      .select("lot_stock_id, quantite_chargee")
      .eq("commande_id", commandeId);
    if (fifoLivraisonError) {
      throw new Error(fifoLivraisonError.message);
    }

    const fifoLignes = (fifoLivraison ?? []) as { lot_stock_id: number | null; quantite_chargee: number | null }[];
    const lotIds = [...new Set(fifoLignes.map((f) => f.lot_stock_id).filter((id): id is number => Boolean(id)))];
    if (lotIds.length > 0) {
      const { data: lotsLivraison, error: lotsLivraisonError } = await supabaseServer
        .from("lots_stock")
        .select("id, article_id, numero_lot, code_normalise")
        .in("id", lotIds);
      if (lotsLivraisonError) {
        throw new Error(lotsLivraisonError.message);
      }

      const lotParId = new Map(
        ((lotsLivraison ?? []) as {
          id: number;
          article_id: number | null;
          numero_lot: string | null;
          code_normalise: string | null;
        }[]).map((lot) => [lot.id, lot])
      );

      await verifierSortiesSansStockNegatif(
        fifoLignes.flatMap((f) => {
          const lot = f.lot_stock_id ? lotParId.get(f.lot_stock_id) : undefined;
          if (!lot?.article_id) return [];
          return [
            {
              articleType: "PF" as const,
              articleId: lot.article_id,
              numeroLot: lot.numero_lot || lot.code_normalise,
              quantite: Number(f.quantite_chargee ?? 0),
            },
          ];
        })
      );
    }
  }

  const { error } = await supabaseServer.rpc("stock_deliver_commande", {
    p_commande_id: commandeId,
    p_utilisateur: currentUser || "",
    p_numero_bl: numeroBl,
  });

  if (error) {
    throw new Error(error.message);
  }

  // La livraison est faite : un echec ici (simple affichage du numero dans la liste) ne doit pas la faire paraitre ratee
  if (numeroBl) await ecrireNumeroBl(commandeId, numeroBl).catch((cause) => console.error("Numero BL non note :", cause));

  // Reessaie 3 fois (echec constate transitoire : la 1ere tentative echoue
  // parfois seule, sans raison deterministe, alors qu'une commande quasi
  // identique juste a cote reussit) avant d'abandonner et d'avertir - reduit
  // tres fortement le risque qu'une commande reste LIVREE sans ecriture.
  for (let tentative = 1; tentative <= 3; tentative++) {
    ecritureVenteResult = await creerEcritureVente(commandeId, currentUser);
    if (ecritureVenteResult.ok) break;
  }

  await logAudit({
    utilisateur: currentUser,
    module: "Commandes",
    action: "modification",
    cible: commandeAvantLivraison?.numero_proforma || `#${commandeId}`,
    resume: `Commande ${commandeAvantLivraison?.numero_proforma || `#${commandeId}`} livree${numeroBl ? ` (BL ${numeroBl})` : ""}`,
    avant: { statut: commandeAvantLivraison?.statut ?? null },
    apres: { statut: "LIVREE", numero_bl: numeroBl || null },
  });

  revalidateCommandeDependentPages(commandeId);
  revalidatePath("/stock");
  revalidatePath("/stock-dormant");
  } catch (err) {
    commandeErreurRedirect(commandeId, err);
  }

  // Retourne sur la liste des commandes une fois la livraison reussie -
  // rester sur le detail n'avait plus grand interet, le stock vient de
  // sortir. Place APRES le try/catch (jamais dedans) : redirect() lance
  // en interne une exception speciale que Next.js reconnait pour naviguer
  // - si elle etait a l'interieur du try, le catch juste au-dessus
  // l'attraperait par erreur et la traiterait comme un vrai echec.
  // Livraison reussie mais facturation echouee (voir creerEcritureVente) :
  // jamais bloquant (le stock est deja sorti), juste signale a l'utilisateur
  // au lieu de disparaitre silencieusement dans les logs serveur - sans ca,
  // seule une comparaison manuelle entre 2 camions revelait le probleme.
  if (!ecritureVenteResult.ok) {
    redirect(
      `/commandes?avertissement=${encodeURIComponent(
        `Livraison reussie, mais la facturation automatique a echoue pour cette commande : ${ecritureVenteResult.message || "erreur inconnue"}. Va sur Comptabilite > Reconstituer l'historique pour la recreer.`
      )}`
    );
  }
  redirect("/commandes");
}

// Separe une commande selectionnee avec "*, commande_lignes(*)" en
// {commande, lignes} - forme de snapshot utilisee par logAudit(avant) pour
// pouvoir tout reinserer tel quel via restaurerAuditLogAction (voir
// app/admin/historique/actions.ts).
function splitCommandeSnapshot(row: Record<string, unknown>) {
  const { commande_lignes, ...commande } = row;
  return { commande, lignes: (commande_lignes as unknown[] | null) ?? [] };
}

// Nettoie les ecritures des paiements clients (commande_paiements) rattaches
// a une commande AVANT sa suppression - les lignes commande_paiements
// elles-memes partent via ON DELETE CASCADE (FK vers commandes), mais leurs
// ecritures comptables n'ont pas de FK vers cette table, jamais nettoyees
// toutes seules (meme classe de bug que commande_vente/commande_cout_vente
// ci-dessous) : a appeler AVANT le delete (le cascade aura deja vide
// commande_paiements sinon, plus moyen de retrouver les ids).
async function nettoyerPaiementsCommande(commandeId: number) {
  const { data: paiements } = await supabaseServer
    .from("commande_paiements")
    .select("id")
    .eq("commande_id", commandeId);

  for (const paiement of (paiements ?? []) as { id: number }[]) {
    await supprimerEcriturePourSource("commande_paiement", String(paiement.id));
  }
}

// Reduire le nombre de camions d'une commande existante (ex: 3 -> 2) revient
// a supprimer UNE des commandes-camion qui partagent la meme numero_proforma
// de base (voir createManualCommandeAction) - jamais la derniere, sinon
// utilise "Supprimer" sur la liste pour effacer toute la commande.
export async function deleteCommandeTruckAction(formData: FormData) {
  const commandeId = Number(String(formData.get("commande_id") || "0"));
  const currentViewedId = Number(String(formData.get("current_viewed_id") || "0"));
  let nextRedirectTarget: string | null = null;

  try {
  await requireCommandesDeleteAccess();

  if (!commandeId) {
    throw new Error("Commande invalide.");
  }

  const { data: commande, error: fetchError } = await supabaseServer
    .from("commandes")
    .select("*, commande_lignes(*)")
    .eq("id", commandeId)
    .maybeSingle();

  if (fetchError) {
    throw new Error(fetchError.message);
  }

  if (!commande) {
    throw new Error("Commande introuvable.");
  }

  const baseProforma = commande.numero_proforma.replace(/-\d+$/, "");

  const { data: siblings, error: siblingsError } = await supabaseServer
    .from("commandes")
    .select("id")
    .or(`numero_proforma.eq.${baseProforma},numero_proforma.like.${baseProforma}-%`);

  if (siblingsError) {
    throw new Error(siblingsError.message);
  }

  if ((siblings?.length ?? 0) <= 1) {
    throw new Error(
      "Impossible de supprimer le dernier camion - utilise Supprimer sur la liste des commandes pour effacer toute la commande."
    );
  }

  await nettoyerPaiementsCommande(commandeId);

  const { error } = await supabaseServer.from("commandes").delete().eq("id", commandeId);

  if (error) {
    throw new Error(error.message);
  }

  await supprimerEcriturePourSource("commande_vente", `${commandeId}`);
  await supprimerEcriturePourSource("commande_cout_vente", `${commandeId}`);

  await logAudit({
    utilisateur: await getCurrentStockUser(),
    module: "Commandes",
    action: "suppression",
    cible: commande.numero_proforma,
    resume: `Camion ${commande.numero_proforma} supprime`,
    avant: { commandes: [splitCommandeSnapshot(commande)] },
  });

  revalidateCommandeDependentPages();

  if (currentViewedId && currentViewedId === commandeId) {
    const nextId = siblings?.find((row) => row.id !== commandeId)?.id;
    nextRedirectTarget = nextId ? `/commandes/${nextId}` : "/commandes";
  }
  } catch (err) {
    commandeErreurRedirect(commandeId, err);
  }

  if (nextRedirectTarget) {
    redirect(nextRedirectTarget);
  }
}

export async function deleteProformaGroupAction(formData: FormData) {
  await requireCommandesDeleteAccess();
  const numeroProforma = String(formData.get("numero_proforma") || "").trim();

  if (!numeroProforma) {
    throw new Error("Proforma invalide.");
  }

  const { data: groupeAvantSuppression } = await supabaseServer
    .from("commandes")
    .select("*, commande_lignes(*)")
    .or(`numero_proforma.eq.${numeroProforma},numero_proforma.like.${numeroProforma}-%`);

  for (const row of groupeAvantSuppression ?? []) {
    await nettoyerPaiementsCommande(row.id);
  }

  // Sibling trucks are stored as "<proforma>-2", "<proforma>-3"... to satisfy
  // the unique constraint on numero_proforma - match those too.
  const { error } = await supabaseServer
    .from("commandes")
    .delete()
    .or(`numero_proforma.eq.${numeroProforma},numero_proforma.like.${numeroProforma}-%`);

  if (error) {
    throw new Error(error.message);
  }

  for (const row of groupeAvantSuppression ?? []) {
    await supprimerEcriturePourSource("commande_vente", `${row.id}`);
    await supprimerEcriturePourSource("commande_cout_vente", `${row.id}`);
  }

  const nombreCamions = groupeAvantSuppression?.length ?? 0;
  const client = groupeAvantSuppression?.[0]?.client;

  await logAudit({
    utilisateur: await getCurrentStockUser(),
    module: "Commandes",
    action: "suppression",
    cible: numeroProforma,
    resume: `Commande ${numeroProforma}${client ? ` (${client})` : ""} supprimee entierement (${nombreCamions} camion${nombreCamions > 1 ? "s" : ""})`,
    avant: { commandes: (groupeAvantSuppression ?? []).map(splitCommandeSnapshot) },
  });

  revalidateCommandeDependentPages();
}
