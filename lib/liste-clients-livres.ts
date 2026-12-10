import { supabaseServer } from "@/lib/supabase-server";
import { isAdminUser } from "@/lib/stock-auth";

// Bouton "Livrer" de la page Liste des clients (/tableau-commandes/liste-clients) : une ligne (un camion) livree part de la liste, mais sa commande reste
// dans le Tableau de commande (on ne touche jamais a la table commandes). La table est creee par scripts/sql/add_liste_clients_livres.sql : tant que ce SQL n'est
// pas execute, rien n'est lu ni ecrit et la liste marche comme avant.
export const SQL_LISTE_CLIENTS_LIVRES = "scripts/sql/add_liste_clients_livres.sql";

// Seuls ces comptes voient le bouton et peuvent l'utiliser (plus les admins ayoub et mayoub)
const COMPTES_QUI_LIVRENT = new Set(["david"]);

export function peutLivrerDansLaListe(username: string | null | undefined) {
  const nom = String(username ?? "").trim().toLowerCase();
  return !!nom && (isAdminUser(nom) || COMPTES_QUI_LIVRENT.has(nom));
}

// Une cle valide = celle d'une ligne de la liste (un camion = une commande) : "commande::" + numero de la commande
export function cleValide(cle: unknown): cle is string {
  return typeof cle === "string" && /^commande::[0-9]{1,12}$/.test(cle);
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

export async function marquerLivre(cle: string, utilisateur: string) {
  const { error } = await supabaseServer
    .from("liste_clients_livres")
    .upsert({ cle, livre_par: utilisateur.trim().toLowerCase(), livre_le: new Date().toISOString() }, { onConflict: "cle" });
  return error ? { ok: false as const, message: error.message } : { ok: true as const };
}

export async function remettreDansLaListe(cle: string) {
  const { error } = await supabaseServer.from("liste_clients_livres").delete().eq("cle", cle);
  return error ? { ok: false as const, message: error.message } : { ok: true as const };
}
