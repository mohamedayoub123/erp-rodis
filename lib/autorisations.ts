import { supabaseServer } from "@/lib/supabase-server";
import { logAudit } from "@/lib/audit-log";
import { peutEcrireDispoCamion } from "@/lib/liste-clients-livres";
import {
  AIDE_AUTORISATION,
  couvre,
  estEncoreValable,
  perimetreDeSaisie,
  peutDemanderAutorisation,
  peutDemanderPour,
  peutRecevoirAutorisations,
  typesEnTexte,
  type Blocage,
  type Demande,
} from "@/lib/autorisations-regles";

// Demandes d'autorisation, cote serveur (table demandes_autorisation, script scripts/sql/add_demandes_autorisation.sql).
// Regle de surete : toute erreur de lecture / ecriture (dont la table pas encore creee) = on bloque comme avant.

const TABLE = "demandes_autorisation";
const MODULE_JOURNAL = "Autorisations";
const STATUTS_EN_COURS = ["bloquee", "demandee", "autorisee", "refusee"];

export type ContexteSaisie = {
  utilisateur: string | null | undefined;
  etape: string;
  code: string;
  ligneId?: number | null;
  precision?: string;
  // Ce que la personne essaie de faire, tel que l'admin le lira
  titre: string;
  // Unite de la quantite ("cartons", "kg")
  unite?: string;
  // Page ou refaire la saisie
  url: string;
  // L'appelant a deja verifie que ce compte peut demander (droit donne dans Admin, ex. date du camion)
  demandeurAdmis?: boolean;
};

type Reponse = { autorise: true; id: number; decidePar: string | null } | { autorise: false; enregistre: boolean };

function resumeDe(contexte: ContexteSaisie, quantite: number | null) {
  const morceaux = [contexte.titre, contexte.code ? `code ${contexte.code}` : `ligne ${contexte.ligneId ?? "-"}`];
  if (quantite !== null) {
    morceaux.push(`${quantite.toLocaleString("fr-FR", { maximumFractionDigits: 3 })} ${contexte.unite ?? ""}`.trim());
  }
  return morceaux.join(" - ");
}

// Cherche une autorisation qui couvre ces blocages. S'il n'y en a pas, note le blocage : c'est lui que le bouton
// "Demander l'autorisation" envoie a l'admin (le texte vient donc toujours du serveur, jamais du navigateur).
export async function chercherAutorisation(
  contexte: ContexteSaisie,
  blocages: Blocage[],
  quantiteSaisie: number | null
): Promise<Reponse> {
  const refus: Reponse = { autorise: false, enregistre: false };
  const demandeur = String(contexte.utilisateur ?? "").trim().toLowerCase();
  const peutDemander = !!demandeur && (contexte.demandeurAdmis === true || peutDemanderPour(contexte.etape, demandeur));
  if (!peutDemander || blocages.length === 0) return refus;

  const quantite = quantiteSaisie !== null && Number.isFinite(quantiteSaisie) && quantiteSaisie > 0 ? quantiteSaisie : null;
  const types = blocages.map((blocage) => blocage.type);
  const message = blocages.map((blocage) => blocage.message).join(" ");
  const perimetre = perimetreDeSaisie(contexte.etape, contexte.code, contexte.ligneId, contexte.precision);

  try {
    const { data, error } = await supabaseServer
      .from(TABLE)
      .select("*")
      .eq("demandeur", demandeur)
      .eq("perimetre", perimetre)
      .in("statut", STATUTS_EN_COURS)
      .order("id", { ascending: false })
      .limit(50);
    if (error) return refus;

    const maintenant = Date.now();
    const demandes = ((data ?? []) as Demande[]).filter((demande) => estEncoreValable(demande, maintenant));

    const accordee = demandes.find((demande) => demande.statut === "autorisee" && couvre(demande, types, quantite));
    if (accordee) return { autorise: true, id: accordee.id, decidePar: accordee.decide_par };

    const dejaLa = demandes.find((demande) => {
      if (!couvre(demande, types, quantite)) return false;
      if (demande.statut === "demandee") return true;
      // Un blocage ou un refus n'est repris que pour la meme quantite
      return quantite === null || (demande.quantite !== null && Number(demande.quantite) === quantite);
    });

    if (dejaLa) {
      if (dejaLa.statut === "bloquee") {
        await supabaseServer
          .from(TABLE)
          .update({ cree_le: new Date().toISOString(), message, url: contexte.url })
          .eq("id", dejaLa.id)
          .eq("statut", "bloquee");
      }
      return { autorise: false, enregistre: true };
    }

    const remplacees = demandes.filter((d) => d.statut === "bloquee" || d.statut === "refusee").map((d) => d.id);
    if (remplacees.length > 0) {
      await supabaseServer.from(TABLE).update({ statut: "annulee" }).in("id", remplacees);
    }

    const { error: insertError } = await supabaseServer.from(TABLE).insert({
      demandeur,
      perimetre,
      types: typesEnTexte(types),
      quantite,
      resume: resumeDe(contexte, quantite),
      message,
      url: contexte.url,
      statut: "bloquee",
    });
    return { autorise: false, enregistre: !insertError };
  } catch (erreur) {
    console.error("Autorisations : lecture impossible :", erreur);
    return refus;
  }
}

// Une autorisation ne sert qu'une fois : a appeler APRES l'enregistrement reussi.
export async function consommerAutorisations(ids: number[]) {
  if (ids.length === 0) return;
  try {
    const { data, error } = await supabaseServer
      .from(TABLE)
      .update({ statut: "utilisee", utilisee_le: new Date().toISOString() })
      .in("id", ids)
      .eq("statut", "autorisee")
      .select("id, demandeur, resume, message, decide_par");
    if (error) {
      console.error("Autorisations : impossible de marquer l'autorisation comme utilisee :", error.message);
      return;
    }
    for (const demande of (data ?? []) as Pick<Demande, "id" | "demandeur" | "resume" | "message" | "decide_par">[]) {
      await logAudit({
        utilisateur: demande.demandeur,
        module: MODULE_JOURNAL,
        action: "modification",
        cible: demande.resume,
        resume: `Saisie faite avec l'autorisation de ${demande.decide_par ?? "?"} : ${demande.resume}`,
        apres: { id: demande.id, blocage: demande.message },
      });
    }
  } catch (erreur) {
    console.error("Autorisations : impossible de marquer l'autorisation comme utilisee :", erreur);
  }
}

// Controle d'une saisie qui peut etre bloquee pour plusieurs raisons.
//  * Pour tout le monde : bloquer() refuse tout de suite, comme avant.
//  * Pour un compte qui peut demander : les raisons sont rassemblees, verifier() (AVANT toute ecriture) laisse passer si l'admin a
//    autorise, sinon refuse en notant la demande ; consommer() apres l'enregistrement.
export function controleSaisie(contexte: ContexteSaisie, refuser: (message: string) => never) {
  const demandeur = peutDemanderAutorisation(contexte.utilisateur);
  const blocages: Blocage[] = [];
  const utilisees: number[] = [];

  return {
    bloquer(type: string, message: string) {
      if (!demandeur) refuser(message);
      blocages.push({ type, message });
    },
    async verifier(quantite: number | null) {
      if (blocages.length === 0) return;
      const reponse = await chercherAutorisation(contexte, blocages, quantite);
      if (reponse.autorise) {
        utilisees.push(reponse.id);
        return;
      }
      const message = blocages.map((blocage) => blocage.message).join(" ");
      refuser(reponse.enregistre ? `${message}${AIDE_AUTORISATION}` : message);
    },
    async consommer() {
      await consommerAutorisations(utilisees);
    },
  };
}

export type ControleSaisie = ReturnType<typeof controleSaisie>;

// ---- Le panneau (app/_components/panneau-autorisations.tsx) ----

// Qui voit le panneau en tant que demandeur : les comptes de lib/autorisations-regles.ts, plus ceux qui ecrivent la date du camion
export async function peutRecevoirReponses(utilisateur: string) {
  return peutRecevoirAutorisations(utilisateur) || (await peutEcrireDispoCamion(utilisateur));
}

export async function lireDemandesAdmin(): Promise<Demande[]> {
  const { data, error } = await supabaseServer
    .from(TABLE)
    .select("*")
    .eq("statut", "demandee")
    .order("demande_le", { ascending: true })
    .limit(50);
  if (error) return [];
  const maintenant = Date.now();
  return ((data ?? []) as Demande[]).filter((demande) => estEncoreValable(demande, maintenant));
}

export async function lireDemandesDe(utilisateur: string): Promise<Demande[]> {
  const { data, error } = await supabaseServer
    .from(TABLE)
    .select("*")
    .eq("demandeur", utilisateur.trim().toLowerCase())
    .in("statut", STATUTS_EN_COURS)
    .order("id", { ascending: false })
    .limit(30);
  if (error) return [];
  const maintenant = Date.now();
  return ((data ?? []) as Demande[]).filter((demande) => estEncoreValable(demande, maintenant));
}

export type ResultatAction = { ok: boolean; message: string };
export type ResultatEnvoiDemande = ResultatAction & { demande?: { id: number; resume: string; motif: string | null } };

export async function envoyerDemande(id: number, utilisateur: string, motif: string): Promise<ResultatEnvoiDemande> {
  const { data, error } = await supabaseServer
    .from(TABLE)
    .update({
      statut: "demandee",
      demande_le: new Date().toISOString(),
      motif: motif.trim().slice(0, 300) || null,
      decide_par: null,
      decide_le: null,
    })
    .eq("id", id)
    .eq("demandeur", utilisateur.trim().toLowerCase())
    .in("statut", ["bloquee", "refusee"])
    .select("id, resume, message, motif");
  if (error) return { ok: false, message: error.message };
  const demande = ((data ?? []) as Pick<Demande, "id" | "resume" | "message" | "motif">[])[0];
  if (!demande) return { ok: false, message: "Cette demande n'est plus la. Refais ta saisie." };
  await logAudit({
    utilisateur,
    module: MODULE_JOURNAL,
    action: "creation",
    cible: demande.resume,
    resume: `Autorisation demandee : ${demande.resume}`,
    apres: { id: demande.id, blocage: demande.message, motif: demande.motif },
  });
  return { ok: true, message: "Demande envoyee.", demande: { id: demande.id, resume: demande.resume, motif: demande.motif } };
}

// Retirer sa propre demande / fermer un message (la ligne reste en base, marquee "annulee")
export async function annulerDemande(id: number, utilisateur: string): Promise<ResultatAction> {
  const { error } = await supabaseServer
    .from(TABLE)
    .update({ statut: "annulee" })
    .eq("id", id)
    .eq("demandeur", utilisateur.trim().toLowerCase())
    .in("statut", STATUTS_EN_COURS);
  return error ? { ok: false, message: error.message } : { ok: true, message: "Ferme." };
}

// Reponse de l'admin (le droit est verifie par l'appelant). Une demande deja traitee, retiree ou remplacee n'est pas touchee.
export async function repondreDemande(id: number, admin: string, accepter: boolean): Promise<ResultatAction> {
  const { data, error } = await supabaseServer
    .from(TABLE)
    .update({ statut: accepter ? "autorisee" : "refusee", decide_par: admin, decide_le: new Date().toISOString() })
    .eq("id", id)
    .eq("statut", "demandee")
    .select("id, demandeur, resume, message");
  if (error) return { ok: false, message: error.message };
  const demande = ((data ?? []) as Pick<Demande, "id" | "demandeur" | "resume" | "message">[])[0];
  if (!demande) return { ok: false, message: "Cette demande a deja ete traitee ou retiree." };
  await logAudit({
    utilisateur: admin,
    module: MODULE_JOURNAL,
    action: "modification",
    cible: demande.resume,
    resume: `Autorisation ${accepter ? "ACCORDEE" : "REFUSEE"} a ${demande.demandeur} : ${demande.resume}`,
    apres: { id: demande.id, blocage: demande.message },
  });
  return { ok: true, message: accepter ? "Autorise." : "Refuse." };
}
