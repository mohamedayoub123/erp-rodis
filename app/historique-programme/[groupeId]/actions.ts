"use server";

import { supabaseServer } from "@/lib/supabase-server";
import { canViewPageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { fluxDesCodes, type ReponseFlux } from "@/lib/flux-des-codes";
import { codesDesLignes } from "./codes";

// Flux complet des codes d'un PL, lance seulement quand on deplie le bloc "Flux" (voir flux-a-la-demande.tsx). Retourne un
// message au lieu de "throw" : Next.js efface le message d'une Error jetee depuis une Server Action en production.
export async function chargerFluxPlAction(groupeId: number): Promise<ReponseFlux> {
  try {
    const utilisateur = await getCurrentStockUser();
    if (!(await canViewPageUser(utilisateur, "historiqueProgramme"))) {
      return { ok: false, message: "Cet utilisateur ne peut pas voir cet historique." };
    }
    if (!Number.isInteger(groupeId) || groupeId <= 0) return { ok: false, message: "Programme invalide." };

    // Meme selection que la page : une ligne sans groupe_id forme son propre groupe
    const { data, error } = await supabaseServer
      .from("programme_lignes")
      .select("numero_lot")
      .or(`groupe_id.eq.${groupeId},and(groupe_id.is.null,id.eq.${groupeId})`)
      .order("id", { ascending: true });
    if (error) return { ok: false, message: error.message };

    return await fluxDesCodes(codesDesLignes((data ?? []) as { numero_lot: string | null }[]));
  } catch (erreur) {
    return { ok: false, message: erreur instanceof Error ? erreur.message : "Chargement du flux impossible." };
  }
}
