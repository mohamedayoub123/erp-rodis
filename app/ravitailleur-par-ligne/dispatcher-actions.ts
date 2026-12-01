"use server";

import { codesNumerotes } from "@/lib/document-numbers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase-server";
import { canDeletePageUser, canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { extractTrailingNumber } from "@/lib/article-code-family";
import { computeQtCarton } from "@/lib/dispatcher-shared";
import { logAudit } from "@/lib/audit-log";
import { preparerSuppression, regrouperApresEcriture, renommerAvecLeRegroupement } from "@/lib/regrouper-codes";
import { partsDeLaLigne } from "@/lib/regroupement-lecture";

// Le code genere au Dispatch (Programme par ligne) reste "en attente"
// (pending_article_code_updates) jusqu'a ce que le programme soit confirme
// ICI - "Code par article" ne doit refleter que des codes reellement
// utilises, pas un Dispatch qui pourrait encore etre abandonne/refait.
// Plusieurs groupe_id encore en attente (cas normal du Save "Toutes les
// zones", qui confirme d'un coup tout ce qui trainait) peuvent avoir chacun
// leur propre code en attente pour le MEME article (2 dispatchs distincts
// de la meme famille, aucun encore confirme) - garde le plus recent (le
// numero le plus grand) par champ plutot que le dernier lu au hasard.
// Compare aussi contre le code ACTUEL de l'article (pas seulement entre les
// pending) : sans ca, confirmer un vieux Dispatch en attente ecrasait une
// correction manuelle faite entretemps sur "Code par article" avec un
// numero de pending plus ancien/plus petit (bug remonte par l'utilisateur -
// "je change le code mais ca reprend toujours le dernier fait avant").
async function applyPendingArticleCodeUpdates(groupeIds: number[]): Promise<void> {
  if (groupeIds.length === 0) return;

  const { data: pendingRows, error: fetchError } = await supabaseServer
    .from("pending_article_code_updates")
    .select("article_id, code_manu, code_auto")
    .in("groupe_id", groupeIds);

  if (fetchError) {
    throw new Error(fetchError.message);
  }

  const rows =
    (pendingRows as { article_id: number; code_manu: string | null; code_auto: string | null }[] | null) ?? [];

  if (rows.length > 0) {
    const articleIds = [...new Set(rows.map((row) => row.article_id))];

    const { data: currentArticleRows, error: currentFetchError } = await supabaseServer
      .from("articles")
      .select("id, code_manu, code_auto")
      .in("id", articleIds);

    if (currentFetchError) {
      throw new Error(currentFetchError.message);
    }

    const bestByArticleId = new Map<number, { code_manu: string | null; code_auto: string | null }>();

    for (const row of (currentArticleRows as { id: number; code_manu: string | null; code_auto: string | null }[] | null) ?? []) {
      bestByArticleId.set(row.id, { code_manu: row.code_manu, code_auto: row.code_auto });
    }

    for (const row of rows) {
      const current = bestByArticleId.get(row.article_id) ?? { code_manu: null, code_auto: null };

      const currentManuNum = current.code_manu ? extractTrailingNumber(current.code_manu) : null;
      const rowManuNum = row.code_manu ? extractTrailingNumber(row.code_manu) : null;
      if (rowManuNum !== null && (currentManuNum === null || rowManuNum > currentManuNum)) {
        current.code_manu = row.code_manu;
      }

      const currentAutoNum = current.code_auto ? extractTrailingNumber(current.code_auto) : null;
      const rowAutoNum = row.code_auto ? extractTrailingNumber(row.code_auto) : null;
      if (rowAutoNum !== null && (currentAutoNum === null || rowAutoNum > currentAutoNum)) {
        current.code_auto = row.code_auto;
      }

      bestByArticleId.set(row.article_id, current);
    }

    const { error: applyError } = await supabaseServer.rpc("articles_bulk_update_codes", {
      p_updates: [...bestByArticleId.entries()].map(([articleId, update]) => ({
        id: articleId,
        code_manu: update.code_manu,
        code_auto: update.code_auto,
      })),
    });

    if (applyError) {
      throw new Error(applyError.message);
    }
  }

  const { error: deleteError } = await supabaseServer
    .from("pending_article_code_updates")
    .delete()
    .in("groupe_id", groupeIds);

  if (deleteError) {
    throw new Error(deleteError.message);
  }
}

export async function saveProgrammeDispatcherSnapshotAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "ravitailleurParLigne"))) {
    throw new Error("Cet utilisateur ne peut pas enregistrer.");
  }

  const zone = String(formData.get("zone") || "").trim();

  if (!zone) {
    throw new Error("Zone invalide.");
  }

  const { data: currentRows, error: fetchError } = await supabaseServer
    .from("programme_dispatcher_lignes")
    .select("zone, article_id, date_jour, chaine, produit, code, qt_carton, qt_vrac, groupe_id")
    .eq("zone", zone);

  if (fetchError) {
    throw new Error(fetchError.message);
  }

  const rows = (currentRows ?? []).map((row) => ({ ...row, cree_par: currentUser }));

  if (rows.length === 0) {
    throw new Error("Rien a enregistrer pour cette zone.");
  }

  // groupe_id ici identifie le programme SOURCE (programme_lignes), pas le
  // groupe PD - renomme en source_groupe_id avant insertion dans
  // l'historique (qui a son propre groupe_id, attribue plus bas). Garde
  // aussi de cote pour confirmer les lignes source correspondantes (voir
  // plus bas) : source_groupe_id permet a deleteProgrammeDispatcherHistoryGroupAction
  // de retrouver TOUTES les lignes du programme meme celles sans code
  // (article sans code_manu/code_auto configure, donc invisibles au
  // matching par code sur numero_lot).
  const sourceGroupeIds = [
    ...new Set(rows.map((row) => row.groupe_id).filter((id): id is number => id !== null)),
  ];
  const historyRows = rows.map(({ groupe_id, ...rest }) => ({ ...rest, source_groupe_id: groupe_id }));

  // Le code PD1/PD2/PD3... est recalcule a la lecture selon le rang du
  // groupe (meme principe que MB1/MB2 et TE1/TS1) - on compte les
  // groupe_id distincts existants pour le message de confirmation.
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

  // Numero PD permanent (voir lib/document-numbers.ts) : attribue une seule
  // fois, jamais reutilise meme si ce PD est supprime plus tard.
  const generatedCode =
    (await codesNumerotes("PD", [{ refId: groupeId }])).get(groupeId) ?? `PD-${groupeId}`;

  // Ce Save confirme officiellement les programmes source pour le suivi de
  // production - ils deviennent visibles sur le Dashboard/Calendrier
  // seulement a partir de maintenant (voir confirme_production). Il les
  // remet aussi dans les rapports/Dashboard (exclu_rapports = false) : supprimer
  // un PD depuis l'historique exclut ses lignes sans production, et
  // re-enregistrer le meme programme juste apres (ex : PD98 supprime puis PD99)
  // les laissait invisibles.
  if (sourceGroupeIds.length > 0) {
    const { error: confirmError } = await supabaseServer
      .from("programme_lignes")
      .update({ confirme_production: true, exclu_rapports: false })
      .in("groupe_id", sourceGroupeIds);

    if (confirmError) {
      throw new Error(confirmError.message);
    }

    await applyPendingArticleCodeUpdates(sourceGroupeIds);
    // Un meme code sur plusieurs lignes = un seul ordre de fabrication (voir lib/regrouper-codes.ts)
    await regrouperApresEcriture(sourceGroupeIds, currentUser);
  }

  revalidatePath(`/ravitailleur-par-ligne/${zone}`);
  revalidatePath("/historique-programme-dispatcher");
  revalidatePath("/production/suivi/dashboard");
  revalidatePath("/production/suivi/calendrier");
  revalidatePath("/articles/produit-fini");

  return { ok: true, code: generatedCode, groupe_id: groupeId };
}

// Meme principe que saveProgrammeDispatcherSnapshotAction, mais pour TOUTES
// les zones a la fois (bouton unique de la page "Toutes les zones") - un
// seul code PD couvre alors le programme complet, au lieu d'un code par
// zone si chaque zone etait enregistree separement.
export async function saveAllZonesDispatcherSnapshotAction() {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "ravitailleurParLigne"))) {
    throw new Error("Cet utilisateur ne peut pas enregistrer.");
  }

  const { data: currentRows, error: fetchError } = await supabaseServer
    .from("programme_dispatcher_lignes")
    .select("zone, article_id, date_jour, chaine, produit, code, qt_carton, qt_vrac, groupe_id");

  if (fetchError) {
    throw new Error(fetchError.message);
  }

  const rows = (currentRows ?? []).map((row) => ({ ...row, cree_par: currentUser }));

  if (rows.length === 0) {
    throw new Error("Rien a enregistrer.");
  }

  // groupe_id ici identifie le programme SOURCE (programme_lignes), pas le
  // groupe PD - renomme en source_groupe_id avant insertion dans
  // l'historique (qui a son propre groupe_id, attribue plus bas). Garde
  // aussi de cote pour confirmer les lignes source correspondantes (voir
  // plus bas) : source_groupe_id permet a deleteProgrammeDispatcherHistoryGroupAction
  // de retrouver TOUTES les lignes du programme meme celles sans code
  // (article sans code_manu/code_auto configure, donc invisibles au
  // matching par code sur numero_lot).
  const sourceGroupeIds = [
    ...new Set(rows.map((row) => row.groupe_id).filter((id): id is number => id !== null)),
  ];
  const historyRows = rows.map(({ groupe_id, ...rest }) => ({ ...rest, source_groupe_id: groupe_id }));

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

  // Numero PD permanent (voir lib/document-numbers.ts) : attribue une seule
  // fois, jamais reutilise meme si ce PD est supprime plus tard.
  const generatedCode =
    (await codesNumerotes("PD", [{ refId: groupeId }])).get(groupeId) ?? `PD-${groupeId}`;

  // Ce Save confirme officiellement les programmes source pour le suivi de
  // production - ils deviennent visibles sur le Dashboard/Calendrier
  // seulement a partir de maintenant (voir confirme_production).
  if (sourceGroupeIds.length > 0) {
    const { error: confirmError } = await supabaseServer
      .from("programme_lignes")
      .update({ confirme_production: true, exclu_rapports: false })
      .in("groupe_id", sourceGroupeIds);

    if (confirmError) {
      throw new Error(confirmError.message);
    }

    await applyPendingArticleCodeUpdates(sourceGroupeIds);
    // Un meme code sur plusieurs lignes = un seul ordre de fabrication (voir lib/regrouper-codes.ts)
    await regrouperApresEcriture(sourceGroupeIds, currentUser);
  }

  revalidatePath("/ravitailleur-par-ligne/tout");
  revalidatePath("/historique-programme-dispatcher");
  revalidatePath("/production/suivi/dashboard");
  revalidatePath("/production/suivi/calendrier");
  revalidatePath("/articles/produit-fini");

  return { ok: true, code: generatedCode, groupe_id: groupeId };
}

// Modification manuelle d'une ligne Dispatcher (code + qt vrac) avant le
// grand "Save" de zone - appelee directement depuis un composant client
// (pas liee a un <form>), donc en arguments simples plutot qu'en FormData.
// qt_carton est recalcule a partir du nouveau qt_vrac (contenance/piece par
// carton de l'article), jamais saisi directement.
export async function updateDispatcherLigneAction(id: number, code: string, qtVracRaw: string) {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "ravitailleurParLigne"))) {
    throw new Error("Cet utilisateur ne peut pas modifier.");
  }

  if (!id) {
    throw new Error("Ligne invalide.");
  }

  const trimmedCode = code.trim();
  const qtVracClean = qtVracRaw.trim().replace(",", ".");
  const qtVrac = qtVracClean ? Number(qtVracClean) : null;

  if (qtVracClean && Number.isNaN(qtVrac)) {
    throw new Error("Quantite vrac invalide.");
  }

  const { data: rowData, error: rowError } = await supabaseServer
    .from("programme_dispatcher_lignes")
    .select("id, zone, chaine, article_id, groupe_id, code, qt_vrac, qt_carton")
    .eq("id", id)
    .maybeSingle();

  if (rowError || !rowData) {
    throw new Error("Ligne introuvable.");
  }

  const row = rowData as {
    id: number;
    zone: string;
    chaine: string;
    article_id: number | null;
    groupe_id: number | null;
    code: string | null;
    qt_vrac: number | null;
    qt_carton: number | null;
  };
  const oldCode = (row.code || "").trim();

  // Quantite inchangee (seul le code change) : les cartons ne se recalculent pas - une ligne dont le vrac est fabrique par une autre (code
  // regroupe, voir lib/regrouper-codes.ts) est a 0 kg et garde ses cartons
  const quantiteInchangee = (row.qt_vrac === null ? null : Number(row.qt_vrac)) === qtVrac;
  // Code regroupe fabrique par cette ligne : kg de vrac fabriques ici pour d'autres produits, qui ne comptent pas dans ses cartons
  let vracDesAutres = 0;
  if (!quantiteInchangee && row.article_id && row.groupe_id && oldCode) {
    const { data: correspondantes } = await supabaseServer
      .from("programme_lignes")
      .select("id")
      .eq("groupe_id", row.groupe_id)
      .eq("article_id", row.article_id)
      .eq("zone", row.zone)
      .eq("chaine", row.chaine);
    const trouvees = (correspondantes ?? []) as { id: number }[];
    if (trouvees.length === 1) {
      const regroupement = await partsDeLaLigne({ id: trouvees[0].id, groupe_id: row.groupe_id });
      vracDesAutres = regroupement.parts.get(oldCode)?.autres ?? 0;
    }
  }

  let qtCarton: number | null = quantiteInchangee ? row.qt_carton : null;
  if (!quantiteInchangee && row.article_id && qtVrac && qtVrac > 0) {
    const { data: articleData } = await supabaseServer
      .from("articles")
      .select("contenance, piece_par_carton")
      .eq("id", row.article_id)
      .maybeSingle();

    const article = articleData as { contenance: number | null; piece_par_carton: number | null } | null;

    if (article?.contenance && article.piece_par_carton) {
      qtCarton = computeQtCarton(qtVrac > vracDesAutres ? qtVrac - vracDesAutres : qtVrac, article.contenance, article.piece_par_carton);
    }
  }

  const { error: updateError } = await supabaseServer
    .from("programme_dispatcher_lignes")
    .update({ code: trimmedCode || null, qt_vrac: qtVrac, qt_carton: qtCarton })
    .eq("id", id);

  if (updateError) {
    throw new Error(updateError.message);
  }

  // Propage le code corrige a la main sur l'article correspondant (Code
  // Article) pour que le prochain code auto-genere reparte de cette valeur
  // au lieu de l'ancienne - le Dispatcher ne garde pas la plateforme (M/A)
  // utilisee, elle est retrouvee via le programme source
  // (programme_lignes, meme groupe_id + article_id).
  if (row.article_id && row.groupe_id) {
    const [{ data: sourceLignes }, { data: dispatcherSiblings }] = await Promise.all([
      supabaseServer
        .from("programme_lignes")
        .select("id, plateforme, numero_lot_detail")
        .eq("groupe_id", row.groupe_id)
        .eq("article_id", row.article_id)
        .eq("zone", row.zone)
        .eq("chaine", row.chaine),
      supabaseServer
        .from("programme_dispatcher_lignes")
        .select("id")
        .eq("groupe_id", row.groupe_id)
        .eq("article_id", row.article_id)
        .eq("zone", row.zone)
        .eq("chaine", row.chaine),
    ]);

    const lignes =
      (sourceLignes as
        | {
            id: number;
            plateforme: string | null;
            numero_lot_detail: { code: string; qt_vrac: number | null; qt_carton: number | null }[] | null;
          }[]
        | null) ?? [];
    const plateforme = lignes[0]?.plateforme;

    if (trimmedCode && (plateforme === "M" || plateforme === "A")) {
      const field = plateforme === "M" ? "code_manu" : "code_auto";
      const { error: articleUpdateError } = await supabaseServer
        .from("articles")
        .update({ [field]: trimmedCode })
        .eq("id", row.article_id);

      if (articleUpdateError) {
        throw new Error(articleUpdateError.message);
      }
    }

    // Le Dashboard lit numero_lot/numero_lot_detail sur programme_lignes, pas
    // le code affiche ici (programme_dispatcher_lignes.code) - sans cette
    // synchro, un code ajoute/corrige a la main ici restait invisible du
    // Dashboard (et de l'historique PD une fois confirme, mais absent cote
    // PL) meme apres confirmation Ravitailleur. On ne le fait que quand une
    // seule ligne programme_lignes correspond au lien (groupe_id, article_id,
    // zone, chaine) - un meme article reparti sur PLUSIEURS CHAINES (ex: DSR
    // Elixir sur CHAINE 5 et CHAINE 6) a une ligne programme_lignes distincte
    // PAR CHAINE, donc le filtre zone+chaine suffit a lever l'ambiguite pour
    // ce cas frequent.
    if (lignes.length === 1) {
      const ligne = lignes[0];
      const existingDetail = Array.isArray(ligne.numero_lot_detail) ? ligne.numero_lot_detail : [];
      const matchIndex = oldCode ? existingDetail.findIndex((entry) => entry.code === oldCode) : -1;

      if (matchIndex !== -1) {
        // Cas d'un lot deja connu de programme_lignes qu'on renomme/corrige :
        // ne touche QUE l'entree concernee (retrouvee par son ancien code) et
        // garde les autres lots du meme groupe/chaine intacts - avant ce
        // correctif, un lot reparti en plusieurs codes SUR LA MEME chaine
        // (ex: PD47 avec DB0016V/DB0017V/DB0018V) etait entierement ignore
        // ici (voir bug remonte : "PD correct, Dashboard incorrect" apres une
        // correction manuelle de code faite depuis le Ravitailleur).
        // Code regroupe : code efface = les autres lignes du code reprennent leur vrac ; code change = voir renommerAvecLeRegroupement
        const cle = { id: ligne.id, groupe_id: row.groupe_id };
        const apresLeChangement = !trimmedCode
          ? await preparerSuppression(cle, [oldCode], currentUser)
          : trimmedCode !== oldCode
            ? await renommerAvecLeRegroupement(cle, oldCode, trimmedCode)
            : null;
        // relue : une ligne qui sort d'un regroupement vient de reprendre son propre vrac
        const { data: relue } = await supabaseServer.from("programme_lignes").select("numero_lot_detail").eq("id", ligne.id).maybeSingle();
        const detailActuel = (relue as { numero_lot_detail: typeof existingDetail | null } | null)?.numero_lot_detail ?? existingDetail;
        const newDetail = trimmedCode
          ? detailActuel.map((entry, i) =>
              i !== matchIndex
                ? entry
                : quantiteInchangee
                  ? { ...entry, code: trimmedCode }
                  : {
                      code: trimmedCode,
                      qt_vrac: qtVrac,
                      qt_carton: qtCarton,
                      ...(vracDesAutres > 0 && qtVrac !== null && qtVrac > vracDesAutres ? { vrac_produit: qtVrac - vracDesAutres } : {}),
                    }
            )
          : detailActuel.filter((_, i) => i !== matchIndex);
        const newNumeroLot = newDetail.map((entry) => entry.code).join(", ") || null;

        const { error: syncError } = await supabaseServer
          .from("programme_lignes")
          .update({ numero_lot: newNumeroLot, numero_lot_detail: newDetail.length > 0 ? newDetail : null })
          .eq("id", ligne.id);

        if (syncError) {
          throw new Error(syncError.message);
        }

        // Filet de securite si la production avait deja commence sous
        // l'ancien code avant cette correction (meme logique que
        // renameLotCodeAction, cote Dashboard).
        if (trimmedCode && trimmedCode !== oldCode) {
          await Promise.all([
            supabaseServer
              .from("production_carton_entries")
              .update({ code: trimmedCode })
              .eq("programme_ligne_id", ligne.id)
              .eq("code", oldCode),
            supabaseServer
              .from("production_vrac_entries")
              .update({ code: trimmedCode })
              .eq("programme_ligne_id", ligne.id)
              .eq("code", oldCode),
            supabaseServer
              .from("production_emballage_entries")
              .update({ code: trimmedCode })
              .eq("programme_ligne_id", ligne.id)
              .eq("code", oldCode),
            supabaseServer
              .from("production_code_termine")
              .update({ code: trimmedCode })
              .eq("programme_ligne_id", ligne.id)
              .eq("code", oldCode),
            supabaseServer
              .from("production_rapports")
              .update({ code: trimmedCode })
              .eq("programme_ligne_id", ligne.id)
              .eq("code", oldCode),
          ]);
        }
        await apresLeChangement?.();
      } else if (!oldCode && (dispatcherSiblings?.length ?? 0) === 1) {
        // Ancien code introuvable dans numero_lot_detail (ex: code jamais
        // encore confirme cote PL) - reste sans ambiguite seulement si une
        // seule ligne dispatcher existe pour cette chaine.
        const numeroLotDetail = trimmedCode
          ? [{ code: trimmedCode, qt_vrac: qtVrac, qt_carton: qtCarton }]
          : [];
        const { error: syncError } = await supabaseServer
          .from("programme_lignes")
          .update({ numero_lot: trimmedCode || null, numero_lot_detail: numeroLotDetail })
          .eq("id", ligne.id);

        if (syncError) {
          throw new Error(syncError.message);
        }
      }
    }
  }

  revalidatePath(`/ravitailleur-par-ligne/${row.zone}`);
  revalidatePath("/ravitailleur-par-ligne/tout");
  revalidatePath("/articles/produit-fini");
  revalidatePath("/production/suivi/dashboard");
  revalidatePath("/production/suivi/calendrier");
}

export async function deleteAllDispatcherLignesAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canDeletePageUser(currentUser, "ravitailleurParLigne"))) {
    throw new Error("Cet utilisateur ne peut pas supprimer.");
  }

  const zone = String(formData.get("zone") || "").trim();

  if (!zone) {
    throw new Error("Zone invalide.");
  }

  const { data: lignesAvant, error: fetchError } = await supabaseServer
    .from("programme_dispatcher_lignes")
    .select("*")
    .eq("zone", zone);

  if (fetchError) {
    throw new Error(fetchError.message);
  }

  const { error } = await supabaseServer.from("programme_dispatcher_lignes").delete().eq("zone", zone);

  if (error) {
    throw new Error(error.message);
  }

  if (lignesAvant && lignesAvant.length > 0) {
    await logAudit({
      utilisateur: currentUser,
      module: "ProgrammeDispatcherLignes",
      action: "suppression",
      cible: `Zone ${zone}`,
      resume: `Dispatch de la zone ${zone} (${lignesAvant.length} ligne(s)) supprime`,
      avant: { lignes: lignesAvant },
    });
  }

  revalidatePath(`/ravitailleur-par-ligne/${zone}`);
}

export async function deleteProgrammeDispatcherHistoryGroupAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canDeletePageUser(currentUser, "historiqueProgrammeDispatcher"))) {
    throw new Error("Cet utilisateur ne peut pas supprimer.");
  }

  const groupeId = Number(String(formData.get("groupe_id") || "0"));

  if (!groupeId) {
    throw new Error("Groupe invalide.");
  }

  const { data: fullHistoryRows, error: codeFetchError } = await supabaseServer
    .from("programme_dispatcher_history")
    .select("*")
    .eq("groupe_id", groupeId);

  if (codeFetchError) {
    throw new Error(codeFetchError.message);
  }

  const historyLignes = (fullHistoryRows as { code: string | null; source_groupe_id: number | null }[] | null) ?? [];
  // Map code -> groupe_id source attendu (ou null si le PD n'a pas de
  // source_groupe_id) - un code seul ne suffit pas a identifier la bonne
  // ligne : le meme code peut coincidentalement exister sur 2 lignes de
  // programme differentes (articles/dates differents), et matcher par texte
  // seul terminerait a tort la mauvaise ligne (bug reel constate : suppression
  // du PD d'un code "AA4270V" d'une ligne a aussi termine une autre ligne qui
  // partageait ce meme code dans son numero_lot).
  const deletedCodeGroupes = new Map<string, Set<number | null>>();
  for (const row of historyLignes) {
    if (!row.code) continue;
    const groupes = deletedCodeGroupes.get(row.code) ?? new Set<number | null>();
    groupes.add(row.source_groupe_id);
    deletedCodeGroupes.set(row.code, groupes);
  }
  const sourceGroupeIds = new Set(
    historyLignes.map((row) => row.source_groupe_id).filter((id): id is number => id !== null)
  );

  const { error } = await supabaseServer
    .from("programme_dispatcher_history")
    .delete()
    .eq("groupe_id", groupeId);

  if (error) {
    throw new Error(error.message);
  }

  // Snapshot AVANT le futur update programme_termine/exclu_rapports (etat
  // reel a cet instant, jamais suppose "false") - necessaire pour qu'une
  // restauration remette exactement l'etat d'avant, meme si une de ces
  // lignes etait deja terminee/exclue pour une autre raison.
  let lignesTermineesAvant: {
    id: number;
    programme_termine: boolean | null;
    programme_termine_date: string | null;
    exclu_rapports: boolean | null;
  }[] = [];

  // Pas de lien direct (FK) entre l'historique PD et les lignes de
  // programme - 2 facons complementaires de retrouver les lignes source a
  // marquer terminees : par code (via numero_lot, ligne par ligne) et par
  // source_groupe_id (le programme entier). Le matching par groupe_id est
  // indispensable pour les lignes dont l'article n'a pas de code_manu/
  // code_auto configure (numero_lot reste NULL, invisibles au matching par
  // code) - sans lui elles resteraient indefiniment visibles sur le
  // Dashboard meme apres suppression de leur PD.
  if (deletedCodeGroupes.size > 0 || sourceGroupeIds.size > 0) {
    const matchingIds = new Set<number>();
    let from = 0;
    const pageSize = 1000;

    while (true) {
      const { data: ligneRows, error: ligneFetchError } = await supabaseServer
        .from("programme_lignes")
        .select("id, numero_lot, groupe_id")
        .range(from, from + pageSize - 1);

      if (ligneFetchError) {
        throw new Error(ligneFetchError.message);
      }

      const chunk = (ligneRows as { id: number; numero_lot: string | null; groupe_id: number }[] | null) ?? [];
      for (const row of chunk) {
        if (sourceGroupeIds.has(row.groupe_id)) {
          matchingIds.add(row.id);
          continue;
        }
        const codes = (row.numero_lot || "").split(",").map((code) => code.trim()).filter(Boolean);
        const codeMatch = codes.some((code) => {
          const groupes = deletedCodeGroupes.get(code);
          if (!groupes) return false;
          return [...groupes].some((groupeId) => groupeId === null || groupeId === row.groupe_id);
        });
        if (codeMatch) {
          matchingIds.add(row.id);
        }
      }

      if (chunk.length < pageSize) break;
      from += pageSize;
    }

    if (matchingIds.size > 0) {
      const matchingIdsArray = [...matchingIds];
      const { data: avantData, error: avantError } = await supabaseServer
        .from("programme_lignes")
        .select("id, programme_termine, programme_termine_date, exclu_rapports")
        .in("id", matchingIdsArray);

      if (avantError) {
        throw new Error(avantError.message);
      }
      lignesTermineesAvant = avantData ?? [];

      // Rien de reellement fabrique sur cette ligne (aucune entree vrac/
      // carton/emballage) - la marquer "programme_termine" laisserait une
      // fausse trace de production dans les rapports/indicateurs (statut
      // "Termine Manuel" alors que tout est a 0). Demande explicite de
      // l'utilisateur : "si je supprime il faut pas qu'il laisse trace
      // comme je pas fabrique, il faut qu'il efface partout" - on l'exclut
      // plutot des rapports/Dashboard (exclu_rapports), sans jamais
      // pretendre qu'elle est terminee. Une ligne avec au moins un debut de
      // production garde l'ancien comportement (programme_termine).
      const idsWithProduction = new Set<number>();
      for (const table of [
        "production_vrac_entries",
        "production_carton_entries",
        "production_emballage_entries",
      ] as const) {
        let from = 0;
        const pageSize = 1000;
        while (true) {
          const { data: entryRows, error: entryError } = await supabaseServer
            .from(table)
            .select("programme_ligne_id")
            .in("programme_ligne_id", matchingIdsArray)
            .range(from, from + pageSize - 1);

          if (entryError) {
            throw new Error(entryError.message);
          }

          const chunk = (entryRows as { programme_ligne_id: number }[] | null) ?? [];
          for (const row of chunk) {
            idsWithProduction.add(row.programme_ligne_id);
          }

          if (chunk.length < pageSize) break;
          from += pageSize;
        }
      }

      const idsSansProduction = matchingIdsArray.filter((id) => !idsWithProduction.has(id));
      const idsAvecProduction = matchingIdsArray.filter((id) => idsWithProduction.has(id));

      if (idsAvecProduction.length > 0) {
        const { error: updateError } = await supabaseServer
          .from("programme_lignes")
          .update({ programme_termine: true, programme_termine_date: new Date().toISOString() })
          .in("id", idsAvecProduction);

        if (updateError) {
          throw new Error(updateError.message);
        }
      }

      if (idsSansProduction.length > 0) {
        const { error: updateError } = await supabaseServer
          .from("programme_lignes")
          .update({ exclu_rapports: true })
          .in("id", idsSansProduction);

        if (updateError) {
          throw new Error(updateError.message);
        }
      }
    }
  }

  await logAudit({
    utilisateur: currentUser,
    module: "ProgrammeDispatcherHistory",
    action: "suppression",
    cible: historyLignes[0]?.code || `groupe ${groupeId}`,
    resume: `PD (${historyLignes.length} ligne(s)) supprime depuis Historique Programme Dispatcher`,
    avant: { historyLignes, lignesTermineesAvant },
  });

  revalidatePath("/historique-programme-dispatcher");
  revalidatePath("/production/suivi");
  revalidatePath("/production/suivi/dashboard");
  revalidatePath("/production/suivi/calendrier");
  redirect("/historique-programme-dispatcher");
}
