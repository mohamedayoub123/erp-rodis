// Le Dispatch d'un programme : lots, codes, ecriture du Dispatcher.

import type { PendingProgrammeRow } from "./types-dispatch";
import { fetchArticleInfoMap, fetchMachineCapaciteMap, fetchMachineNameMap, fetchAllUsedCodes } from "./lectures-dispatch";
import { fetchAllArticleCodeRows, upsertPendingArticleCodeUpdates } from "@/lib/codes-article-en-attente";
import { supabaseServer } from "@/lib/supabase-server";
import { buildDispatcherDraftRows } from "./lots-dispatcher";
import { generateAutoCodes } from "./codes-lots";
import { preparerLignesDispatcher } from "./lignes-dispatcher";
import { reporterCodesSurLeProgramme } from "./reporter-codes";

// Repartit filledRows en lots Dispatcher (voir buildDispatcherDraftRows),
// genere leurs codes (voir generateAutoCodes), les insere dans
// programme_dispatcher_lignes, et reecrit numero_lot/numero_lot_detail sur
// les lignes programme_lignes correspondantes (rowIds, indexe comme
// filledRows). Partage entre un Save+Dispatch immediat
// (performProgrammeLigneSave) et un Dispatch differe d'un groupe deja
// enregistre (dispatchExistingProgrammeLigneGroupAction) - la gestion
// d'erreur (faut-il annuler programme_lignes ?) reste a la charge de
// l'appelant, differente dans les 2 cas.
export async function assignDispatcherCodesAndInsert(
  filledRows: PendingProgrammeRow[],
  dateJour: string,
  groupeId: number,
  affectedZoneChaine: { zone: string; chaine: string }[],
  rowIds: number[]
): Promise<{ warnings: string[] }> {
  const articleIds = [...new Set(filledRows.map((row) => row.article_id as number))];
  const fabricationMachineIds = [
    ...new Set(filledRows.map((row) => row.machine_fabrication_id).filter((id): id is number => id != null)),
  ];
  const [articleInfoById, allArticleCodeRows, { data: existingLignesData }, machineCapacites, machineNameById, usedCodesGlobal] =
    await Promise.all([
      fetchArticleInfoMap(articleIds),
      fetchAllArticleCodeRows(),
      // Codes AVANT ce Dispatch, pour pouvoir faire correspondre "ancien code
      // -> nouveau code" plus bas si cette ligne etait deja dispatchee (voir
      // le bloc qui met a jour programme_dispatcher_history) - lu ici, avant
      // toute ecriture.
      rowIds.length > 0
        ? supabaseServer.from("programme_lignes").select("id, numero_lot_detail").in("id", rowIds)
        : Promise.resolve({ data: [] as { id: number; numero_lot_detail: unknown }[] }),
      fetchMachineCapaciteMap(),
      fetchMachineNameMap(fabricationMachineIds),
      fetchAllUsedCodes(rowIds),
    ]);
  const existingDetailById = new Map<number, { code: string }[]>(
    ((existingLignesData ?? []) as { id: number; numero_lot_detail: { code: string }[] | null }[]).map((row) => [
      row.id,
      row.numero_lot_detail ?? [],
    ])
  );

  // Deux "Save"/"Dispatch" lances a quelques millisecondes d'ecart sur la
  // meme famille (gamme+forme) peuvent tous les deux lire le meme dernier
  // code connu avant que l'un des deux n'ait ecrit le sien, et generer le
  // meme code de lot - programme_dispatcher_lignes.code est unique en base
  // (voir add_programme_dispatcher_code_unique.sql) pour transformer cette
  // collision silencieuse en erreur detectable, qu'on rattrape ici en
  // recalculant un code frais (l'autre Save est deja commite a ce stade,
  // donc generateAutoCodes le voit et repart apres) plutot que de faire
  // echouer tout l'enregistrement.
  const MAX_CODE_ATTEMPTS = 6;
  let codesBySourceIndex = new Map<number, string[]>();
  let detailBySourceIndex = new Map<number, { code: string; qt_vrac: number | null; qt_carton: number | null }[]>();
  let finalCodeUpdatesByArticleId = new Map<number, { code_manu?: string; code_auto?: string }>();
  let dispatcherSucceeded = false;
  // Meme resultat a chaque tentative (ne depend que de filledRows/capacites,
  // jamais des codes generes) - ecrase sans souci a chaque iteration.
  let dispatchWarnings: string[] = [];
  let codesPrisAilleursDernierEssai: string[] = [];

  for (let attempt = 1; attempt <= MAX_CODE_ATTEMPTS; attempt++) {
    const { draftRows, warnings } = buildDispatcherDraftRows(filledRows, articleInfoById, machineCapacites, machineNameById);
    dispatchWarnings = warnings;
    const articleCodeRowsForAttempt = attempt === 1 ? allArticleCodeRows : await fetchAllArticleCodeRows();
    const { codesByRowIndex, codeUpdatesByArticleId, codesDejaPrisAilleurs } = await generateAutoCodes(
      draftRows,
      articleInfoById,
      articleCodeRowsForAttempt,
      usedCodesGlobal
    );
    codesPrisAilleursDernierEssai = codesDejaPrisAilleurs;

    const preparation = preparerLignesDispatcher(draftRows, codesByRowIndex, dateJour, groupeId);
    const { dispatcherPayload } = preparation;
    codesBySourceIndex = preparation.codesBySourceIndex;
    detailBySourceIndex = preparation.detailBySourceIndex;

    // Le code genere n'est PAS ecrit sur articles.code_manu/code_auto ici -
    // "Code par article" ne doit refleter que des codes CONFIRMES (voir
    // upsertPendingArticleCodeUpdates plus bas, applique seulement quand
    // Ravitailleur confirme le programme). Seul le nettoyage des zones
    // dispatcher (independant de tout ca) reste ici.
    //
    // Efface TOUTE la zone (pas seulement les paires zone+chaine exactes du
    // catalogue ZONE_GROUPS) - une ligne dispatcher deja ecrite pour cette
    // zone avec un "chaine" different (ex: dispatchee depuis "Programme"/MB,
    // qui utilise le nom libre de la machine plutot que le catalogue fixe)
    // ne matchait jamais une paire exacte et restait visible indefiniment
    // sur Ravitailleur meme apres un nouveau Dispatch qui aurait du la
    // remplacer. La grille "Programme par ligne" couvre de toute facon
    // TOUJOURS les 6 zones entieres (voir affectedZoneChaine plus haut,
    // construit sur ZONE_GROUPS en entier), donc elargir a "toute la zone"
    // ne remplace rien de plus que ce que ce Save avait deja l'intention
    // d'ecraser.
    finalCodeUpdatesByArticleId = codeUpdatesByArticleId;
    const affectedZones = [...new Set(affectedZoneChaine.map((pair) => pair.zone))];
    if (affectedZones.length > 0) {
      const { error: clearZonesError } = await supabaseServer
        .from("programme_dispatcher_lignes")
        .delete()
        .in("zone", affectedZones);
      if (clearZonesError) {
        throw new Error(clearZonesError.message);
      }
    }

    const { error: dispatcherError } = await supabaseServer
      .from("programme_dispatcher_lignes")
      .insert(dispatcherPayload);

    if (!dispatcherError) {
      dispatcherSucceeded = true;
      break;
    }

    // 23505 = violation de contrainte unique - deux Save/Dispatch concurrents
    // ont genere le meme code, on relance avec un code recalcule. Toute
    // autre erreur est remontee immediatement (message brut, pas la peine
    // de le deguiser). Un petit delai aleatoire avant de retenter
    // desynchronise 2 tentatives qui se suivent de tres pres (sans lui,
    // elles peuvent se reproduire la meme collision a chaque tentative).
    if (dispatcherError.code !== "23505") {
      throw new Error(dispatcherError.message);
    }

    if (attempt === MAX_CODE_ATTEMPTS) {
      // Le message generique suppose une vraie collision entre 2 tentatives
      // concurrentes, mais un 23505 peut aussi venir d'une AUTRE contrainte
      // unique (ex: mauvaise hypothese, sequence desynchronisee...) - le
      // detail brut de Postgres est donc toujours inclus pour pouvoir
      // diagnostiquer la vraie cause si ca se reproduit de facon repetee
      // (une vraie collision concurrente ne devrait quasiment jamais
      // survivre a 6 tentatives avec delai aleatoire).
      throw new Error(
        `Un autre enregistrement s'est produit exactement au meme moment et a genere le meme code de lot (ou une autre erreur similaire). Reessaie. Detail technique : ${dispatcherError.message}`
      );
    }

    await new Promise((resolve) => setTimeout(resolve, 150 + Math.random() * 350));
  }

  if (!dispatcherSucceeded) {
    throw new Error("Impossible de generer un code de lot unique apres plusieurs tentatives - reessaie.");
  }

  if (finalCodeUpdatesByArticleId.size > 0) {
    await upsertPendingArticleCodeUpdates(groupeId, finalCodeUpdatesByArticleId);
  }

  await reporterCodesSurLeProgramme(codesBySourceIndex, detailBySourceIndex, rowIds, existingDetailById, groupeId);

  if (codesPrisAilleursDernierEssai.length > 0) {
    dispatchWarnings = [
      ...dispatchWarnings,
      `Code(s) deja present(s) dans un autre programme (gardes quand meme, Code par article fait foi) : ${codesPrisAilleursDernierEssai.join(", ")}.`,
    ];
  }

  return { warnings: dispatchWarnings };
}
