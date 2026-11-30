"use server";

import { revalidatePath } from "next/cache";
import { getCurrentStockUser, isAdminUser } from "@/lib/stock-auth";
import { logAudit } from "@/lib/audit-log";
import { lireContexteQuantite, modifierQuantiteVrac } from "@/lib/quantite-vrac";
import type { DemandeQuantite, ProduitDuCode } from "@/lib/quantite-vrac-shared";
import { viderCacheDashboard } from "./dashboard-data";

// Dashboard > Fabrication : changer le vrac prevu d'un code, les cartons suivent (voir lib/quantite-vrac.ts). Reserve aux admins. Renvoie
// {ok, message} : Next.js efface le message d'une Error jetee depuis une Server Action en production.
export type ContexteAffiche =
  | { ok: true; code: string; ligne: ProduitDuCode; autres: ProduitDuCode[]; bloques: Record<number, string> }
  | { ok: false; message: string };

const REFUS = "Seul un administrateur peut changer une quantite.";

export async function lireQuantiteVracAction(ligneId: number, code: string): Promise<ContexteAffiche> {
  try {
    if (!isAdminUser(await getCurrentStockUser())) return { ok: false, message: REFUS };
    if (!Number.isInteger(ligneId) || ligneId <= 0 || typeof code !== "string") return { ok: false, message: "Ligne ou code invalide." };
    const contexte = await lireContexteQuantite(ligneId, code);
    if (!contexte.ok) return contexte;
    return { ok: true, code: contexte.code, ligne: contexte.ligne, autres: contexte.autres, bloques: contexte.bloques };
  } catch (erreur) {
    return { ok: false, message: erreur instanceof Error ? erreur.message : "Lecture impossible." };
  }
}

export async function modifierQuantiteVracAction(
  ligneId: number,
  code: string,
  demande: DemandeQuantite,
  attendu: Record<number, { vrac: number | null; cartons: number | null }>
): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  try {
    const utilisateur = await getCurrentStockUser();
    if (!isAdminUser(utilisateur)) return { ok: false, message: REFUS };
    if (!Number.isInteger(ligneId) || ligneId <= 0 || typeof code !== "string" || !demande || !attendu) {
      return { ok: false, message: "Ligne ou code invalide." };
    }

    const resultat = await modifierQuantiteVrac(ligneId, code, demande, attendu);
    if (!resultat.ok) return resultat;

    if (resultat.changements.length > 0) {
      await logAudit({
        utilisateur,
        module: "ProgrammeLignes",
        action: "modification",
        cible: resultat.code,
        resume: `Quantite changee (ligne ${ligneId}) : ${resultat.message}`,
        avant: resultat.changements.map((c) => c.avant),
        apres: resultat.changements.map((c) => c.apres),
      });
      viderCacheDashboard();
      revalidatePath("/production/suivi/dashboard");
      revalidatePath("/production/suivi-production");
      revalidatePath("/historique-programme-dispatcher");
    }
    const avertissement = resultat.avertissements.length > 0 ? ` (attention : ${resultat.avertissements.join(" ; ")})` : "";
    return { ok: true, message: resultat.message + avertissement };
  } catch (erreur) {
    return { ok: false, message: erreur instanceof Error ? erreur.message : "Modification impossible." };
  }
}
