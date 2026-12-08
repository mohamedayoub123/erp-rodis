// L'enregistrement d'un nouveau programme (avec ou sans Dispatch).

import type { PendingProgrammeRow } from "./types-dispatch";
import { supabaseServer } from "@/lib/supabase-server";
import { codesNumerotes } from "@/lib/document-numbers";
import { revalidatePath } from "next/cache";
import { assignDispatcherCodesAndInsert } from "./dispatcher";

// Enregistre un nouveau groupe programme_lignes (saisie depuis la grille de
// "Programme par ligne"), puis le dispatche via assignDispatcherCodesAndInsert
// si withDispatch. Pour dispatcher un groupe DEJA enregistre plus tard (voir
// Historique programme, bouton "Dispatch"), voir
// dispatchExistingProgrammeLigneGroupAction, qui appelle directement
// assignDispatcherCodesAndInsert sans passer par ici (pas de nouveau groupe
// a creer).
export async function performProgrammeLigneSave(
  filledRows: PendingProgrammeRow[],
  affectedZoneChaine: { zone: string; chaine: string }[],
  dateJour: string,
  creePar: string | null,
  remarque: string | null,
  // "Dispatch" (true) fait tout : enregistre programme_lignes ET peuple
  // Programme Dispatcher/Ravitailleur (comportement historique du Save).
  // "Save" (false) enregistre seulement programme_lignes (visible dans
  // Historique programme) sans toucher au Dispatcher - pour poser un
  // programme sans encore l'engager en fabrication.
  withDispatch: boolean
): Promise<{ ok: true; code: string; groupe_id: number; warnings: string[] }> {
  // Le code PL1.2026, PL2.2026... n'est pas stocke dans la colonne
  // "programe" (qui reste un champ libre tape par l'utilisateur,
  // independant) - il est seulement retourne ici pour le message de
  // confirmation. Le vrai code affiche dans l'historique est recalcule a la
  // lecture a partir du rang du groupe PARMI CEUX DE LA MEME ANNEE (meme
  // principe que TE1/TS1 dans Mouvements, mais remis a 1 a chaque nouvelle
  // annee de date_jour).
  const anneeJour = Number(dateJour.slice(0, 4));

  // "Programme par ligne" garde une ligne = une saisie, avec le vrac total
  // tel quel (pas de decoupage ici) et le "Programme" tape a la main.
  const payload = filledRows.map((row) => ({
    zone: row.zone,
    chaine: row.chaine,
    article_id: row.article_id,
    produit: row.produit || null,
    type_article: row.type_article || null,
    qt_carton: row.qt_carton,
    vrac_a_fabriquer: row.vrac_a_fabriquer,
    plateforme: row.plateforme || null,
    programe: row.programe.trim() || null,
    machine_fabrication_id: row.machine_fabrication_id ?? null,
    date_jour: dateJour,
    cree_par: creePar,
    remarque: row.remarque || remarque || null,
    // Un programme fraichement saisi n'est pas encore confirme pour le
    // suivi de production (Dashboard/Calendrier) - il ne le devient qu'une
    // fois valide via le bouton "Save" de Ravitailleur par ligne (voir
    // saveAllZonesDispatcherSnapshotAction),
    // qui bascule cette colonne a true. En attendant, seul Ravitailleur par
    // ligne (Programme Dispatcher) le montre.
    confirme_production: false,
  }));

  const insertResult = await supabaseServer.from("programme_lignes").insert(payload).select("id");

  if (insertResult.error) {
    throw new Error(insertResult.error.message);
  }

  const insertedIds = ((insertResult.data as { id: number }[] | null) ?? []).map((row) => row.id);
  const groupeId = Math.min(...insertedIds);

  const { error: groupError } = await supabaseServer
    .from("programme_lignes")
    .update({ groupe_id: groupeId })
    .in("id", insertedIds);

  if (groupError) {
    throw new Error(groupError.message);
  }

  // Numero PL permanent (voir lib/document-numbers.ts) : attribue une seule
  // fois pour l'annee de ce programme, jamais reutilise meme si ce PL est
  // supprime plus tard. Attribue seulement une fois le Save reussi (le
  // Dispatcher peut echouer et effacer ces lignes : le numero ne serait alors
  // jamais utilise).
  const attribuerCodePl = async () =>
    (await codesNumerotes("PL", [{ refId: groupeId, annee: anneeJour }])).get(groupeId) ??
    `PL-${groupeId}`;

  if (!withDispatch) {
    revalidatePath("/programe-par-ligne");
    revalidatePath("/historique-programme");
    return { ok: true, code: await attribuerCodePl(), groupe_id: groupeId, warnings: [] };
  }

  // Le Dispatcher (copie vers "Programme Dispatcher <ZONE>", codes,
  // numero_lot - voir assignDispatcherCodesAndInsert) peut echouer
  // (collision de code, bug de repartition...) - si ca arrive, les lignes
  // programme_lignes deja inserees ci-dessus sont effacees avant de faire
  // remonter l'erreur, pour qu'un Save rate ne laisse jamais un programme
  // "fantome" visible sur Suivi Production/Dashboard alors que son
  // Dispatcher/Ravitailleur n'a jamais ete cree.
  let dispatchWarnings: string[] = [];
  try {
    const result = await assignDispatcherCodesAndInsert(filledRows, dateJour, groupeId, affectedZoneChaine, insertedIds);
    dispatchWarnings = result.warnings;
  } catch (error) {
    await supabaseServer.from("programme_lignes").delete().in("id", insertedIds);
    throw error;
  }

  revalidatePath("/programe-par-ligne");
  revalidatePath("/ravitailleur-par-ligne");
  revalidatePath("/code-par-article");
  revalidatePath("/articles/produit-fini");
  revalidatePath("/production/suivi");
  revalidatePath("/production/suivi/dashboard");
  revalidatePath("/production/suivi/calendrier");

  return { ok: true, code: await attribuerCodePl(), groupe_id: groupeId, warnings: dispatchWarnings };
}
