"use server";

import { revalidatePath } from "next/cache";
import { getCurrentStockUser } from "@/lib/stock-auth";
import {
  aujourdhuiTogo,
  cleValide,
  marquerChargement,
  marquerLivre,
  peutLivrerDansLaListe,
  remettreDansLaListe,
  retirerChargement,
  SQL_LISTE_CLIENTS_CHARGEMENTS,
  SQL_LISTE_CLIENTS_LIVRES,
} from "@/lib/liste-clients-livres";

// Boutons de la page Liste des clients : "Livrer" / "Remettre dans la liste" et la case "Chargement aujourd'hui". Reserves a David et aux admins (ayoub,
// mayoub), verifies ici cote serveur (le bouton cache ne suffit pas). Renvoient {ok, message} : Next.js efface le message d'une Error en production.
type Resultat = { ok: boolean; message: string };

async function verifier(cle: string): Promise<{ erreur: Resultat } | { utilisateur: string }> {
  const utilisateur = await getCurrentStockUser();
  if (!utilisateur) return { erreur: { ok: false, message: "Session fermee : recharge la page." } };
  if (!peutLivrerDansLaListe(utilisateur)) return { erreur: { ok: false, message: "Seuls David et les admins peuvent modifier cette liste." } };
  if (!cleValide(cle)) return { erreur: { ok: false, message: "Ligne invalide : recharge la page." } };
  return { utilisateur };
}

function messageErreur(message: string, script: string, nomTable: string): Resultat {
  const tableAbsente = new RegExp(`${nomTable}|does not exist|schema cache`, "i").test(message);
  return {
    ok: false,
    message: tableAbsente ? `Pas encore active : le script ${script} doit d'abord etre lance dans Supabase.` : "Impossible d'enregistrer, recommence.",
  };
}

export async function livrerClientListeAction(cle: string, livre: boolean): Promise<Resultat> {
  const controle = await verifier(cle);
  if ("erreur" in controle) return controle.erreur;

  const resultat = livre === true ? await marquerLivre(cle, controle.utilisateur) : await remettreDansLaListe(cle);
  if (!resultat.ok) return messageErreur(resultat.message, SQL_LISTE_CLIENTS_LIVRES, "liste_clients_livres");

  revalidatePath("/tableau-commandes/liste-clients");
  return { ok: true, message: livre === true ? "Livre : cette ligne part de la liste." : "Ligne remise dans la liste." };
}

// Case "Chargement aujourd'hui" : cochee = le chargement est aujourd'hui (la ligne l'affiche, et part de la liste le lendemain) ; decochee = annule
export async function chargementAujourdhuiAction(cle: string, coche: boolean): Promise<Resultat> {
  const controle = await verifier(cle);
  if ("erreur" in controle) return controle.erreur;

  const resultat = coche === true ? await marquerChargement(cle, controle.utilisateur, aujourdhuiTogo()) : await retirerChargement(cle);
  if (!resultat.ok) return messageErreur(resultat.message, SQL_LISTE_CLIENTS_CHARGEMENTS, "liste_clients_chargements");

  revalidatePath("/tableau-commandes/liste-clients");
  return {
    ok: true,
    message: coche === true ? "Chargement aujourd'hui : demain cette ligne part de la liste." : "Chargement annule.",
  };
}
