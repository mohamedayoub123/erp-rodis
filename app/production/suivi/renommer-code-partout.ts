// Renommer un code sur toutes les lignes qui le portent et sur leurs saisies (controle des droits : a l'appelant).

import { supabaseServer } from "@/lib/supabase-server";
import { regrouperApresEcriture } from "@/lib/regrouper-codes";
import { revalidateSuiviPages } from "./rafraichir";

// Renomme un code en cascade PARTOUT ou il est deja rattache - sur TOUTES
// les programme_lignes qui le portent (pas seulement une, voir plus bas),
// et sur les saisies deja enregistrees (vrac/carton/emballage, Fin
// programme, rapports/tests labo, historique Dispatcher). Reutilisee par
// renameLotCodeAction (Dashboard) et par createEntreeProductionBatchAction
// (Entree Production - quand le code est corrige juste avant de valider le
// mouvement de stock, demande explicite : "si le code change dans Entree
// Production il faut que ca change automatique dans Suivi Production").
//
// Un meme code peut legitimement exister sur PLUSIEURS programme_lignes en
// meme temps (ex: vrac combine de 2 chaines pour le meme article reparti en
// un 3e lot partage - voir fix_programme_dispatcher_code_unique_allow_shared.sql,
// cas reel confirme sur JBM0443 : le meme code sur 2-3 chaines differentes).
// Ne renommer QUE la ligne d'origine laissait les autres avec l'ancien code
// - bug reel trouve en creusant ce signalement. Renomme donc TOUTES les
// lignes qui portent ce code. Seul le bouton OK du Dashboard permet aussi de
// ne changer qu'une ligne, quand la personne le choisit
// (lib/renommer-code-ligne.ts).
export async function cascadeRenameProductionCode(
  oldCode: string,
  newCode: string
): Promise<{ renamed: boolean }> {
  if (!oldCode || !newCode || oldCode === newCode) return { renamed: false };

  const { data: lignesData, error: lignesError } = await supabaseServer
    .from("programme_lignes")
    .select("id, numero_lot, numero_lot_detail, groupe_id, article_id")
    .ilike("numero_lot", `%${oldCode}%`);

  if (lignesError) {
    throw new Error(lignesError.message);
  }

  type LigneForRename = {
    id: number;
    numero_lot: string | null;
    numero_lot_detail: { code: string; qt_vrac: number | null; qt_carton: number | null }[] | null;
    groupe_id: number | null;
    article_id: number | null;
  };

  // Le filtre SQL ci-dessus n'est qu'un prefiltre texte (LIKE) - verifie ici
  // que oldCode correspond bien a UN des codes exacts de la liste separee
  // par virgules, pas juste une sous-chaine d'un autre code (ex: "AA10"
  // dans "AA100").
  const matchingLignes = ((lignesData ?? []) as LigneForRename[]).filter((ligne) => {
    const codes = (ligne.numero_lot || "").split(",").map((c) => c.trim());
    return codes.includes(oldCode);
  });

  if (matchingLignes.length === 0) return { renamed: false };

  for (const ligne of matchingLignes) {
    const codes = (ligne.numero_lot || "").split(",").map((c) => c.trim()).filter(Boolean);
    const newNumeroLot = codes.map((c) => (c === oldCode ? newCode : c)).join(", ");
    const newDetail = Array.isArray(ligne.numero_lot_detail)
      ? ligne.numero_lot_detail.map((entry) => (entry.code === oldCode ? { ...entry, code: newCode } : entry))
      : ligne.numero_lot_detail;

    const { error: updateLigneError } = await supabaseServer
      .from("programme_lignes")
      .update({ numero_lot: newNumeroLot, numero_lot_detail: newDetail })
      .eq("id", ligne.id);
    if (updateLigneError) {
      throw new Error(updateLigneError.message);
    }
  }

  const ligneIds = matchingLignes.map((ligne) => ligne.id);
  const groupeIds = [...new Set(matchingLignes.map((ligne) => ligne.groupe_id).filter((id): id is number => id !== null))];
  const articleIds = [...new Set(matchingLignes.map((ligne) => ligne.article_id).filter((id): id is number => id !== null))];

  await Promise.all([
    supabaseServer.from("production_carton_entries").update({ code: newCode }).in("programme_ligne_id", ligneIds).eq("code", oldCode),
    supabaseServer.from("production_vrac_entries").update({ code: newCode }).in("programme_ligne_id", ligneIds).eq("code", oldCode),
    supabaseServer.from("production_emballage_entries").update({ code: newCode }).in("programme_ligne_id", ligneIds).eq("code", oldCode),
    supabaseServer.from("production_code_termine").update({ code: newCode }).in("programme_ligne_id", ligneIds).eq("code", oldCode),
    supabaseServer.from("production_rapports").update({ code: newCode }).in("programme_ligne_id", ligneIds).eq("code", oldCode),
    // Codes vrac choisis au Conditionnement (Dashboard) : le code de la ligne ET le code vrac choisi suivent le renommage
    supabaseServer.from("conditionnement_codes_vrac").update({ code: newCode }).in("programme_ligne_id", ligneIds).eq("code", oldCode),
    supabaseServer.from("conditionnement_codes_vrac").update({ code_vrac: newCode }).eq("code_vrac", oldCode),
    // Sans ca, le PD (PD1, PD2...) associe a ce code disparaissait apres un
    // renommage - buildPdLabelByCode (suivi/data.ts) retrouve le PD via
    // programme_dispatcher_history.code, jamais mise a jour ici avant (bug
    // remonte par l'utilisateur : "si je change le code il faut pas que tu
    // enleve le PD").
    // Le PD retrouve son programme par source_groupe_id (son groupe_id est le numero du PD, pas celui du programme : avec lui, rien n'etait
    // jamais renomme) ; les anciens PD sans programme d'origine sont retrouves par article
    groupeIds.length > 0
      ? supabaseServer.from("programme_dispatcher_history").update({ code: newCode }).in("source_groupe_id", groupeIds).eq("code", oldCode)
      : Promise.resolve({ error: null }),
    articleIds.length > 0
      ? supabaseServer
          .from("programme_dispatcher_history")
          .update({ code: newCode })
          .is("source_groupe_id", null)
          .in("article_id", articleIds)
          .eq("code", oldCode)
      : Promise.resolve({ error: null }),
  ]);

  await regrouperApresEcriture(groupeIds);

  revalidateSuiviPages();
  return { renamed: true };
}
