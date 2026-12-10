import { generateVAPIDKeys, sendNotification } from "web-push";
import { supabaseServer } from "@/lib/supabase-server";
import { isAdminUser } from "@/lib/stock-auth";

// Notifications sur le telephone (Web Push) : une demande d'autorisation arrive chez les comptes admin avec le son du telephone, meme
// quand l'ERP n'est pas ouvert. Tables push_abonnements (un appareil = une ligne) et push_cles (cles d'envoi VAPID, une seule ligne),
// script scripts/sql/add_push_abonnements.sql. Le message part chiffre : le service de notification (Google, Apple, Microsoft...) ne
// le lit pas.
// Regle de surete : une erreur ici (table pas encore creee, telephone injoignable...) ne bloque jamais l'action de l'utilisateur.

const TABLE_ABONNEMENTS = "push_abonnements";
const TABLE_CLES = "push_cles";
// Une demande reste utile quelques heures : un telephone eteint la recoit a l'allumage, mais pas le lendemain
const DUREE_DE_VIE_S = 6 * 60 * 60;
const DELAI_ENVOI_MS = 8000;

export type PushMessage = {
  titre: string;
  corps: string;
  // Page ouverte au clic (par defaut l'accueil ; "/?demande=12" ouvre la demande 12 en ecran plein : le panneau des autorisations est sur toutes les pages)
  url?: string;
  // Meme tag = la notification est remplacee (et sonne de nouveau) au lieu de s'empiler
  tag?: string;
};

export type AbonnementRecu = { endpoint: string; keys: { p256dh: string; auth: string } };
export type LigneAbonnement = { id: number; utilisateur: string; endpoint: string; p256dh: string; auth: string };
export type Cles = { publique: string; privee: string };
export type BilanEnvoi = { envoyes: number; echecs: number; ids_envoyes: number[]; ids_expires: number[] };

// Seuls les vrais services de notification des navigateurs : l'adresse est contactee par le serveur, elle ne doit jamais pointer ailleurs
const SERVICES_DE_NOTIFICATION = ["fcm.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com"];

export function endpointAutorise(endpoint: string): boolean {
  try {
    const adresse = new URL(endpoint);
    if (adresse.protocol !== "https:" || adresse.port) return false;
    return SERVICES_DE_NOTIFICATION.some((service) => adresse.hostname === service || adresse.hostname.endsWith(`.${service}`));
  } catch {
    return false;
  }
}

// Lecture et verification de ce que le navigateur envoie. null = abonnement refuse.
export function abonnementValide(brut: unknown): AbonnementRecu | null {
  if (!brut || typeof brut !== "object") return null;
  const { endpoint, keys } = brut as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof endpoint !== "string" || endpoint.length > 1000 || !endpointAutorise(endpoint)) return null;
  const p256dh = keys?.p256dh;
  const auth = keys?.auth;
  const cle = /^[A-Za-z0-9_-]{16,200}$/;
  if (typeof p256dh !== "string" || typeof auth !== "string" || !cle.test(p256dh) || !cle.test(auth)) return null;
  return { endpoint, keys: { p256dh, auth } };
}

// Adresse du site pour les services de notification (champ "sujet" des cles VAPID), jamais une adresse e-mail de l'utilisateur
function sujetVapid() {
  const domaine = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return `https://${domaine || "erp-rodis.vercel.app"}`;
}

// Les cles d'envoi. Creees automatiquement la premiere fois (et gardees en base : les changer obligerait chaque telephone a se
// reabonner). null = tables pas encore creees (script SQL pas lance) ou lecture impossible.
export async function lireCles(creer = true): Promise<Cles | null> {
  const lire = async () => {
    const { data, error } = await supabaseServer.from(TABLE_CLES).select("cle_publique, cle_privee").eq("id", 1).maybeSingle();
    if (error) throw new Error(error.message);
    const ligne = data as { cle_publique: string; cle_privee: string } | null;
    return ligne ? { publique: ligne.cle_publique, privee: ligne.cle_privee } : null;
  };
  try {
    const existantes = await lire();
    if (existantes || !creer) return existantes;
    const neuves = generateVAPIDKeys();
    // Deux ouvertures en meme temps : la premiere ligne gagne, l'autre est ignoree puis relue
    const { error } = await supabaseServer
      .from(TABLE_CLES)
      .upsert({ id: 1, cle_publique: neuves.publicKey, cle_privee: neuves.privateKey }, { onConflict: "id", ignoreDuplicates: true });
    if (error) throw new Error(error.message);
    return await lire();
  } catch (erreur) {
    console.error("Notifications : cles d'envoi indisponibles :", erreur);
    return null;
  }
}

function texteCourt(texte: string, max: number) {
  return texte.length > max ? `${texte.slice(0, max - 1)}…` : texte;
}

// Envoie le message a ces abonnements (sans toucher a la base). Un abonnement que le service refuse definitivement (appareil desinstalle,
// autorisation retiree : 404 / 410) est rendu dans ids_expires pour etre supprime.
export async function envoyerAuxAbonnements(abonnements: LigneAbonnement[], cles: Cles, message: PushMessage): Promise<BilanEnvoi> {
  const charge = JSON.stringify({
    titre: texteCourt(message.titre, 120),
    corps: texteCourt(message.corps, 400),
    url: message.url ?? "/",
    tag: message.tag ?? "erp-rodis",
  });
  const bilan: BilanEnvoi = { envoyes: 0, echecs: 0, ids_envoyes: [], ids_expires: [] };
  await Promise.all(
    abonnements.map(async (abonnement) => {
      try {
        await sendNotification({ endpoint: abonnement.endpoint, keys: { p256dh: abonnement.p256dh, auth: abonnement.auth } }, charge, {
          vapidDetails: { subject: sujetVapid(), publicKey: cles.publique, privateKey: cles.privee },
          TTL: DUREE_DE_VIE_S,
          urgency: "high",
          timeout: DELAI_ENVOI_MS,
        });
        bilan.envoyes += 1;
        bilan.ids_envoyes.push(abonnement.id);
      } catch (erreur) {
        const statut = (erreur as { statusCode?: number }).statusCode;
        if (statut === 404 || statut === 410) bilan.ids_expires.push(abonnement.id);
        else {
          bilan.echecs += 1;
          console.error("Notifications : envoi impossible :", statut ?? "", erreur instanceof Error ? erreur.message : erreur);
        }
      }
    })
  );
  return bilan;
}

async function lireAbonnements(utilisateur?: string): Promise<LigneAbonnement[]> {
  let requete = supabaseServer.from(TABLE_ABONNEMENTS).select("id, utilisateur, endpoint, p256dh, auth");
  if (utilisateur) requete = requete.eq("utilisateur", utilisateur.trim().toLowerCase());
  const { data, error } = await requete.order("id", { ascending: true }).limit(200);
  if (error) throw new Error(error.message);
  return (data ?? []) as LigneAbonnement[];
}

async function envoyerEtNettoyer(abonnements: LigneAbonnement[], message: PushMessage): Promise<BilanEnvoi | null> {
  if (abonnements.length === 0) return null;
  const cles = await lireCles(false);
  if (!cles) return null;
  const bilan = await envoyerAuxAbonnements(abonnements, cles, message);
  if (bilan.ids_expires.length > 0) await supabaseServer.from(TABLE_ABONNEMENTS).delete().in("id", bilan.ids_expires);
  if (bilan.ids_envoyes.length > 0) {
    await supabaseServer.from(TABLE_ABONNEMENTS).update({ dernier_envoi: new Date().toISOString() }).in("id", bilan.ids_envoyes);
  }
  return bilan;
}

// Tous les telephones des comptes admin
export async function notifierAdmins(message: PushMessage): Promise<BilanEnvoi | null> {
  try {
    const abonnements = (await lireAbonnements()).filter((ligne) => isAdminUser(ligne.utilisateur));
    return await envoyerEtNettoyer(abonnements, message);
  } catch (erreur) {
    console.error("Notifications : admins injoignables :", erreur);
    return null;
  }
}

// Les telephones d'un seul compte (bouton "Envoyer un test")
export async function notifierUtilisateur(utilisateur: string, message: PushMessage): Promise<BilanEnvoi | null> {
  try {
    return await envoyerEtNettoyer(await lireAbonnements(utilisateur), message);
  } catch (erreur) {
    console.error("Notifications : envoi de test impossible :", erreur);
    return null;
  }
}

export async function enregistrerAbonnement(utilisateur: string, abonnement: AbonnementRecu, appareil: string | null) {
  const { error } = await supabaseServer.from(TABLE_ABONNEMENTS).upsert(
    {
      utilisateur: utilisateur.trim().toLowerCase(),
      endpoint: abonnement.endpoint,
      p256dh: abonnement.keys.p256dh,
      auth: abonnement.keys.auth,
      appareil: appareil ? texteCourt(appareil, 120) : null,
    },
    { onConflict: "endpoint" }
  );
  return error ? { ok: false as const, message: error.message } : { ok: true as const };
}

export async function supprimerAbonnement(utilisateur: string, endpoint: string) {
  const { error } = await supabaseServer
    .from(TABLE_ABONNEMENTS)
    .delete()
    .eq("endpoint", endpoint)
    .eq("utilisateur", utilisateur.trim().toLowerCase());
  return error ? { ok: false as const, message: error.message } : { ok: true as const };
}

export type DemandeAutorisationEnvoyee = { id: number; demandeur: string; resume: string; motif: string | null };

// Une demande d'autorisation vient d'etre envoyee : les admins la recoivent sur leur telephone
export async function notifierDemandeAutorisation(demande: DemandeAutorisationEnvoyee) {
  const motif = demande.motif?.trim();
  return notifierAdmins({
    titre: `Demande d'autorisation : ${demande.demandeur}`,
    corps: motif ? `${demande.resume}\nSon explication : ${motif}` : demande.resume,
    tag: `autorisation-${demande.id}`,
    // Au clic, l'ERP ouvre cette demande en ecran plein (Autoriser / Refuser)
    url: `/?demande=${demande.id}`,
  });
}
