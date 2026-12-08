// « Save » d'un Dispatcher : ses lignes sont copiees dans l'historique (programme_dispatcher_history) sous un
// meme groupe, qui recoit son numero PD permanent (voir lib/document-numbers.ts : attribue une seule fois,
// jamais reutilise meme si ce PD est supprime plus tard).
import { supabaseServer } from "@/lib/supabase-server";
import { codesNumerotes } from "@/lib/document-numbers";

export async function archiverPd(lignes: ({ groupe_id: unknown } & Record<string, unknown>)[]) {
  // groupe_id des lignes designe le programme SOURCE (programme_lignes), pas le groupe PD : il est garde sous
  // source_groupe_id, ce qui permet a la suppression d'un PD de retrouver TOUTES les lignes du programme, meme
  // celles sans code (article sans code configure, invisibles au rapprochement par code).
  const historyRows = lignes.map(({ groupe_id, ...rest }) => ({ ...rest, source_groupe_id: groupe_id }));

  const { data: inserted, error: insertError } = await supabaseServer
    .from("programme_dispatcher_history")
    .insert(historyRows)
    .select("id");

  if (insertError) {
    throw new Error(insertError.message);
  }

  const insertedIds = ((inserted as { id: number }[] | null) ?? []).map((row) => row.id);
  const groupeId = Math.min(...insertedIds);

  const { error: groupUpdateError } = await supabaseServer
    .from("programme_dispatcher_history")
    .update({ groupe_id: groupeId })
    .in("id", insertedIds);

  if (groupUpdateError) {
    throw new Error(groupUpdateError.message);
  }

  const code = (await codesNumerotes("PD", [{ refId: groupeId }])).get(groupeId) ?? `PD-${groupeId}`;

  return { groupeId, code };
}
