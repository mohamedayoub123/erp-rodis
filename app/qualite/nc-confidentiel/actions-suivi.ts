"use server";

// Les entrees de suivi d'une NC et leurs fichiers.

import { type EntryField, type CorrectionEntry, fetchEntries, saveEntriesAndRecomputeStatuses } from "./suivi-entrees";
import { getCurrentStockUser, canWritePageUser } from "@/lib/stock-auth";
import { randomUUID } from "node:crypto";
import { sanitizeFileName } from "@/lib/nom-de-fichier";
import { supabaseServer } from "@/lib/supabase-server";
import { BUCKET, type AttachmentFile } from "./constantes";

// Ajoute une nouvelle entree datee (Correction ou Action Corrective) - voir
// CorrectionEntry plus haut. Chaque appel AJOUTE, ne remplace jamais les
// entrees existantes.
export async function addNcEntryAction(
  ncId: number,
  field: EntryField,
  texte: string
): Promise<{ ok: boolean; message?: string; entry?: CorrectionEntry }> {
  const currentUser = await getCurrentStockUser();
  if (!(await canWritePageUser(currentUser, "qualiteNcConfidentiel"))) {
    return { ok: false, message: "Cet utilisateur ne peut pas modifier cette NC." };
  }

  const trimmed = texte.trim();
  if (!ncId || !trimmed) {
    return { ok: false, message: "Texte vide." };
  }

  const entry: CorrectionEntry = {
    id: randomUUID(),
    texte: trimmed,
    date: new Date().toISOString().slice(0, 10),
    fichiers: [],
  };
  const nextEntries = [...(await fetchEntries(ncId, field)), entry];

  const result = await saveEntriesAndRecomputeStatuses(ncId, field, nextEntries);
  if (!result.ok) {
    return result;
  }

  return { ok: true, entry };
}

// Modifie le texte d'une entree DEJA existante (ouvrir la ligne pour la
// corriger) - demande explicite ("il faut que je peux modifier si je rentre
// sur le ligne"). Ne touche jamais a la date (garde la date de creation de
// l'entree) ni aux fichiers deja joints.
export async function updateNcEntryTextAction(
  ncId: number,
  field: EntryField,
  entryId: string,
  texte: string
): Promise<{ ok: boolean; message?: string }> {
  const currentUser = await getCurrentStockUser();
  if (!(await canWritePageUser(currentUser, "qualiteNcConfidentiel"))) {
    return { ok: false, message: "Cet utilisateur ne peut pas modifier cette NC." };
  }

  const trimmed = texte.trim();
  if (!ncId || !entryId || !trimmed) {
    return { ok: false, message: "Texte vide." };
  }

  const currentEntries = await fetchEntries(ncId, field);
  const nextEntries = currentEntries.map((entry) => (entry.id === entryId ? { ...entry, texte: trimmed } : entry));

  return saveEntriesAndRecomputeStatuses(ncId, field, nextEntries);
}

// Meme principe que createNcConfidentielUploadSlotAction/confirmNcConfidentielUploadAction
// (upload direct au Storage via lien signe), mais range le fichier dans les
// fichiers de CETTE entree precise plutot que dans pieces_jointes au niveau
// de la ligne entiere.
export async function createNcEntryUploadSlotAction(
  ncId: number,
  field: EntryField,
  entryId: string,
  fileName: string
): Promise<{ ok: boolean; message?: string; path?: string; signedUrl?: string }> {
  const currentUser = await getCurrentStockUser();
  if (!(await canWritePageUser(currentUser, "qualiteNcConfidentiel"))) {
    return { ok: false, message: "Cet utilisateur ne peut pas ajouter de fichier." };
  }
  if (!ncId || !entryId) {
    return { ok: false, message: "Entree invalide." };
  }

  const path = `nc-confidentiel/${ncId}/${field}/${entryId}/${Date.now()}-${sanitizeFileName(fileName)}`;
  const { data, error } = await supabaseServer.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data) {
    return { ok: false, message: error?.message || "Impossible de preparer l'envoi." };
  }

  return { ok: true, path, signedUrl: data.signedUrl };
}

export async function confirmNcEntryUploadAction(
  ncId: number,
  field: EntryField,
  entryId: string,
  files: AttachmentFile[]
): Promise<{ ok: boolean; message?: string; files?: AttachmentFile[] }> {
  const currentUser = await getCurrentStockUser();
  if (!(await canWritePageUser(currentUser, "qualiteNcConfidentiel"))) {
    return { ok: false, message: "Cet utilisateur ne peut pas ajouter de fichier." };
  }
  if (!ncId || !entryId || files.length === 0) {
    return { ok: false, message: "Rien a enregistrer." };
  }

  const currentEntries = await fetchEntries(ncId, field);
  const nextEntries = currentEntries.map((entry) =>
    entry.id === entryId ? { ...entry, fichiers: [...entry.fichiers, ...files] } : entry
  );

  const result = await saveEntriesAndRecomputeStatuses(ncId, field, nextEntries);
  if (!result.ok) {
    return result;
  }

  return { ok: true, files };
}

// Reutilise getNcConfidentielFileUrlAction (plus haut) pour VOIR un fichier
// d'entree - generique sur un chemin Storage, sans notion de ligne/entree.

export async function deleteNcEntryFileAction(
  ncId: number,
  field: EntryField,
  entryId: string,
  path: string
): Promise<{ ok: boolean; message?: string }> {
  const currentUser = await getCurrentStockUser();
  if (!(await canWritePageUser(currentUser, "qualiteNcConfidentiel"))) {
    return { ok: false, message: "Cet utilisateur ne peut pas supprimer ce fichier." };
  }

  const { error: removeError } = await supabaseServer.storage.from(BUCKET).remove([path]);
  if (removeError) {
    return { ok: false, message: removeError.message };
  }

  const currentEntries = await fetchEntries(ncId, field);
  const nextEntries = currentEntries.map((entry) =>
    entry.id === entryId ? { ...entry, fichiers: entry.fichiers.filter((f) => f.path !== path) } : entry
  );

  return saveEntriesAndRecomputeStatuses(ncId, field, nextEntries);
}
