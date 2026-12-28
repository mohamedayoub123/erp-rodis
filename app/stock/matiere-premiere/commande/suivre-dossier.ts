// Ce qui suit un dossier quand ses numeros changent.

import { STATUT_DOSSIER_MP_OPTIONS } from "./constants";
import { supabaseServer } from "@/lib/supabase-server";

export type PaireDossier = { n4d: string | null; nErp: string | null };

// Apres le changement de dossier d'une reception DEJA ENTREE EN STOCK : le suivi du dossier doit suivre, sinon le nouveau dossier
// s'afficherait "Fabrication" (pas de ligne de statut) alors que du stock y est deja entre. Une reception met toujours son dossier a
// "Receptionne Rodis" (voir createReceptionMpAction) : meme regle ici. Si l'ancien dossier n'a plus aucun import, il est renomme en
// entier : il garde son statut, sa date prevue et ses conteneurs suivis au lieu de rester orphelins (un numero reutilise plus tard
// retomberait sinon sur un statut final verrouille).
export async function suivreDossierApresChangement(ancien: PaireDossier, nouveau: PaireDossier, ancienVide: boolean) {
  if (!nouveau.n4d && !nouveau.nErp) return;

  const statutFinal = STATUT_DOSSIER_MP_OPTIONS[STATUT_DOSSIER_MP_OPTIONS.length - 1];
  const ancienANumero = Boolean(ancien.n4d || ancien.nErp);

  async function trouverStatut(paire: PaireDossier) {
    let query = supabaseServer.from("dossiers_import_mp_statut").select("id, statut");
    query = paire.n4d ? query.eq("n_doss_4d", paire.n4d) : query.is("n_doss_4d", null);
    query = paire.nErp ? query.eq("n_doss_erp", paire.nErp) : query.is("n_doss_erp", null);
    const { data } = await query.maybeSingle();
    return data as { id: number; statut: string } | null;
  }

  const ligneNouveau = await trouverStatut(nouveau);
  const ligneAncien = ancienANumero ? await trouverStatut(ancien) : null;
  const maintenant = new Date().toISOString();

  if (ligneNouveau) {
    if (ligneNouveau.statut !== statutFinal) {
      const { error } = await supabaseServer
        .from("dossiers_import_mp_statut")
        .update({ statut: statutFinal, updated_at: maintenant })
        .eq("id", ligneNouveau.id);
      if (error) throw new Error(error.message);
    }
    if (ancienVide && ligneAncien) {
      await reprendreSaisies(ligneAncien.id, ligneNouveau.id);
      const { error } = await supabaseServer.from("dossiers_import_mp_statut").delete().eq("id", ligneAncien.id);
      if (error) throw new Error(error.message);
    }
  } else if (ancienVide && ligneAncien) {
    const { error } = await supabaseServer
      .from("dossiers_import_mp_statut")
      .update({ n_doss_4d: nouveau.n4d, n_doss_erp: nouveau.nErp, statut: statutFinal, updated_at: maintenant })
      .eq("id", ligneAncien.id);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabaseServer
      .from("dossiers_import_mp_statut")
      .insert([{ n_doss_4d: nouveau.n4d, n_doss_erp: nouveau.nErp, statut: statutFinal }]);
    if (error) throw new Error(error.message);
  }

  if (ancienVide && ancienANumero) {
    // Jamais bloquant : la table du Suivi conteneurs peut ne pas exister (SQL pas lance) ou avoir deja ce conteneur sur le nouveau dossier.
    let suiviQuery = supabaseServer
      .from("suivi_conteneurs_import")
      .update({ n_doss_4d: nouveau.n4d, n_doss_erp: nouveau.nErp });
    suiviQuery = ancien.n4d ? suiviQuery.eq("n_doss_4d", ancien.n4d) : suiviQuery.is("n_doss_4d", null);
    suiviQuery = ancien.nErp ? suiviQuery.eq("n_doss_erp", ancien.nErp) : suiviQuery.is("n_doss_erp", null);
    const { error: suiviError } = await suiviQuery;
    if (suiviError) console.error("Deplacement du suivi conteneurs echoue:", suiviError.message);
  }
}

// L'ancienne ligne de suivi va disparaitre : ce qui y a ete saisi a la main (mode de transport, ETD, ETA) passe au dossier d'arrivee
// quand il ne l'a pas. Colonne par colonne et jamais bloquant : une colonne peut ne pas exister (SQL pas lance).
async function reprendreSaisies(ancienneLigne: number, nouvelleLigne: number) {
  for (const colonne of ["mode_transport", "etd", "eta"]) {
    const { data } = await supabaseServer.from("dossiers_import_mp_statut").select(colonne).eq("id", ancienneLigne).maybeSingle();
    const valeur = (data as unknown as Record<string, string | null> | null)?.[colonne];
    if (!valeur) continue;
    const { error } = await supabaseServer
      .from("dossiers_import_mp_statut")
      .update({ [colonne]: valeur })
      .eq("id", nouvelleLigne)
      .is(colonne, null);
    if (error) console.error(`Reprise de la colonne ${colonne} echouee:`, error.message);
  }
}
