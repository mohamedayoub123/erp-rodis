"use server";

// Les lignes TAF : creer, enregistrer, completer, supprimer.

import { getCurrentStockUser, canWritePageUser, canDeletePageUser } from "@/lib/stock-auth";
import { saisiParDisponible } from "../saisi-par";
import { supabaseServer } from "@/lib/supabase-server";
import { TABLE, type AttachmentFile, BUCKET } from "./constantes";
import { parseOptionalText } from "@/lib/lire-formulaire";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { AuditRow } from "../audit-table";
import {
  type CorrectionEntry,
  computeStatutTaf,
  calculerDateRealisation,
  computeTxProgression,
  messageErreurTaf,
} from "./suivi-entrees";
import { randomUUID } from "node:crypto";
import { ecrireNumeros, peutModifierNumero, preparerNumeros } from "../numeros-modifies";

// Champs de creation initiale (Audit, Constat, Processus/Service concerne,
// Norme/Chapitre) sur une page dediee plutot qu'une ligne vide ajoutee
// directement dans le tableau - demande explicite, meme principe que
// /qualite/nc-confidentiel/nouvelle. Qui/Delais/Commentaire/T1-T4 restent
// remplis ensuite depuis la page detail (voir updateTafConfidentielDetailAction).
export async function createTafConfidentielAction(formData: FormData): Promise<void> {
  const currentUser = await getCurrentStockUser();
  if (!(await canWritePageUser(currentUser, "qualiteTafConfidentiel"))) {
    throw new Error("Cet utilisateur ne peut pas ajouter de TAF.");
  }

  // "Saisi par" : toujours l'utilisateur connecte, pose par le serveur (jamais envoye par le navigateur)
  const saisiPar = (await saisiParDisponible()) ? { saisi_par: currentUser } : {};
  const { error } = await supabaseServer.from(TABLE).insert({
    audit: parseOptionalText(formData, "audit"),
    constat: parseOptionalText(formData, "constat"),
    processus_concerne: parseOptionalText(formData, "processus_concerne"),
    service_concerne: parseOptionalText(formData, "service_concerne"),
    norme_concernee: parseOptionalText(formData, "norme_concernee"),
    chapitre: parseOptionalText(formData, "chapitre"),
    sous_chapitre: parseOptionalText(formData, "sous_chapitre"),
    sous_sous_chapitre: parseOptionalText(formData, "sous_sous_chapitre"),
    // Sans T1-T4, computeStatutDepuisT1T4/computeTxProgression valent
    // "PAS D'ACTION"/"0%" - pose directement ces valeurs a la creation
    // plutot que de laisser statut/tx_progression a null jusqu'a la
    // premiere sauvegarde depuis la page detail.
    statut: "PAS D'ACTION",
    tx_progression: "0%",
    ...saisiPar,
  });

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath("/qualite/taf-confidentiel");
  redirect("/qualite/taf-confidentiel");
}

export async function saveTafConfidentielBatchAction(
  rows: AuditRow[]
): Promise<{ ok: boolean; message?: string; insertedIds?: number[] }> {
  const currentUser = await getCurrentStockUser();
  if (!(await canWritePageUser(currentUser, "qualiteTafConfidentiel"))) {
    return { ok: false, message: "Cet utilisateur ne peut pas modifier ce tableau." };
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const toUpdate = rows.filter((r) => r.id !== null);
  // created_at reste gere par la base (colonne existante, jamais ecrasee
  // par une valeur re-soumise depuis l'affichage) - retire de tous les
  // objets avant ecriture, insertion comme mise a jour.
  const saisiPar = (await saisiParDisponible()) ? { saisi_par: currentUser } : {};
  // saisi_par est retire des lignes envoyees par le navigateur (colonne d'affichage) : pose par le serveur seulement
  const toInsert = rows.filter((r) => r.id === null).map(({ id, created_at, saisi_par, ...rest }) => rest);

  const numeros = await preparerNumeros(TABLE, toUpdate, peutModifierNumero(currentUser));
  if (!numeros.ok) {
    return { ok: false, message: numeros.message };
  }

  // Seule felicite modifie les autres colonnes : pour un administrateur, on n'ecrit que les numeros changes.
  if (currentUser !== "felicite" && toInsert.length === 0) {
    const erreur = await ecrireNumeros(TABLE, numeros.modifies);
    if (erreur) {
      return { ok: false, message: erreur };
    }
    revalidatePath("/qualite/taf-confidentiel");
    return { ok: true, insertedIds: [] };
  }

  if (toUpdate.length > 0) {
    const ids = toUpdate.map((r) => r.id as number);
    const { data: existingRows } = await supabaseServer
      .from(TABLE)
      .select("id, statut, date_realisation, correction_entries")
      .in("id", ids);
    const existingById = new Map(
      (
        (existingRows ?? []) as {
          id: number;
          statut: string | null;
          date_realisation: string | null;
          correction_entries: CorrectionEntry[] | null;
        }[]
      ).map((r) => [r.id, r])
    );

    const payload = toUpdate.map((r) => {
      const { created_at, saisi_par, ...rest } = r;
      const ancien = existingById.get(r.id as number);
      const correctionEntries = ancien?.correction_entries ?? [];
      const statut = computeStatutTaf(r, correctionEntries);
      const nouveauCloture = statut === "CLOTUREE";
      const ancienCloture = ancien?.statut?.trim().toUpperCase() === "CLOTUREE";
      const dateRealisation = calculerDateRealisation(
        nouveauCloture,
        ancienCloture,
        ancien?.date_realisation ?? null,
        todayIso
      );
      return {
        ...rest,
        // une ligne effacee entre-temps n est plus dans la base : son numero envoye est garde
        numero: numeros.valeurs.has(r.id as number) ? numeros.valeurs.get(r.id as number) : rest.numero,
        statut,
        tx_progression: computeTxProgression(r),
        date_realisation: dateRealisation,
        updated_at: new Date().toISOString(),
      };
    });

    const { error } = await supabaseServer.from(TABLE).upsert(payload, { onConflict: "id" });
    if (error) {
      return { ok: false, message: error.message };
    }
  }

  let insertedIds: number[] = [];
  if (toInsert.length > 0) {
    const payload = toInsert.map((r) => {
      const statut = computeStatutTaf(r, []);
      return {
        ...r,
        ...saisiPar,
        statut,
        tx_progression: computeTxProgression(r),
        date_realisation: statut === "CLOTUREE" ? todayIso : null,
      };
    });
    const { data, error } = await supabaseServer.from(TABLE).insert(payload).select("id");
    if (error) {
      return { ok: false, message: error.message };
    }
    insertedIds = (data ?? []).map((row) => (row as { id: number }).id);
  }

  revalidatePath("/qualite/taf-confidentiel");
  return { ok: true, insertedIds };
}

// Champs de suivi (Qui, Delais, Commentaire, T1-T4) modifies depuis la page
// dediee /qualite/taf-confidentiel/[id] - saisie plus confortable en
// formulaire vertical plein ecran que dans les cellules etroites du tableau
// (demande explicite), en plus de l'edition en ligne qui reste disponible.
// Statut/date_realisation sont recalcules ici a chaque sauvegarde depuis
// T1-T4 ET l'etat actuel de Correction (voir computeStatutTaf plus haut) -
// seul point d'entree possible pour modifier T1-T4, donc seul endroit ou
// Statut peut changer pour cette moitie du calcul (l'autre moitie, les
// entrees Correction, passe par saveTafCorrectionEntriesAndRecomputeStatut
// plus bas).
const DETAIL_FIELD_KEYS = ["qui", "delais", "commentaire", "t1", "t2", "t3", "t4"] as const;

export async function updateTafConfidentielDetailAction(formData: FormData): Promise<void> {
  const currentUser = await getCurrentStockUser();
  if (!(await canWritePageUser(currentUser, "qualiteTafConfidentiel"))) {
    throw new Error("Cet utilisateur ne peut pas modifier ce TAF.");
  }

  const id = Number(formData.get("id"));
  if (!id) {
    throw new Error("TAF invalide.");
  }

  const payload: Record<string, string | null> = {};
  for (const key of DETAIL_FIELD_KEYS) {
    payload[key] = parseOptionalText(formData, key);
  }

  const { data: existing } = await supabaseServer
    .from(TABLE)
    .select("statut, date_realisation, correction_entries")
    .eq("id", id)
    .maybeSingle();
  const ancien = existing as {
    statut: string | null;
    date_realisation: string | null;
    correction_entries: CorrectionEntry[] | null;
  } | null;

  // Texte de correction laisse dans le formulaire : nouvelle entree tapee (`nouvelle_correction`) et/ou entree existante ouverte en
  // modification (`correction_texte_<id>`) - sans ca, le bouton Enregistrer du bas ignorait ce qui etait ecrit dans Correction
  // (seul "+ Ajouter une entree" / le petit "Enregistrer" de l'entree le sauvegardaient).
  const entrees: CorrectionEntry[] = (ancien?.correction_entries ?? []).map((entry) => ({ ...entry }));
  let entreesChangees = false;
  for (const [cle, valeur] of formData.entries()) {
    if (!cle.startsWith("correction_texte_")) continue;
    const texte = String(valeur ?? "").trim();
    const entree = entrees.find((e) => e.id === cle.slice("correction_texte_".length));
    if (entree && texte && texte !== entree.texte) {
      entree.texte = texte;
      entreesChangees = true;
    }
  }
  const nouvelleCorrection = parseOptionalText(formData, "nouvelle_correction");
  if (nouvelleCorrection) {
    entrees.push({ id: randomUUID(), texte: nouvelleCorrection, date: new Date().toISOString().slice(0, 10), fichiers: [] });
    entreesChangees = true;
  }

  const statut = computeStatutTaf(payload, entrees);
  const ancienCloture = String(ancien?.statut ?? "").trim().toUpperCase() === "CLOTUREE";
  const todayIso = new Date().toISOString().slice(0, 10);
  const dateRealisation = calculerDateRealisation(
    statut === "CLOTUREE",
    ancienCloture,
    ancien?.date_realisation ?? null,
    todayIso
  );

  const updatePayload: Record<string, string | null | CorrectionEntry[]> = {
    ...payload,
    statut,
    tx_progression: computeTxProgression(payload),
    date_realisation: dateRealisation,
    updated_at: new Date().toISOString(),
    ...(entreesChangees ? { correction_entries: entrees } : {}),
  };

  const { error } = await supabaseServer.from(TABLE).update(updatePayload).eq("id", id);

  if (error) {
    // Retour sur la page du TAF avec le vrai message (un throw d'une Server Action donne la page "Une erreur s'est produite")
    redirect(`/qualite/taf-confidentiel/${id}?erreur=${encodeURIComponent(messageErreurTaf(error.message))}`);
  }

  revalidatePath("/qualite/taf-confidentiel");
  revalidatePath(`/qualite/taf-confidentiel/${id}`);
  redirect("/qualite/taf-confidentiel");
}

export async function deleteTafConfidentielRowAction(id: number): Promise<void> {
  const currentUser = await getCurrentStockUser();
  if (!(await canDeletePageUser(currentUser, "qualiteTafConfidentiel"))) {
    throw new Error("Cet utilisateur ne peut pas supprimer cette ligne.");
  }

  // Retire aussi les fichiers du bucket avant de supprimer la ligne, sinon
  // ils restent orphelins (jamais nettoyes, jamais revisibles nulle part).
  const { data: existing } = await supabaseServer.from(TABLE).select("pieces_jointes").eq("id", id).maybeSingle();
  const files = ((existing as { pieces_jointes: AttachmentFile[] } | null)?.pieces_jointes ?? []) as AttachmentFile[];
  if (files.length > 0) {
    await supabaseServer.storage.from(BUCKET).remove(files.map((f) => f.path));
  }

  const { error } = await supabaseServer.from(TABLE).delete().eq("id", id);
  if (error) {
    throw new Error(error.message);
  }

  revalidatePath("/qualite/taf-confidentiel");
}
