"use server";

import { supabaseServer } from "@/lib/supabase-server";
import { canViewPageUser, canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { moisPlanifieDisponible, SQL_MOIS_PLANIFIE } from "@/lib/mois-planifie-commande";
import { jourChoisiValide, lireQuantites, moisValide } from "@/lib/pdp-calcul";
import { calculerProposition } from "@/app/production/planification/donnees";
import { prochainJourDeTravail } from "@/lib/planification-calcul";
import { capaciteDuMois, dernierJourDuMois, type CapaciteDuMois } from "@/lib/capacite-mois";

type Resultat = { ok: true } | { ok: false; message: string };

// Les chaines ont-elles la capacite de faire ces quantites dans les journees du mois ? Meme calcul que "Lancer le programme", limite au mois.
// Renvoie ce qui ne tient pas : les commandes (a decaler au mois suivant) et le stock (a planifier le mois suivant).
export async function verifierCapaciteMoisAction(
  mois: string,
  quantites: string,
  premierJour: string
): Promise<{ ok: true; capacite: CapaciteDuMois } | { ok: false; message: string }> {
  const utilisateur = await getCurrentStockUser();
  if (!(await canViewPageUser(utilisateur, "productionPdp"))) return { ok: false, message: "Ce compte ne peut pas voir le PDP." };
  if (!moisValide(mois)) return { ok: false, message: "Mois invalide." };
  const voulus = lireQuantites(quantites);
  if (voulus.size === 0) return { ok: false, message: "Rien a fabriquer ce mois." };
  // Le premier jour est choisi par l'utilisateur dans le PDP : rien ne commence tout seul demain
  const demain = prochainJourDeTravail();
  const debut = jourChoisiValide(premierJour, `${mois}-01` > demain ? `${mois}-01` : demain, dernierJourDuMois(mois));
  if (!debut) return { ok: false, message: "Choisis d'abord le premier jour des PL, dans ce mois." };
  try {
    const proposition = await calculerProposition(debut, voulus, dernierJourDuMois(mois));
    return { ok: true, capacite: capaciteDuMois(proposition.nonPlanifies) };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Calcul impossible." };
  }
}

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
