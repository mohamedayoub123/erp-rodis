import { supabaseServer } from "@/lib/supabase-server";
import { canWritePageUser, isAdminUser } from "@/lib/stock-auth";

// Boutons de la page Liste des clients (/tableau-commandes/liste-clients) : "Livrer" et la case "Chargement aujourd'hui". Une ligne (un camion) livree, ou
// dont le chargement date d'un jour passe, part de la liste, mais sa commande reste dans le Tableau de commande (on ne touche jamais a la table commandes).
// Les tables sont creees par scripts/sql/add_liste_clients_livres.sql et scripts/sql/add_liste_clients_chargements.sql : tant qu'un SQL n'est pas execute,
// rien n'est lu ni ecrit pour cette fonction et la liste marche comme avant.
export const SQL_LISTE_CLIENTS_LIVRES = "scripts/sql/add_liste_clients_livres.sql";
export const SQL_LISTE_CLIENTS_CHARGEMENTS = "scripts/sql/add_liste_clients_chargements.sql";

// Seuls ces comptes voient les boutons et peuvent les utiliser (plus les admins ayoub et mayoub)
const COMPTES_QUI_LIVRENT = new Set(["david"]);

export function peutLivrerDansLaListe(username: string | null | undefined) {
  const nom = String(username ?? "").trim().toLowerCase();
  return !!nom && (isAdminUser(nom) || COMPTES_QUI_LIVRENT.has(nom));
}

// La date "Planification chargement" : un seul compte
export function peutEcrirePlanification(username: string | null | undefined) {
  return String(username ?? "").trim().toLowerCase() === "mayoub";
}

// La date "Disponibilite camion" : seulement les comptes a qui "Modifier" est coche dans Admin sur la page Liste des clients. Les admins ne
// l'ecrivent pas : ils autorisent seulement a changer une date deja ecrite.
export async function peutEcrireDispoCamion(username: string | null | undefined) {
  return !isAdminUser(username) && (await canWritePageUser(username, "tableauCommandesListeClients"));
}

// Une cle valide = celle d'une ligne de la liste (un camion = une commande) : "commande::" + numero de la commande
export function cleValide(cle: unknown): cle is string {
  return typeof cle === "string" && /^commande::[0-9]{1,12}$/.test(cle);
}

// Jour d'aujourd'hui "AAAA-MM-JJ" : le Togo est a UTC+0 toute l'annee (voir lib/heure-togo.ts), donc la date UTC du serveur est celle du Togo.
export function aujourdhuiTogo(maintenant: Date = new Date()) {
  return maintenant.toISOString().slice(0, 10);
}

const PAGE = 1000;

// Cles des clients livres ; disponible = false tant que la table n'existe pas (SQL pas execute) ou si la lecture echoue
export async function lireClesLivrees(): Promise<{ cles: Set<string>; disponible: boolean }> {
  const cles = new Set<string>();
  for (let debut = 0; ; debut += PAGE) {
    const { data, error } = await supabaseServer
      .from("liste_clients_livres")
      .select("cle")
      .order("cle", { ascending: true })
      .range(debut, debut + PAGE - 1);
    if (error) return { cles: new Set(), disponible: false };

    const lot = (data as { cle: string }[] | null) ?? [];
    for (const ligne of lot) cles.add(ligne.cle);
    if (lot.length < PAGE) break;
  }
  return { cles, disponible: true };
}

// Jour de chargement de chaque ligne cochee ("AAAA-MM-JJ") ; disponible = false tant que la table n'existe pas ou si la lecture echoue
export async function lireChargements(): Promise<{ jours: Map<string, string>; disponible: boolean }> {
  const jours = new Map<string, string>();
  for (let debut = 0; ; debut += PAGE) {
    const { data, error } = await supabaseServer
      .from("liste_clients_chargements")
      .select("cle, charge_le")
      .order("cle", { ascending: true })
      .range(debut, debut + PAGE - 1);
    if (error) return { jours: new Map(), disponible: false };

    const lot = (data as { cle: string; charge_le: string }[] | null) ?? [];
    for (const ligne of lot) jours.set(ligne.cle, String(ligne.charge_le).slice(0, 10));
    if (lot.length < PAGE) break;
  }
  return { jours, disponible: true };
}

export async function marquerLivre(cle: string, utilisateur: string) {
  const { error } = await supabaseServer
    .from("liste_clients_livres")
    .upsert({ cle, livre_par: utilisateur.trim().toLowerCase(), livre_le: new Date().toISOString() }, { onConflict: "cle" });
  return error ? { ok: false as const, message: error.message } : { ok: true as const };
}

// Remet la ligne dans la liste : efface sa marque "livre" ET son chargement (une ligne partie toute seule le lendemain revient aussi)
export async function remettreDansLaListe(cle: string) {
  const { error } = await supabaseServer.from("liste_clients_livres").delete().eq("cle", cle);
  if (error) return { ok: false as const, message: error.message };
  // Table des chargements pas encore creee : rien a effacer, ce n'est pas une erreur
  await supabaseServer.from("liste_clients_chargements").delete().eq("cle", cle);
  return { ok: true as const };
}

export async function marquerChargement(cle: string, utilisateur: string, jour: string) {
  const { error } = await supabaseServer
    .from("liste_clients_chargements")
    .upsert({ cle, charge_le: jour, charge_par: utilisateur.trim().toLowerCase() }, { onConflict: "cle" });
  return error ? { ok: false as const, message: error.message } : { ok: true as const };
}

export async function retirerChargement(cle: string) {
  const { error } = await supabaseServer.from("liste_clients_chargements").delete().eq("cle", cle);
  return error ? { ok: false as const, message: error.message } : { ok: true as const };
}
