"use server";

// Paiements recus sur une commande.

import { requireCommandesEditAccess } from "./commun";
import { getCurrentStockUser } from "@/lib/stock-auth";
import { COMPTE_BANQUE, COMPTE_CAISSE, creerEcriture, COMPTE_CLIENTS, supprimerEcriturePourSource } from "@/lib/comptabilite";
import { supabaseServer } from "@/lib/supabase-server";
import { revalidatePath } from "next/cache";

// Enregistre un paiement recu d'un client sur une commande - seul moyen de
// faire redescendre 411000 (Clients) : sans ca, l'ecriture de vente
// (creerEcritureVente) debite Clients a la livraison et rien ne le credite
// jamais, ce compte ne peut donc qu'augmenter pour toujours (demande
// explicite apres avoir constate un solde Clients qui ne pouvait pas
// redescendre a 0).
export async function enregistrerPaiementCommandeAction(formData: FormData) {
  await requireCommandesEditAccess();
  const currentUser = await getCurrentStockUser();

  const commandeId = Number(String(formData.get("commande_id") || "0"));
  const montant = Number(String(formData.get("montant") || "0").replace(",", "."));
  const compteCode = String(formData.get("compte_code") || "");
  const datePaiement = String(formData.get("date_paiement") || "").trim() || new Date().toISOString().slice(0, 10);
  const reference = String(formData.get("reference") || "").trim() || null;

  if (!commandeId) {
    throw new Error("Commande invalide.");
  }
  if (!montant || montant <= 0) {
    throw new Error("Montant invalide.");
  }
  if (compteCode !== COMPTE_BANQUE && compteCode !== COMPTE_CAISSE) {
    throw new Error("Compte invalide - choisis Banque ou Caisse.");
  }

  const { data: commande } = await supabaseServer
    .from("commandes")
    .select("numero_proforma, client")
    .eq("id", commandeId)
    .maybeSingle();
  if (!commande) {
    throw new Error("Commande introuvable.");
  }

  const { data: inserted, error } = await supabaseServer
    .from("commande_paiements")
    .insert({
      commande_id: commandeId,
      montant,
      compte_code: compteCode,
      date_paiement: datePaiement,
      reference,
      utilisateur: currentUser,
    })
    .select("id")
    .single();

  if (error || !inserted) {
    throw new Error(error?.message || "Erreur pendant l'enregistrement du paiement.");
  }

  const paiementId = (inserted as { id: number }).id;

  await creerEcriture({
    dateEcriture: datePaiement,
    pieceReference: reference,
    libelle: `Paiement - ${commande.numero_proforma || `#${commandeId}`} - ${commande.client || ""}`,
    sourceType: "commande_paiement",
    sourceId: String(paiementId),
    createdBy: currentUser,
    lignes: [
      { compteCode, debit: montant, credit: 0 },
      { compteCode: COMPTE_CLIENTS, debit: 0, credit: montant },
    ],
  });

  revalidatePath(`/commandes/${commandeId}`);
  revalidatePath("/clients/[id]", "page");
  revalidatePath("/comptabilite/balance");
  revalidatePath("/comptabilite/journal");
}

export async function deletePaiementCommandeAction(formData: FormData) {
  await requireCommandesEditAccess();

  const paiementId = Number(String(formData.get("paiement_id") || "0"));
  const commandeId = Number(String(formData.get("commande_id") || "0"));

  if (!paiementId) {
    throw new Error("Paiement invalide.");
  }

  const { error } = await supabaseServer.from("commande_paiements").delete().eq("id", paiementId);
  if (error) {
    throw new Error(error.message);
  }

  await supprimerEcriturePourSource("commande_paiement", String(paiementId));

  if (commandeId) {
    revalidatePath(`/commandes/${commandeId}`);
  }
  revalidatePath("/clients/[id]", "page");
  revalidatePath("/comptabilite/balance");
  revalidatePath("/comptabilite/journal");
}
