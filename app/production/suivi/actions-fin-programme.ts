"use server";

// Tableau de bord : « Fin programme » d'un code et son annulation, par etape.

import { withAvertissementRedirect, markCodeTermine, verifierEcartFinProgrammeCartons } from "./code-termine";
import { getCurrentStockUser, canWritePageUser } from "@/lib/stock-auth";
import { consommerRemainingMpReserve, releaseRemainingMpReserve } from "./reserves-mp";
import { supabaseServer } from "@/lib/supabase-server";
import { revalidateSuiviPages } from "./rafraichir";

export async function markVracTermineAction(formData: FormData) {
  await withAvertissementRedirect(async () => {
    const currentUser = await getCurrentStockUser();
    const ligneId = Number(String(formData.get("ligne_id") || "0"));
    const code = String(formData.get("code") || "").trim();

    await markCodeTermine(formData, "vrac");

    if (ligneId && code) {
      await consommerRemainingMpReserve(ligneId, code, currentUser, "pesage");
    }
  });
}

export async function markCartonTermineAction(formData: FormData) {
  await withAvertissementRedirect(async () => {
    const controle = await verifierEcartFinProgrammeCartons(formData);
    await markCodeTermine(formData, "carton");
    await controle?.consommer();
  });
}

// Annule un "Fin programme" Conditionnement clique par erreur - supprime
// juste la ligne production_code_termine (stage "carton") pour ce code, ce
// qui le fait immediatement reapparaitre dans la colonne Conditionnement du
// Dashboard (isCodeTerminated ne le trouve plus). Ne touche pas aux
// reservations MP (consommerRemainingMpReserve porte sur le stage separe
// "salle_conditionnement", jamais "carton", et a deja cree la sortie de
// stock reelle - annuler "carton" ne l'annule pas).
export async function unmarkCartonTermineAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "productionSuiviDashboard"))) {
    throw new Error("Cet utilisateur ne peut pas modifier le suivi production.");
  }

  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const code = String(formData.get("code") || "").trim();

  if (!ligneId || !code) {
    throw new Error("Ligne ou code invalide.");
  }

  const { error } = await supabaseServer
    .from("production_code_termine")
    .delete()
    .eq("programme_ligne_id", ligneId)
    .eq("code", code)
    .eq("stage", "carton");

  if (error) {
    throw new Error(error.message);
  }

  revalidateSuiviPages();
}

// Meme principe qu'unmarkCartonTermineAction ci-dessus, pour la colonne
// Fabrication (stage "vrac").
export async function unmarkVracTermineAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "productionSuiviDashboard"))) {
    throw new Error("Cet utilisateur ne peut pas modifier le suivi production.");
  }

  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const code = String(formData.get("code") || "").trim();

  if (!ligneId || !code) {
    throw new Error("Ligne ou code invalide.");
  }

  const { error } = await supabaseServer
    .from("production_code_termine")
    .delete()
    .eq("programme_ligne_id", ligneId)
    .eq("code", code)
    .eq("stage", "vrac");

  if (error) {
    throw new Error(error.message);
  }

  revalidateSuiviPages();
}

// Meme principe qu'unmarkCartonTermineAction ci-dessus, pour la colonne
// Emballage (stage "emballage").
export async function unmarkEmballageTermineAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "productionSuiviDashboard"))) {
    throw new Error("Cet utilisateur ne peut pas modifier le suivi production.");
  }

  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const code = String(formData.get("code") || "").trim();

  if (!ligneId || !code) {
    throw new Error("Ligne ou code invalide.");
  }

  const { error } = await supabaseServer
    .from("production_code_termine")
    .delete()
    .eq("programme_ligne_id", ligneId)
    .eq("code", code)
    .eq("stage", "emballage");

  if (error) {
    throw new Error(error.message);
  }

  revalidateSuiviPages();
}

// Filet de securite : si "Fin programme" Conditionnement n'a jamais ete
// clique pour ce code (ex: on enchaine directement sur Emballage), sa
// reservation MP "salle_conditionnement" resterait sinon indefiniment
// bloquee sans jamais sortir du stock reel - consommerRemainingMpReserve
// ne fait rien si elle a deja ete traitee (quantite deja a 0).
export async function markEmballageTermineAction(formData: FormData) {
  await withAvertissementRedirect(async () => {
    const ligneId = Number(String(formData.get("ligne_id") || "0"));
    const code = String(formData.get("code") || "").trim();

    await markCodeTermine(formData, "emballage");

    if (ligneId && code) {
      await releaseRemainingMpReserve(ligneId, code, "salle_conditionnement");
    }
  });
}
