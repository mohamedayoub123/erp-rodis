"use server";

import { supabaseServer } from "@/lib/supabase-server";
import { canViewPageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { fluxDesCodes, type ReponseFlux } from "@/lib/flux-des-codes";

// Flux complet (matiere premiere, production, produit fini) des codes d'une PD. Calcul lourd (plusieurs secondes) : la page de la PD ne
// le lance PAS a l'ouverture, seulement quand on deplie le bloc "Flux" (voir flux-a-la-demande.tsx). Retourne un message au lieu de
// "throw" : Next.js efface le message d'une Error jetee depuis une Server Action en production.
export async function chargerFluxPdAction(groupeId: number): Promise<ReponseFlux> {
  try {
    const utilisateur = await getCurrentStockUser();
    if (!(await canViewPageUser(utilisateur, "historiqueProgrammeDispatcher"))) {
      return { ok: false, message: "Cet utilisateur ne peut pas voir cet historique." };
    }
    if (!Number.isInteger(groupeId) || groupeId <= 0) return { ok: false, message: "Programme invalide." };

    const { data, error } = await supabaseServer.from("programme_dispatcher_history").select("code").eq("groupe_id", groupeId);
    if (error) return { ok: false, message: error.message };

    const codes = [...new Set(((data ?? []) as { code: string | null }[]).map((ligne) => (ligne.code || "").trim()).filter(Boolean))];
    return await fluxDesCodes(codes);
  } catch (erreur) {
    return { ok: false, message: erreur instanceof Error ? erreur.message : "Chargement du flux impossible." };
  }
}
