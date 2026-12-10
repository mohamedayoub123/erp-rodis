"use server";

import { revalidatePath } from "next/cache";
import { getCurrentStockUser } from "@/lib/stock-auth";
import { cleValide, marquerLivre, peutLivrerDansLaListe, remettreDansLaListe, SQL_LISTE_CLIENTS_LIVRES } from "@/lib/liste-clients-livres";

// Bouton "Livrer" / "Remettre dans la liste" de la page Liste des clients. Reserve a David et aux admins (ayoub, mayoub), verifie ici cote serveur
// (le bouton cache ne suffit pas). Renvoie {ok, message} : Next.js efface le message d'une Error en production.
export async function livrerClientListeAction(cle: string, livre: boolean): Promise<{ ok: boolean; message: string }> {
  const utilisateur = await getCurrentStockUser();
  if (!utilisateur) return { ok: false, message: "Session fermee : recharge la page." };
  if (!peutLivrerDansLaListe(utilisateur)) return { ok: false, message: "Seuls David et les admins peuvent livrer une ligne de la liste." };
  if (!cleValide(cle)) return { ok: false, message: "Ligne invalide : recharge la page." };

  const resultat = livre === true ? await marquerLivre(cle, utilisateur) : await remettreDansLaListe(cle);
  if (!resultat.ok) {
    const tableAbsente = /liste_clients_livres|does not exist|schema cache/i.test(resultat.message);
    return {
      ok: false,
      message: tableAbsente ? `Pas encore active : le script ${SQL_LISTE_CLIENTS_LIVRES} doit d'abord etre lance dans Supabase.` : "Impossible d'enregistrer, recommence.",
    };
  }

  revalidatePath("/tableau-commandes/liste-clients");
  return { ok: true, message: livre === true ? "Livre : cette ligne part de la liste." : "Ligne remise dans la liste." };
}
