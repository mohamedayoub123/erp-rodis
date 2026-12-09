"use server";

import { supabaseServer } from "@/lib/supabase-server";
import { canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { moisPlanifieDisponible, SQL_MOIS_PLANIFIE } from "@/lib/mois-planifie-commande";
import { moisValide } from "@/lib/pdp-calcul";

type Resultat = { ok: true } | { ok: false; message: string };

// Choisit le mois pour lequel une commande est planifiee (null : plus de mois, elle compte dans le premier mois du PDP).
// Renvoie un message lisible au lieu de lever une exception : en production Next.js masque le texte des exceptions des Server Actions.
export async function changerMoisPlanifieAction(commandeId: number, mois: string | null): Promise<Resultat> {
  const utilisateur = await getCurrentStockUser();
  if (!(await canWritePageUser(utilisateur, "productionPdp"))) {
    return { ok: false, message: "Ce compte ne peut pas modifier le PDP." };
  }
  if (!Number.isInteger(commandeId) || commandeId <= 0) return { ok: false, message: "Commande invalide." };
  if (mois !== null && !moisValide(mois)) return { ok: false, message: "Mois invalide." };
  if (!(await moisPlanifieDisponible())) {
    return { ok: false, message: `Le mois planifie n'est pas encore active : le SQL ${SQL_MOIS_PLANIFIE} doit d'abord etre execute dans Supabase.` };
  }

  const { error } = await supabaseServer.from("commandes").update({ mois_planifie: mois }).eq("id", commandeId);
  if (error) return { ok: false, message: error.message };

  // Pas de revalidatePath : l'ecran se met a jour tout seul, et recharger la page relancerait tout le calcul (une vingtaine de secondes)
  return { ok: true };
}
