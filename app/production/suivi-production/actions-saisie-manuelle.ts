"use server";

// Fiches « + » : saisie d'une production hors programme.

import type { ControleSaisie } from "@/lib/autorisations";
import {
  controleFichePlus,
  messageLimiteFichePlus,
  nombreSaisi,
  createManualEntryLigne,
  estRedirectionNext,
  noterFichePlus,
} from "./saisie-manuelle";
import { messageSiLotPasAuDepotB } from "@/lib/lots-vrac-depot-b";
import { verifierNomsConditionnement } from "@/lib/noms-conditionnement";
import { saveConditionnementRapportAction } from "./actions-conditionnement";
import { redirect } from "next/navigation";
import { messageSiEmballageDepasseConditionnement } from "@/lib/emballage-vs-conditionnement";
import { saveEmballageRapportAction } from "./actions-emballage";
import { saveFabricationRapportAction } from "./actions-fabrication";

// Meme regle que partout ailleurs dans ce fichier : <form action={...}>
// natif, jamais de catch cote client possible - un throw non protege ici
// (ex: code deja utilise pour un autre article, voir createManualEntryLigne)
// plantait sur la page d'erreur generique de Next.js au lieu du message
// clair ecrit pour l'utilisateur (bug reel confirme : "Nouvelle fiche
// Emballage/Conditionnement" n'avait jamais ce filet contrairement au Save
// normal de "Entrer"). Redirige vers la MEME page "nouveau" avec &erreur=,
// lue et affichee par cette page.
export async function createManualConditionnementEntryAction(formData: FormData) {
  let controle: ControleSaisie | null = null;
  try {
    // Controles AVANT la creation de la ligne (sinon une ligne vide resterait apres le refus).
    // Le N de lot doit etre un lot qui a du stock de vrac au Depot B pour ce produit (pour tout le monde, admins compris).
    const articleId = Number(formData.get("article_id") || "0") || null;
    const lot = String(formData.get("numero_lot") || "").trim();
    controle = await controleFichePlus("Conditionnement", lot);
    const refusLot = await messageSiLotPasAuDepotB(articleId, lot);
    if (refusLot) {
      // Produit ou lot pas rempli : c'est un oubli, pas un blocage a autoriser
      if (!articleId || !lot) throw new Error(refusLot);
      controle.bloquer("lot_depot_b", refusLot);
    }
    const refusLimite = await messageLimiteFichePlus(formData, "Conditionnement", "qt_fabriquer");
    if (refusLimite) controle.bloquer("vrac", refusLimite);
    await controle.verifier(nombreSaisi(formData, "qt_fabriquer"));
    await verifierNomsConditionnement(formData);
    const { id, numeroLot } = await createManualEntryLigne(
      formData,
      "productionSuiviProductionConditionnement",
      "date_fabrication_conditionnement"
    );
    formData.set("ligne_id", String(id));
    formData.set("code", numeroLot);
    return await saveConditionnementRapportAction(formData);
  } catch (error) {
    if (estRedirectionNext(error)) {
      if (!error.digest.includes("erreur=")) await controle?.consommer();
      await noterFichePlus(formData, "Conditionnement", "qt_fabriquer", error);
      throw error;
    }
    const message = error instanceof Error ? error.message : "Erreur inconnue pendant la creation.";
    redirect(`/production/suivi-production/conditionnement/nouveau?erreur=${encodeURIComponent(message)}`);
  }
}

export async function createManualEmballageEntryAction(formData: FormData) {
  let controle: ControleSaisie | null = null;
  try {
    // Controle AVANT la creation de la ligne (sinon une ligne vide resterait apres le refus).
    controle = await controleFichePlus("Emballage", String(formData.get("numero_lot") || "").trim());
    const refusLimite = await messageLimiteFichePlus(formData, "Emballage", "quantite");
    if (refusLimite) controle.bloquer("limite_fiche", refusLimite);
    // Emballage <= Conditionnement + 5 cartons : controle ici aussi, AVANT la creation de la ligne (sinon une ligne vide resterait apres le refus)
    const refusEmballage = await messageSiEmballageDepasseConditionnement({
      ligneId: null,
      code: String(formData.get("numero_lot") || "").trim(),
      articleId: Number(formData.get("article_id") || "0") || null,
      cartonsAjoutes: nombreSaisi(formData, "quantite"),
    });
    if (refusEmballage) controle.bloquer("emballage", refusEmballage);
    await controle.verifier(nombreSaisi(formData, "quantite"));
    const { id, numeroLot } = await createManualEntryLigne(
      formData,
      "productionSuiviProductionEmballage",
      "date_emballage"
    );
    formData.set("ligne_id", String(id));
    formData.set("code", numeroLot);
    return await saveEmballageRapportAction(formData);
  } catch (error) {
    if (estRedirectionNext(error)) {
      if (!error.digest.includes("erreur=")) await controle?.consommer();
      await noterFichePlus(formData, "Emballage", "quantite", error);
      throw error;
    }
    const message = error instanceof Error ? error.message : "Erreur inconnue pendant la creation.";
    redirect(`/production/suivi-production/emballage/nouveau?erreur=${encodeURIComponent(message)}`);
  }
}

export async function createManualFabricationEntryAction(formData: FormData) {
  try {
    const { id, numeroLot } = await createManualEntryLigne(
      formData,
      "productionSuiviProductionFabrication",
      "date_fabrication_conditionnement"
    );
    formData.set("ligne_id", String(id));
    formData.set("code", numeroLot);
    return await saveFabricationRapportAction(formData);
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error && String(error.digest).startsWith("NEXT_REDIRECT")) {
      throw error;
    }
    const message = error instanceof Error ? error.message : "Erreur inconnue pendant la creation.";
    redirect(`/production/suivi-production/fabrication/nouveau?erreur=${encodeURIComponent(message)}`);
  }
}
