"use server";

import { revalidatePath } from "next/cache";
import { upsertDateListeComment } from "@/app/commandes/marqueurs-statut";
import { logAudit } from "@/lib/audit-log";
import { estJourValide, extractDateListe, type ChampDateListe } from "@/lib/commandes";
import { getCurrentStockUser } from "@/lib/stock-auth";
import { supabaseServer } from "@/lib/supabase-server";
import {
  aujourdhuiTogo,
  cleValide,
  marquerChargement,
  marquerLivre,
  peutEcrireDispoCamion,
  peutLivrerDansLaListe,
  remettreDansLaListe,
  retirerChargement,
  SQL_LISTE_CLIENTS_CHARGEMENTS,
  SQL_LISTE_CLIENTS_LIVRES,
} from "@/lib/liste-clients-livres";

// Boutons de la page Liste des clients : "Livrer" / "Remettre dans la liste" et la case "Chargement aujourd'hui". Reserves a David et aux admins (ayoub,
// mayoub), verifies ici cote serveur (le bouton cache ne suffit pas). Seule la date "Disponibilite camion" peut etre donnee a d'autres comptes (Admin). Renvoient {ok, message} : Next.js efface le message d'une Error en production.
type Resultat = { ok: boolean; message: string };

async function verifier(
  cle: string,
  autorise: (utilisateur: string) => boolean | Promise<boolean> = peutLivrerDansLaListe,
  refus = "Seuls David et les admins peuvent modifier cette liste.",
): Promise<{ erreur: Resultat } | { utilisateur: string }> {
  const utilisateur = await getCurrentStockUser();
  if (!utilisateur) return { erreur: { ok: false, message: "Session fermee : recharge la page." } };
  if (!(await autorise(utilisateur))) return { erreur: { ok: false, message: refus } };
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

// Colonnes "Planification chargement" et "Disponibilite camion" : la date est rangee dans le commentaire de la commande (un camion), comme le numero de
// BL, donc sans script SQL. Date vide = effacee.
export async function dateListeAction(cle: string, champ: ChampDateListe, jour: string): Promise<Resultat> {
  if (champ !== "planification" && champ !== "camion") return { ok: false, message: "Ligne invalide : recharge la page." };
  const controle =
    champ === "camion" ? await verifier(cle, peutEcrireDispoCamion, "Tu n'as pas le droit d'ecrire cette date.") : await verifier(cle);
  if ("erreur" in controle) return controle.erreur;
  const date = String(jour ?? "");
  if (date && !estJourValide(date)) return { ok: false, message: "Date invalide : verifie l'annee." };

  const commandeId = Number(cle.slice("commande::".length));
  const { data, error } = await supabaseServer.from("commandes").select("commentaire, numero_proforma").eq("id", commandeId).single();
  if (error || !data) return { ok: false, message: "Commande introuvable : recharge la page." };

  const avant = (data.commentaire as string | null) ?? "";
  const { error: erreurEcriture } = await supabaseServer
    .from("commandes")
    .update({ commentaire: upsertDateListeComment(avant, champ, date) })
    .eq("id", commandeId);
  if (erreurEcriture) return { ok: false, message: "Impossible d'enregistrer, recommence." };

  const numeroProforma = String(data.numero_proforma ?? `#${commandeId}`);
  const libelle = champ === "planification" ? "planification chargement" : "disponibilite camion";
  await logAudit({
    utilisateur: controle.utilisateur,
    module: "Commandes",
    action: "modification",
    cible: numeroProforma,
    resume: `Commande ${numeroProforma} : ${libelle} ${date || "effacee"}`,
    avant: { [libelle]: extractDateListe(avant, champ) || null },
    apres: { [libelle]: date || null },
  });

  revalidatePath("/tableau-commandes/liste-clients");
  return { ok: true, message: "" };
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
