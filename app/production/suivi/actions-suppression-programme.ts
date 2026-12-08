"use server";

// Tableau de bord : la corbeille d'une ligne de programme.

import { getCurrentStockUser, canDeletePageUser } from "@/lib/stock-auth";
import { supabaseServer } from "@/lib/supabase-server";
import { codesDeLaLigne, supprimerUnCodeDeLaLigne } from "./supprimer-code-de-ligne";
import { preparerSuppression } from "@/lib/regrouper-codes";
import { supprimerToutesTracesProductionPourLigne } from "../suivi-production/supprimer-traces";
import { logAudit } from "@/lib/audit-log";
import { revalidateSuiviPages } from "./rafraichir";

// Supprime TOUT le programme (la ligne entiere - tous ses codes, toutes
// les etapes deja saisies : Fabrication, Conditionnement, Emballage,
// Rapports, marqueurs Besoin valide, et leurs ecritures comptables)
// directement depuis le Dashboard, pour corriger une erreur de saisie sans
// devoir aller nettoyer chaque etape a la main depuis Suivi Production
// d'abord - demande explicite : une seule suppression doit tout effacer
// d'un coup. Meme suppression que deleteProgrammeLigneRapportAction
// (Rapport Ecarts), gardee separee pour sa propre permission
// (productionSuiviDashboard) plutot que d'emprunter celle d'un autre
// rapport. Retourne { ok:false, message } au lieu de "throw" - Next reduit
// le message d'un throw depuis une Server Action au texte generique en
// production, meme attrape cote client.
export async function deleteProgrammeLigneDashboardAction(
  formData: FormData
): Promise<{ ok: boolean; message?: string }> {
  const currentUser = await getCurrentStockUser();

  if (!(await canDeletePageUser(currentUser, "productionSuiviDashboard"))) {
    return { ok: false, message: "Cet utilisateur ne peut pas supprimer ce programme." };
  }

  const ligneId = Number(String(formData.get("ligne_id") || "0"));

  if (!ligneId) {
    return { ok: false, message: "Ligne invalide." };
  }

  const { data: ligneAvant, error: fetchError } = await supabaseServer
    .from("programme_lignes")
    .select("*")
    .eq("id", ligneId)
    .maybeSingle();

  if (fetchError) {
    return { ok: false, message: fetchError.message };
  }

  // Une ligne qui porte plusieurs codes : on n'efface QUE le code de la ligne cliquee et ses saisies, jamais les autres codes de la ligne
  // (cas reel du 25-11 : la corbeille d'AB1209V a fait disparaitre AB1208V, qui etait sur la meme ligne). Un seul code : la ligne entiere
  // part, comme avant.
  const codeClique = String(formData.get("code") || "").trim();
  if (codeClique && ligneAvant) {
    const ligneBrute = ligneAvant as Record<string, unknown>;
    const codesLigne = codesDeLaLigne(ligneBrute);
    // Page pas a jour : le code clique n'est plus sur la ligne -> on ne supprime RIEN (surtout pas toute la ligne par defaut)
    if (codesLigne.length > 0 && !codesLigne.includes(codeClique)) {
      return {
        ok: false,
        message: `Le code ${codeClique} n'est plus sur cette ligne (la page n'est peut-etre pas a jour) : rien n'a ete supprime. Recharge la page.`,
      };
    }
    if (codesLigne.length > 1) {
      return supprimerUnCodeDeLaLigne(ligneBrute, codeClique, currentUser);
    }
  }

  const ajusterRegroupement = ligneAvant
    ? await preparerSuppression(
        { id: ligneId, groupe_id: (ligneAvant as { groupe_id: number | null }).groupe_id },
        codesDeLaLigne(ligneAvant as Record<string, unknown>),
        currentUser
      )
    : null;

  const { error: cleanupError } = await supprimerToutesTracesProductionPourLigne(ligneId, currentUser);
  if (cleanupError) {
    return { ok: false, message: cleanupError };
  }

  const { error } = await supabaseServer.from("programme_lignes").delete().eq("id", ligneId);

  if (error) {
    return { ok: false, message: error.message };
  }
  await ajusterRegroupement?.();

  if (ligneAvant) {
    await logAudit({
      utilisateur: currentUser,
      module: "ProgrammeLignes",
      action: "suppression",
      cible: (ligneAvant as { produit?: string }).produit || `#${ligneId}`,
      resume: `Ligne ${(ligneAvant as { produit?: string }).produit || `#${ligneId}`} supprimee depuis le Dashboard`,
      avant: { lignes: [ligneAvant] },
    });
  }

  revalidateSuiviPages();
  return { ok: true };
}
