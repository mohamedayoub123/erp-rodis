// Marquer un code « termine » a une etape : droits, controle de l'ecart de cartons, message en cas de refus.

import type { CodeTermineStage } from "./dashboard/dashboard-data";
import { getCurrentStockUser, canWritePageUser, getDashboardProductionUser, isAdminUser } from "@/lib/stock-auth";
import { supabaseServer } from "@/lib/supabase-server";
import { revalidateSuiviPages } from "./rafraichir";
import { redirect } from "next/navigation";
import { lireQuantitesParCode, type LigneQuantites, SEUIL_FIN_PROGRAMME_CARTONS } from "./dashboard/quantites-fin-programme";
import { controleSaisie } from "@/lib/autorisations";

// Insere le code precis dans production_code_termine plutot que de mettre a
// jour un flag ligne entiere - une ligne decoupee en plusieurs codes (voir
// numero_lot_detail) doit pouvoir terminer UN SEUL de ses codes sans cacher
// les autres du Dashboard (bug corrige : Terminer un code y cachait avant
// tous les codes freres, puisque le flag etait au niveau de la ligne).
// Retourne l'id de la ligne production_code_termine (utilise par
// validerBatchAction pour y rattacher les reservations MP).
export async function markCodeTermine(formData: FormData, stage: CodeTermineStage): Promise<number> {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "productionSuiviDashboard"))) {
    throw new Error("Cet utilisateur ne peut pas modifier le suivi production.");
  }
  // Case "Boutons Fin programme" de Admin > permissions de l'utilisateur (Dashboard Production > ce que la personne voit)
  if (!(await getDashboardProductionUser(currentUser)).finProgramme) {
    throw new Error("Cet utilisateur ne peut pas faire de Fin programme.");
  }

  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const code = String(formData.get("code") || "").trim();
  const numeroLot = String(formData.get("numero_lot") || "").trim() || null;

  if (!ligneId || !code) {
    throw new Error("Ligne ou code invalide.");
  }

  const { data, error } = await supabaseServer
    .from("production_code_termine")
    .upsert(
      [{ programme_ligne_id: ligneId, code, stage, numero_lot: numeroLot, utilisateur: currentUser }],
      { onConflict: "programme_ligne_id,code,stage" }
    )
    .select("id")
    .single();

  if (error) {
    throw new Error(error.message);
  }

  revalidateSuiviPages();
  return (data as { id: number }).id;
}

// Meme regle que partout ailleurs (formulaire natif <form action>, jamais
// de catch cote client possible) : un throw depuis une Server Action voit
// son message efface en production par Next.js (page d'erreur generique
// "Une erreur s'est produite", digest illisible) - bug reel confirme : un
// "Fin programme" qui echoue (ex: permission manquante sur cet utilisateur
// precis) plantait sans aucune explication, laissant croire au clic que le
// code redevenait "pas termine" ("je fais terminer mais ca revient") alors
// qu'il n'avait en fait jamais ete enregistre. Capture ici et redirige
// avec le vrai message en avertissement plutot que de laisser planter.
export async function withAvertissementRedirect(action: () => Promise<void>) {
  try {
    await action();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erreur pendant l'operation.";
    redirect(`/production/suivi/dashboard?avertissement=${encodeURIComponent(message)}`);
  }
}

// Fin programme independante par colonne du Dashboard : fermer Fabrication
// ne ferme plus Conditionnement/Emballage (et inversement) - chaque etape a
// son propre flag "termine". Ne touche plus la reservation MP restante ici
// (voir commentaire sur releaseRemainingMpReserve) : elle reste visible sur
// /production/retours-conditionnement jusqu'a ce que l'utilisateur y cree
// le retour, qui la remet a 0 a ce moment-la seulement.
// Plus de SEUIL_FIN_PROGRAMME_CARTONS cartons d'ecart entre le prevu et le fait : seul un admin peut terminer le code a la main
// (ecart inconnu = prevu non renseigne : pas de blocage, rien a comparer). Un compte qui peut demander une autorisation passe si
// l'admin a dit oui ; renvoie alors le controle a "consommer" apres l'enregistrement.
export async function verifierEcartFinProgrammeCartons(formData: FormData) {
  const currentUser = await getCurrentStockUser();
  if (isAdminUser(currentUser)) return null;
  // Case "Fin programme SANS limite" cochee pour cette personne dans Admin > permissions
  if ((await getDashboardProductionUser(currentUser)).finProgrammeSansLimite) return null;

  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const code = String(formData.get("code") || "").trim();
  if (!ligneId || !code) return null;

  const { data } = await supabaseServer
    .from("programme_lignes")
    .select("id, numero_lot, numero_lot_detail, vrac_a_fabriquer, qt_carton")
    .eq("id", ligneId)
    .maybeSingle();
  if (!data) return null;

  const quantite = (await lireQuantitesParCode("carton", [data as LigneQuantites])).get(`${ligneId}::${code}`);
  if (!quantite || quantite.prevu === null) return null;

  const ecart = quantite.prevu - quantite.fait;
  if (Math.abs(ecart) <= SEUIL_FIN_PROGRAMME_CARTONS) return null;

  const arrondi = (valeur: number) => Math.round(valeur * 100) / 100;
  const controle = controleSaisie(
    {
      utilisateur: currentUser,
      etape: "fin_programme",
      code,
      ligneId,
      precision: String(ligneId),
      titre: "Fin programme Conditionnement",
      url: "/production/suivi/dashboard",
    },
    (message) => {
      throw new Error(message);
    }
  );
  controle.bloquer(
    "fin_programme",
    `Fin programme impossible pour ${code} : ecart de ${arrondi(Math.abs(ecart))} cartons (prevu ${arrondi(quantite.prevu)}, fait ${arrondi(quantite.fait)}), ` +
      `plus de ${SEUIL_FIN_PROGRAMME_CARTONS} cartons. Seul Mayoub peut terminer ce code a la main.`
  );
  await controle.verifier(null);
  return controle;
}
