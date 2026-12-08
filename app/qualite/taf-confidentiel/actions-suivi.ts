"use server";

// Les corrections d'une TAF et leurs fichiers.

import { type CorrectionEntry, saveTafCorrectionEntriesAndRecomputeStatut } from "./suivi-entrees";
import { getCurrentStockUser, canWritePageUser } from "@/lib/stock-auth";
import { supabaseServer } from "@/lib/supabase-server";
import { TABLE, BUCKET, type AttachmentFile } from "./constantes";
import { randomUUID } from "node:crypto";
import { sanitizeFileName } from "@/lib/nom-de-fichier";

export async function addTafCorrectionEntryAction(
  tafId: number,
  texte: string
): Promise<{ ok: boolean; message?: string; entry?: CorrectionEntry }> {
  const currentUser = await getCurrentStockUser();
  if (!(await canWritePageUser(currentUser, "qualiteTafConfidentiel"))) {
    return { ok: false, message: "Cet utilisateur ne peut pas ajouter d'entree." };
  }

  const { data: existing } = await supabaseServer
    .from(TABLE)
    .select("correction_entries")
    .eq("id", tafId)
    .maybeSingle();
  const currentEntries = ((existing as { correction_entries: CorrectionEntry[] | null } | null)
    ?.correction_entries ?? []) as CorrectionEntry[];

  const entry: CorrectionEntry = {
    id: randomUUID(),
    texte,
    date: new Date().toISOString().slice(0, 10),
    fichiers: [],
  };
  const nextEntries = [...currentEntries, entry];

  const result = await saveTafCorrectionEntriesAndRecomputeStatut(tafId, nextEntries);
  if (!result.ok) {
    return result;
  }
  return { ok: true, entry };
}

export async function updateTafCorrectionEntryTextAction(
  tafId: number,
  entryId: string,
  texte: string
): Promise<{ ok: boolean; message?: string }> {
  const currentUser = await getCurrentStockUser();
  if (!(await canWritePageUser(currentUser, "qualiteTafConfidentiel"))) {
    return { ok: false, message: "Cet utilisateur ne peut pas modifier cette entree." };
  }

  const { data: existing } = await supabaseServer
    .from(TABLE)
    .select("correction_entries")
    .eq("id", tafId)
    .maybeSingle();
  const currentEntries = ((existing as { correction_entries: CorrectionEntry[] | null } | null)
    ?.correction_entries ?? []) as CorrectionEntry[];
  const nextEntries = currentEntries.map((e) => (e.id === entryId ? { ...e, texte } : e));

  return saveTafCorrectionEntriesAndRecomputeStatut(tafId, nextEntries);
}

export async function createTafCorrectionEntryUploadSlotAction(
  tafId: number,
  entryId: string,
  fileName: string
): Promise<{ ok: boolean; message?: string; path?: string; signedUrl?: string }> {
  const currentUser = await getCurrentStockUser();
  if (!(await canWritePageUser(currentUser, "qualiteTafConfidentiel"))) {
    return { ok: false, message: "Cet utilisateur ne peut pas ajouter de fichier." };
  }
  if (!tafId) {
    return { ok: false, message: "Ligne invalide." };
  }

  const path = `taf-confidentiel/${tafId}/correction/${entryId}/${Date.now()}-${sanitizeFileName(fileName)}`;
  const { data, error } = await supabaseServer.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data) {
    return { ok: false, message: error?.message || "Impossible de preparer l'envoi." };
  }

  return { ok: true, path, signedUrl: data.signedUrl };
}

export async function confirmTafCorrectionEntryUploadAction(
  tafId: number,
  entryId: string,
  files: AttachmentFile[]
): Promise<{ ok: boolean; message?: string; files?: AttachmentFile[] }> {
  const currentUser = await getCurrentStockUser();
  if (!(await canWritePageUser(currentUser, "qualiteTafConfidentiel"))) {
    return { ok: false, message: "Cet utilisateur ne peut pas ajouter de fichier." };
  }
  if (!tafId || files.length === 0) {
    return { ok: false, message: "Rien a enregistrer." };
  }

  const { data: existing } = await supabaseServer
    .from(TABLE)
    .select("correction_entries")
    .eq("id", tafId)
    .maybeSingle();
  const currentEntries = ((existing as { correction_entries: CorrectionEntry[] | null } | null)
    ?.correction_entries ?? []) as CorrectionEntry[];
  const nextEntries = currentEntries.map((e) =>
    e.id === entryId ? { ...e, fichiers: [...e.fichiers, ...files] } : e
  );

  const result = await saveTafCorrectionEntriesAndRecomputeStatut(tafId, nextEntries);
  if (!result.ok) {
    return result;
  }
  return { ok: true, files };
}

export async function deleteTafCorrectionEntryFileAction(
  tafId: number,
  entryId: string,
  path: string
): Promise<{ ok: boolean; message?: string }> {
  const currentUser = await getCurrentStockUser();
  if (!(await canWritePageUser(currentUser, "qualiteTafConfidentiel"))) {
    return { ok: false, message: "Cet utilisateur ne peut pas supprimer ce fichier." };
  }

  const { error: removeError } = await supabaseServer.storage.from(BUCKET).remove([path]);
  if (removeError) {
    return { ok: false, message: removeError.message };
  }

  const { data: existing } = await supabaseServer
    .from(TABLE)
    .select("correction_entries")
    .eq("id", tafId)
    .maybeSingle();
  const currentEntries = ((existing as { correction_entries: CorrectionEntry[] | null } | null)
    ?.correction_entries ?? []) as CorrectionEntry[];
  const nextEntries = currentEntries.map((e) =>
    e.id === entryId ? { ...e, fichiers: e.fichiers.filter((f) => f.path !== path) } : e
  );

  return saveTafCorrectionEntriesAndRecomputeStatut(tafId, nextEntries);
}
