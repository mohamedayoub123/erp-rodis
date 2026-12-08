// Apres le Dispatch : les codes sont reportes sur les lignes du programme, et le PD existant est corrige.

import { supabaseServer } from "@/lib/supabase-server";

export async function reporterCodesSurLeProgramme(
  codesBySourceIndex: Map<number, string[]>,
  detailBySourceIndex: Map<number, { code: string; qt_vrac: number | null; qt_carton: number | null }[]>,
  rowIds: number[],
  existingDetailById: Map<number, { code: string }[]>,
  groupeId: number
) {
  // Le numero de lot affiche sur "Programme par ligne"/Dashboard est
  // automatique : ce sont les memes codes que ceux generes pour le
  // Dispatcher (voir generateAutoCodes), reunis quand une ligne a ete
  // decoupee en plusieurs lots (join ", "), puis reecrits sur la ligne
  // programme_lignes d'origine juste apres son insertion.
  // numero_lot_detail fige la repartition qt_vrac/qt_carton par code au
  // moment du Save/Dispatch - contrairement a une lecture live du
  // Dispatcher (qui est un instantane de la production EN COURS et se fait
  // ecraser des qu'un Save/Dispatch ulterieur touche la meme zone/chaine),
  // cette colonne ne change plus jamais et permet donc au Dashboard de
  // toujours reconstituer le detail par code, meme longtemps apres que le
  // Dispatcher soit passe a autre chose.
  // Une seule requete RPC - un Save/relance avec beaucoup de lignes remplies
  // faisait autant d'allers-retours DB sequentiels ici, la principale source
  // de lenteur (et de depassement du temps limite serverless) sur les gros
  // Save.
  const numeroLotUpdates = [...codesBySourceIndex.entries()]
    .filter(([sourceIndex]) => rowIds[sourceIndex])
    .map(([sourceIndex, codes]) => ({
      id: rowIds[sourceIndex],
      numero_lot: [...new Set(codes)].join(", "),
      numero_lot_detail: detailBySourceIndex.get(sourceIndex) ?? [],
    }));

  if (numeroLotUpdates.length > 0) {
    const { error: numeroLotError } = await supabaseServer.rpc("programme_lignes_bulk_update_numero_lot", {
      p_updates: numeroLotUpdates,
    });

    if (numeroLotError) {
      throw new Error(numeroLotError.message);
    }

    // Une ligne deja marquee "programme_termine" (ex: son ancien PD a ete
    // supprime depuis Historique Programme Dispatcher, voir
    // deleteProgrammeDispatcherHistoryGroupAction) redevient une ligne
    // active des qu'elle est redispatchee - sans ce reset elle restait
    // invisible du Dashboard pour toujours, meme une fois confirmee sur
    // Ravitailleur avec un nouveau code/PD.
    const dispatchedLigneIds = numeroLotUpdates.map((update) => update.id);
    const { error: reactivateError } = await supabaseServer
      .from("programme_lignes")
      .update({ programme_termine: false, programme_termine_date: null })
      .in("id", dispatchedLigneIds)
      .eq("programme_termine", true);

    if (reactivateError) {
      throw new Error(reactivateError.message);
    }

    // Quand une ligne DEJA dispatchee (donc deja dans un PD - Programme
    // Dispatcher History) est redispatchee pour corriger un code errone
    // (Code par article, puis Dispatch), son PD doit refleter le meme
    // correctif tout de suite - demande explicite : le PD garde son meme
    // numero (ex: PD27), corrige en meme temps que Programme par ligne, pas
    // besoin de repasser par Ravitailleur pour "reconfirmer" (ce qui
    // creerait un TOUT NOUVEAU PD au lieu de corriger l'existant). La
    // correspondance ancien code -> nouveau code se fait par position dans
    // numero_lot_detail (lu AVANT ecriture, voir existingDetailById plus
    // haut) - valable seulement si le nombre de lots n'a pas change (une
    // simple correction de code, pas une quantite modifiee). Si le compte
    // differe, on retombe sur l'ancien comportement de secours
    // (deconfirmer, redemander une vraie confirmation Ravitailleur) plutot
    // que de deviner une correspondance qui pourrait etre fausse.
    const ligneIdsNeedingUnconfirm: number[] = [];
    for (const update of numeroLotUpdates) {
      const oldDetail = existingDetailById.get(update.id) ?? [];
      const newDetail = update.numero_lot_detail as { code: string }[];

      if (oldDetail.length === 0 || oldDetail.length !== newDetail.length) {
        ligneIdsNeedingUnconfirm.push(update.id);
        continue;
      }

      for (let i = 0; i < oldDetail.length; i++) {
        const oldCode = oldDetail[i]?.code;
        const newCode = newDetail[i]?.code;
        if (!oldCode || !newCode || oldCode === newCode) continue;

        const { error: historyError } = await supabaseServer
          .from("programme_dispatcher_history")
          .update({ code: newCode })
          .eq("source_groupe_id", groupeId)
          .eq("code", oldCode);

        if (historyError) {
          throw new Error(historyError.message);
        }
      }
    }

    if (ligneIdsNeedingUnconfirm.length > 0) {
      const { error: unconfirmError } = await supabaseServer
        .from("programme_lignes")
        .update({ confirme_production: false })
        .in("id", ligneIdsNeedingUnconfirm)
        .eq("confirme_production", true);

      if (unconfirmError) {
        throw new Error(unconfirmError.message);
      }
    }
  }
}
