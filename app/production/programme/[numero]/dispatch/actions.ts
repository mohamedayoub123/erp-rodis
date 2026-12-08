"use server";

import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase-server";
import { canDeletePageUser, canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { applyPendingArticleCodeUpdates } from "@/lib/codes-article-en-attente";
import { archiverPd } from "@/lib/archiver-pd";
import { logAudit } from "@/lib/audit-log";
import { regrouperApresEcriture } from "@/lib/regrouper-codes";

// Le groupe_id est desormais un vrai groupe_id programme_lignes (positif,
// voir syncProgrammeLignesMirror dans app/production/programme/actions.ts),
// pas une formule fixe - retrouve ici via source_numero_programme, le lien
// stable pose au Dispatch. Retourne null si ce programme n'a jamais ete
// dispatche.
async function resolveGroupeId(numeroProgramme: number): Promise<number | null> {
  const { data, error } = await supabaseServer
    .from("programme_lignes")
    .select("groupe_id")
    .eq("source_numero_programme", numeroProgramme)
    .not("groupe_id", "is", null)
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return (data as { groupe_id: number } | null)?.groupe_id ?? null;
}

// Confirme les lignes de dispatch de ce programme, filtre par groupe_id -
// cette page ne montre QUE les lignes de dispatch de ce programme (MB)
// precis, jamais melangees aux autres chaines/zones reelles. La confirmation
// confirme_production=true sur programme_lignes (meme groupe_id) est ce qui
// rend ce programme visible sur Dashboard/Calendrier Production - exactement
// comme le Save de Ravitailleur par ligne le fait pour Programme par ligne.
export async function saveProgrammeDispatchByGroupAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "programme"))) {
    throw new Error("Cet utilisateur ne peut pas enregistrer.");
  }

  const numeroProgramme = Number(formData.get("numero_programme") || "0");
  if (!numeroProgramme) {
    throw new Error("Programme invalide.");
  }
  const groupeId = await resolveGroupeId(numeroProgramme);
  if (!groupeId) {
    throw new Error("Rien a enregistrer pour ce programme.");
  }

  const { data: currentRows, error: fetchError } = await supabaseServer
    .from("programme_dispatcher_lignes")
    .select("zone, article_id, date_jour, chaine, produit, code, qt_carton, qt_vrac, groupe_id")
    .eq("groupe_id", groupeId);

  if (fetchError) {
    throw new Error(fetchError.message);
  }

  const rows = (currentRows ?? []).map((row) => ({ ...row, cree_par: currentUser }));

  if (rows.length === 0) {
    throw new Error("Rien a enregistrer pour ce programme.");
  }

  const { groupeId: historyGroupeId, code: generatedCode } = await archiverPd(rows);

  // Confirme les lignes miroir programme_lignes de ce groupe pour le
  // Dashboard/Calendrier Production - sans ca, un programme (MB) reste
  // invisible partout meme apres ce Save (voir syncProgrammeLignesMirror,
  // app/production/programme/actions.ts).
  const { error: confirmError } = await supabaseServer
    .from("programme_lignes")
    .update({ confirme_production: true })
    .eq("groupe_id", groupeId);

  if (confirmError) {
    throw new Error(confirmError.message);
  }

  await applyPendingArticleCodeUpdates([groupeId]);
  // Un meme code sur plusieurs lignes = un seul ordre de fabrication (voir lib/regrouper-codes.ts)
  await regrouperApresEcriture([groupeId], currentUser);

  revalidatePath(`/production/programme/${numeroProgramme}/dispatch`);
  revalidatePath("/historique-programme-dispatcher");
  revalidatePath("/production/suivi/dashboard");
  revalidatePath("/production/suivi/calendrier");
  revalidatePath("/articles/produit-fini");

  return { ok: true, code: generatedCode, groupe_id: historyGroupeId };
}

export async function deleteProgrammeDispatchByGroupAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canDeletePageUser(currentUser, "programme"))) {
    throw new Error("Cet utilisateur ne peut pas supprimer.");
  }

  const numeroProgramme = Number(formData.get("numero_programme") || "0");
  if (!numeroProgramme) {
    throw new Error("Programme invalide.");
  }
  const groupeId = await resolveGroupeId(numeroProgramme);
  if (!groupeId) {
    return;
  }

  const { data: lignesAvant, error: fetchError } = await supabaseServer
    .from("programme_dispatcher_lignes")
    .select("*")
    .eq("groupe_id", groupeId);

  if (fetchError) {
    throw new Error(fetchError.message);
  }

  const { error } = await supabaseServer
    .from("programme_dispatcher_lignes")
    .delete()
    .eq("groupe_id", groupeId);

  if (error) {
    throw new Error(error.message);
  }

  if (lignesAvant && lignesAvant.length > 0) {
    await logAudit({
      utilisateur: currentUser,
      module: "ProgrammeDispatcherLignes",
      action: "suppression",
      cible: `Programme ${numeroProgramme}`,
      resume: `Dispatch du programme ${numeroProgramme} (${lignesAvant.length} ligne(s)) supprime`,
      avant: { lignes: lignesAvant },
    });
  }

  revalidatePath(`/production/programme/${numeroProgramme}/dispatch`);
}
