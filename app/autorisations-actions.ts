"use server";

import { after } from "next/server";
import { getCurrentStockUser, isAdminUser } from "@/lib/stock-auth";
import { annulerDemande, envoyerDemande, repondreDemande, type ResultatAction } from "@/lib/autorisations";
import { peutRecevoirAutorisations } from "@/lib/autorisations-regles";
import { notifierDemandeAutorisation } from "@/lib/push-notifications";

// Boutons du panneau des autorisations. Renvoient {ok, message} : Next.js efface le message d'une Error en production.

const SESSION_FERMEE: ResultatAction = { ok: false, message: "Session fermee : recharge la page." };

export async function demanderAutorisationAction(id: number, motif: string): Promise<ResultatAction> {
  const utilisateur = await getCurrentStockUser();
  if (!utilisateur || !peutRecevoirAutorisations(utilisateur)) return SESSION_FERMEE;
  const resultat = await envoyerDemande(Number(id), utilisateur, String(motif ?? ""));
  // Le telephone des admins sonne meme si l'ERP est ferme (notifications Web Push) ; ne bloque jamais la demande
  const envoyee = resultat.demande;
  if (resultat.ok && envoyee) after(() => notifierDemandeAutorisation({ ...envoyee, demandeur: utilisateur }));
  return { ok: resultat.ok, message: resultat.message };
}

export async function annulerDemandeAction(id: number): Promise<ResultatAction> {
  const utilisateur = await getCurrentStockUser();
  if (!utilisateur || !peutRecevoirAutorisations(utilisateur)) return SESSION_FERMEE;
  return annulerDemande(Number(id), utilisateur);
}

export async function repondreAutorisationAction(id: number, accepter: boolean): Promise<ResultatAction> {
  const utilisateur = await getCurrentStockUser();
  if (!utilisateur || !isAdminUser(utilisateur)) {
    return { ok: false, message: "Seuls les comptes admin peuvent repondre." };
  }
  return repondreDemande(Number(id), utilisateur, accepter === true);
}
