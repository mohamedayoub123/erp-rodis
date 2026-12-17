"use server";

import { revalidatePath } from "next/cache";
import { upsertCaseListeComment, upsertDateListeComment } from "@/app/commandes/marqueurs-statut";
import { logAudit } from "@/lib/audit-log";
import { chercherAutorisation, consommerAutorisations } from "@/lib/autorisations";
import { ETAPE_DATE_CAMION } from "@/lib/autorisations-regles";
import { estJourValide, extractCaseListe, extractDateListe, type CaseListe, type ChampDateListe } from "@/lib/commandes";
import { ecrireDateDansLaNote } from "@/lib/liste-clients-commandes";
import { canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { supabaseServer } from "@/lib/supabase-server";
import {
  aujourdhuiTogo,
  cleValide,
  marquerChargement,
  marquerLivre,
  peutEcrireDispoCamion,
  peutEcrirePlanification,
  peutLivrerDansLaListe,
  remettreDansLaListe,
  retirerChargement,
  SQL_LISTE_CLIENTS_CHARGEMENTS,
  SQL_LISTE_CLIENTS_LIVRES,
} from "@/lib/liste-clients-livres";
import { buildCommandeKey } from "../family-data";

// Boutons de la page Liste des clients : "Livrer" / "Remettre dans la liste" et la case "Chargement aujourd'hui". Reserves a David et aux admins (ayoub,
// mayoub), verifies ici cote serveur (le bouton cache ne suffit pas). Les 2 dates ont leurs propres regles (lib/liste-clients-livres.ts).
// Renvoient {ok, message} : Next.js efface le message d'une Error en production.
// demande = true : la saisie est bloquee, le bouton "Demander l'autorisation" vient d'apparaitre.
type Resultat = { ok: boolean; message: string; demande?: boolean };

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
  const controle = await verifier(cle, champ === "camion" ? peutEcrireDispoCamion : peutEcrirePlanification, "Tu n'as pas le droit d'ecrire cette date.");
  if ("erreur" in controle) return controle.erreur;
  const date = String(jour ?? "");
  if (date && !estJourValide(date)) return { ok: false, message: "Date invalide : verifie l'annee." };

  const commandeId = Number(cle.slice("commande::".length));
  const { data, error } = await supabaseServer.from("commandes").select("commentaire, numero_proforma").eq("id", commandeId).single();
  if (error || !data) return { ok: false, message: "Commande introuvable : recharge la page." };

  const avant = (data.commentaire as string | null) ?? "";
  const numeroProforma = String(data.numero_proforma ?? `#${commandeId}`);
  const dejaEcrite = extractDateListe(avant, champ);
  if (dejaEcrite === date) return { ok: true, message: "" };

  // Date du camion deja ecrite : la changer (ou l'effacer) demande l'autorisation d'un admin, valable une seule fois
  let autorisation: number | null = null;
  if (champ === "camion" && dejaEcrite) {
    const enFrancais = (jourIso: string) => jourIso.split("-").reverse().join("/");
    const reponse = await chercherAutorisation(
      {
        utilisateur: controle.utilisateur,
        demandeurAdmis: true,
        etape: ETAPE_DATE_CAMION,
        code: numeroProforma,
        ligneId: commandeId,
        precision: String(commandeId),
        titre: "Changer la date de disponibilite camion",
        url: "/tableau-commandes/liste-clients",
      },
      [
        {
          type: ETAPE_DATE_CAMION,
          message: `Date deja ecrite : ${enFrancais(dejaEcrite)}. Nouvelle date voulue : ${date ? enFrancais(date) : "aucune (effacer)"}.`,
        },
      ],
      null,
    );
    if (!reponse.autorise) {
      return {
        ok: false,
        message: reponse.enregistre
          ? "Date déjà écrite : demande l'autorisation avec le bouton en bas de l'écran."
          : "Date déjà écrite : elle ne peut pas être changée pour le moment.",
        demande: reponse.enregistre,
      };
    }
    autorisation = reponse.id;
  }

  const { error: erreurEcriture } = await supabaseServer
    .from("commandes")
    .update({ commentaire: upsertDateListeComment(avant, champ, date) })
    .eq("id", commandeId);
  if (erreurEcriture) return { ok: false, message: "Impossible d'enregistrer, recommence." };
  if (autorisation !== null) await consommerAutorisations([autorisation]);

  const libelle = champ === "planification" ? "planification chargement" : "disponibilite camion";
  await logAudit({
    utilisateur: controle.utilisateur,
    module: "Commandes",
    action: "modification",
    cible: numeroProforma,
    resume: `Commande ${numeroProforma} : ${libelle} ${date || "effacee"}`,
    avant: { [libelle]: dejaEcrite || null },
    apres: { [libelle]: date || null },
  });

  revalidatePath("/tableau-commandes/liste-clients");
  return { ok: true, message: "" };
}

type CommandeAvecNote = {
  id: number;
  client: string | null;
  mode_chargement: string | null;
  numero_proforma: string | null;
  note_tableau_commande: string | null;
  created_at: string;
};

// "Date de mise a disposition" : c'est la date de la ligne "Note" du Tableau de commande, partagee par tous les camions d'un proforma. La changer ici
// change la Note (portee par la 1ere commande non livree du proforma, comme dans le Tableau). Meme droit que pour ecrire la Note dans le Tableau.
export async function dateDispositionAction(cle: string, jour: string): Promise<Resultat> {
  const controle = await verifier(cle, (utilisateur) => canWritePageUser(utilisateur, "commandesDetail"), "Tu n'as pas le droit d'ecrire cette date.");
  if ("erreur" in controle) return controle.erreur;
  const date = String(jour ?? "");
  if (date && !estJourValide(date)) return { ok: false, message: "Date invalide : verifie l'annee." };

  const commandes: CommandeAvecNote[] = [];
  for (let debut = 0; ; debut += 1000) {
    const { data, error } = await supabaseServer
      .from("commandes")
      .select("id, client, mode_chargement, numero_proforma, note_tableau_commande, created_at")
      .neq("statut", "LIVREE")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(debut, debut + 999);
    if (error) return { ok: false, message: "Impossible d'enregistrer, recommence." };
    const lot = (data as CommandeAvecNote[] | null) ?? [];
    commandes.push(...lot);
    if (lot.length < 1000) break;
  }

  const commandeId = Number(cle.slice("commande::".length));
  const commande = commandes.find((c) => c.id === commandeId);
  if (!commande) return { ok: false, message: "Commande introuvable : recharge la page." };
  const groupe = commandes.filter((c) => buildCommandeKey(c) === buildCommandeKey(commande));
  const premiere = groupe[0];
  const avant = String(premiere.note_tableau_commande ?? "").trim();
  const apres = ecrireDateDansLaNote(avant, date);
  if (apres === avant) return { ok: true, message: "" };

  // Camions crees au meme instant que la 1ere commande : le Tableau peut prendre l'un ou l'autre, ils recoivent la meme Note
  const cibles = groupe.filter((c) => c.created_at === premiere.created_at).map((c) => c.id);
  const { error } = await supabaseServer.from("commandes").update({ note_tableau_commande: apres || null }).in("id", cibles);
  if (error) return { ok: false, message: "Impossible d'enregistrer, recommence." };

  const numeroProforma = String(premiere.numero_proforma ?? `#${premiere.id}`);
  await logAudit({
    utilisateur: controle.utilisateur,
    module: "Commandes",
    action: "modification",
    cible: numeroProforma,
    resume: `Commande ${numeroProforma} : Note du Tableau de commande "${apres}"`,
    avant: { note: avant || null },
    apres: { note: apres || null },
  });

  revalidatePath("/tableau-commandes");
  revalidatePath("/tableau-commandes/liste-clients");
  return { ok: true, message: "" };
}

// Colonnes "Camion" (OK / NOK) et "Declaration" : memes droits que le bouton Livrer, rangees dans le commentaire de la commande (un camion), sans script SQL
export async function caseListeAction(cle: string, champ: CaseListe, coche: boolean): Promise<Resultat> {
  if (champ !== "camionOk" && champ !== "declaration") return { ok: false, message: "Ligne invalide : recharge la page." };
  const controle = await verifier(cle);
  if ("erreur" in controle) return controle.erreur;

  const commandeId = Number(cle.slice("commande::".length));
  const { data, error } = await supabaseServer.from("commandes").select("commentaire, numero_proforma").eq("id", commandeId).single();
  if (error || !data) return { ok: false, message: "Commande introuvable : recharge la page." };

  const avant = (data.commentaire as string | null) ?? "";
  const voulu = coche === true;
  if (extractCaseListe(avant, champ) === voulu) return { ok: true, message: "" };

  const { error: erreurEcriture } = await supabaseServer
    .from("commandes")
    .update({ commentaire: upsertCaseListeComment(avant, champ, voulu) })
    .eq("id", commandeId);
  if (erreurEcriture) return { ok: false, message: "Impossible d'enregistrer, recommence." };

  const numeroProforma = String(data.numero_proforma ?? `#${commandeId}`);
  const libelle = champ === "camionOk" ? "camion" : "declaration";
  await logAudit({
    utilisateur: controle.utilisateur,
    module: "Commandes",
    action: "modification",
    cible: numeroProforma,
    resume: `Commande ${numeroProforma} : ${libelle} ${voulu ? "coche" : "decoche"}`,
    avant: { [libelle]: !voulu },
    apres: { [libelle]: voulu },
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
