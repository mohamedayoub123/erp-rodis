// Les corrections d'une TAF, son statut et sa progression.

import { type AttachmentFile, TABLE } from "./constantes";
import { supabaseServer } from "@/lib/supabase-server";
import { revalidatePath } from "next/cache";

export type CorrectionEntry = { id: string; texte: string; date: string; fichiers: AttachmentFile[] };

const T1_T4_KEYS = ["t1", "t2", "t3", "t4"] as const;

function t1t4Total(row: Record<string, string | number | null>): number {
  return T1_T4_KEYS.reduce((sum, key) => {
    const n = parseFloat(String(row[key] ?? "").replace(",", "."));
    return sum + (Number.isFinite(n) ? n : 0);
  }, 0);
}

// Statut n'est plus tape a la main nulle part (tableau ni page detail) -
// meme demande/logique que NC Confidentiel (Statut correction/Statut AC,
// voir nc-confidentiel/suivi-entrees.ts), deduit de l'etat REEL de T1-T4 ET de la
// colonne Correction (liste d'entrees + fichiers, meme principe que NC) -
// demande explicite : "le statut ca va agir avec lui [Correction]". Les DEUX
// doivent etre complets pour CLOTUREE (T1-T4 a 100% ET Correction avec au
// moins une entree, toutes avec un fichier joint) - meme logique que
// statut_cloture sur NC (REALISEE sur Correction ET sur Action Corrective).
// Un progres sur l'un des deux (mais pas les deux completes) -> "EN COURS".
// Aucun progres nulle part -> "PAS D'ACTION" (jamais vide).
export function computeStatutTaf(
  row: Record<string, string | number | null>,
  correctionEntries: CorrectionEntry[]
): string {
  const total = t1t4Total(row);
  const t1t4Complete = total >= 0.999;
  const correctionComplete =
    correctionEntries.length > 0 && correctionEntries.every((entry) => entry.fichiers.length > 0);

  if (t1t4Complete && correctionComplete) return "CLOTUREE";
  if (total > 0 || correctionEntries.length > 0) return "EN COURS";
  return "PAS D'ACTION";
}

// "date_realisation" n'est jamais tapee a la main - le code la deduit du
// passage (ou non) de statut a CLOTUREE, meme principe que
// utilisateur_test_labo/date_saisie_test_labo ailleurs dans l'app. Ignore
// toujours la valeur envoyee par le navigateur, recalcule cote serveur a
// partir de l'etat REEL avant/apres - la seule source de verite fiable.
// Garde la date deja enregistree si le statut etait DEJA "cloturee" (ne
// re-tamponne pas a chaque save), remet a aujourd'hui si il vient tout
// juste de le devenir, efface si le statut est reparti en arriere
// (reouverture) - meme principe que calculerDateRealisation dans
// nc-confidentiel/suivi-entrees.ts.
export function calculerDateRealisation(
  nouveauCloture: boolean,
  ancienCloture: boolean,
  ancienneDate: string | null,
  todayIso: string
): string | null {
  if (!nouveauCloture) return null;
  return ancienCloture ? (ancienneDate ?? todayIso) : todayIso;
}

// Tx de progression n'est plus tape a la main non plus - meme raison que
// Statut : deduit directement de T1-T4 (leur somme), jamais une valeur
// separee qui pourrait se desynchroniser de l'etat reel. Reste base sur
// T1-T4 seul (pas Correction) - c'est Statut qui combine les deux.
export function computeTxProgression(row: Record<string, string | number | null>): string {
  const pct = Math.round(Math.min(1, Math.max(0, t1t4Total(row))) * 100);
  return `${pct}%`;
}

// La colonne Correction (correction_entries) est creee par scripts/sql/add_correction_entries_taf.sql : tant que ce SQL n'a pas ete
// lance dans Supabase, toute ecriture de Correction echoue - message clair a la place de la page d'erreur generique.
export function messageErreurTaf(message: string): string {
  return /correction_entries/.test(message)
    ? "La colonne Correction n'existe pas encore dans la base : lance le SQL add_correction_entries_taf.sql dans Supabase. Rien n'a ete enregistre."
    : message;
}

// Colonne Correction - meme principe que Correction/Action Corrective sur NC
// Confidentiel (liste d'entrees datees + fichiers joints, voir
// nc-confidentiel/suivi-entrees.ts) mais un seul champ ici (pas d'Action
// Corrective distincte sur TAF). Point d'entree UNIQUE pour toute mutation
// de correction_entries (ajout, modification de texte, fichier joint/
// retire) - recalcule Statut/date_realisation depuis T1-T4 (deja en base) +
// l'etat des entrees, en une seule ecriture (demande explicite : "le statut
// ca va agir avec lui").
export async function saveTafCorrectionEntriesAndRecomputeStatut(
  tafId: number,
  nextEntries: CorrectionEntry[]
): Promise<{ ok: boolean; message?: string }> {
  const { data: existing } = await supabaseServer
    .from(TABLE)
    .select("t1, t2, t3, t4, statut, date_realisation")
    .eq("id", tafId)
    .maybeSingle();
  const ancien = existing as {
    t1: string | null;
    t2: string | null;
    t3: string | null;
    t4: string | null;
    statut: string | null;
    date_realisation: string | null;
  } | null;

  const statut = computeStatutTaf(ancien ?? {}, nextEntries);
  const ancienCloture = String(ancien?.statut ?? "").trim().toUpperCase() === "CLOTUREE";
  const todayIso = new Date().toISOString().slice(0, 10);
  const dateRealisation = calculerDateRealisation(
    statut === "CLOTUREE",
    ancienCloture,
    ancien?.date_realisation ?? null,
    todayIso
  );

  const { error } = await supabaseServer
    .from(TABLE)
    .update({
      correction_entries: nextEntries,
      statut,
      date_realisation: dateRealisation,
      updated_at: new Date().toISOString(),
    })
    .eq("id", tafId);

  if (error) {
    return { ok: false, message: messageErreurTaf(error.message) };
  }

  revalidatePath("/qualite/taf-confidentiel");
  revalidatePath(`/qualite/taf-confidentiel/${tafId}`);
  return { ok: true };
}
