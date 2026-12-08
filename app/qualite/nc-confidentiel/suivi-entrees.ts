// Les entrees de suivi d'une NC (corrections, actions) et les statuts qui en decoulent.

import { type AttachmentFile, TABLE } from "./constantes";
import { supabaseServer } from "@/lib/supabase-server";
import { revalidatePath } from "next/cache";

// Correction/Action Corrective (AC) sont chacune une liste d'entrees datees
// (colonnes JSONB correction_entries/action_corrective_ac_entries) plutot
// qu'un seul champ texte - demande explicite : pouvoir en ajouter une 2eme,
// 3eme..., chacune avec ses propres fichiers joints (bouton visible
// directement sur la ligne, le texte multi-lignes une fois la ligne
// ouverte). Voir scripts/sql/add_correction_ac_entries_nc.sql.
export type CorrectionEntry = { id: string; texte: string; date: string; fichiers: AttachmentFile[] };

export type EntryField = "correction" | "action_corrective_ac";

function entriesColumn(field: EntryField): "correction_entries" | "action_corrective_ac_entries" {
  return field === "correction" ? "correction_entries" : "action_corrective_ac_entries";
}

export async function fetchEntries(ncId: number, field: EntryField): Promise<CorrectionEntry[]> {
  const column = entriesColumn(field);
  const { data } = await supabaseServer.from(TABLE).select(column).eq("id", ncId).maybeSingle();
  return ((data as Record<string, CorrectionEntry[]> | null)?.[column] ?? []) as CorrectionEntry[];
}

// Aucune des 3 dates de realisation n'est jamais tapee a la main - le code
// les deduit du passage (ou non) de chaque statut a sa valeur "fait" :
// statut_correction -> REALISEE, statut_ac -> REALISEE, statut_cloture ->
// CLOTUREE (les 2 precedents combines). NC a 2 etapes distinctes
// (Correction, puis Action Corrective) avant la cloture globale, chacune
// merite sa propre date - demande explicite. Ignore toujours la valeur
// envoyee par le navigateur, recalcule cote serveur a partir de l'etat REEL
// avant/apres - la seule source de verite fiable (meme principe que
// utilisateur_test_labo/date_saisie_test_labo ailleurs dans l'app).
export function estValeur(row: Record<string, string | number | null>, key: string, valeur: string): boolean {
  return String(row[key] ?? "").trim().toUpperCase() === valeur;
}

// Garde la date deja enregistree si le statut etait DEJA "fait" (ne
// re-tamponne pas a chaque save), remet a aujourd'hui si il vient tout
// juste de le devenir, efface si le statut est reparti en arriere
// (reouverture).
export function calculerDateRealisation(
  nouveauFait: boolean,
  ancienFait: boolean,
  ancienneDate: string | null,
  todayIso: string
): string | null {
  if (!nouveauFait) return null;
  return ancienFait ? (ancienneDate ?? todayIso) : todayIso;
}

export type AncienEtat = {
  id: number;
  statut_correction: string | null;
  statut_ac: string | null;
  statut_cloture: string | null;
  date_realisation_correction: string | null;
  date_realisation_ac: string | null;
  date_realisation: string | null;
};

// Statut correction/Statut AC ne sont plus tapes a la main (ni dans le
// tableau, ni sur la page detail) - demande explicite : "si je ecrit il
// faut que le statut arrive en cours, si y'a rien en attente, si y'a
// fichier joint sur tout il faut qu'il vienne realisee". Deduits de l'etat
// REEL des entrees (voir CorrectionEntry) a chaque ajout/modification/
// fichier joint ou retire : aucune entree -> "EN ATTENTE" (jamais vide -
// demande explicite : "il faut pas que ca vide, il faut EN ATTENTE") ; au
// moins une entree mais pas toutes avec un fichier -> "EN COURS" ; toutes
// les entrees ont au moins un fichier -> "REALISEE".
function computeStatutDepuisEntries(entries: CorrectionEntry[]): string {
  if (entries.length === 0) return "EN ATTENTE";
  return entries.every((entry) => entry.fichiers.length > 0) ? "REALISEE" : "EN COURS";
}

// Point d'entree UNIQUE pour toute mutation de correction_entries/
// action_corrective_ac_entries (ajout d'entree, modification de texte,
// fichier joint/retire) - recalcule Statut correction/Statut AC depuis
// l'etat des entrees, puis la cascade Statut cloture + les 3 dates de
// realisation (meme logique que saveNcConfidentielBatchAction), en une
// seule ecriture.
export async function saveEntriesAndRecomputeStatuses(
  ncId: number,
  field: EntryField,
  nextEntries: CorrectionEntry[]
): Promise<{ ok: boolean; message?: string }> {
  const { data: existing } = await supabaseServer
    .from(TABLE)
    .select(
      "statut_correction, statut_ac, statut_cloture, date_realisation_correction, date_realisation_ac, date_realisation, correction_entries, action_corrective_ac_entries"
    )
    .eq("id", ncId)
    .maybeSingle();
  const ancien = existing as
    | (Omit<AncienEtat, "id"> & {
        correction_entries: CorrectionEntry[] | null;
        action_corrective_ac_entries: CorrectionEntry[] | null;
      })
    | null;

  const correctionEntries = field === "correction" ? nextEntries : ancien?.correction_entries ?? [];
  const acEntries = field === "action_corrective_ac" ? nextEntries : ancien?.action_corrective_ac_entries ?? [];

  const statutCorrection = computeStatutDepuisEntries(correctionEntries);
  const statutAc = computeStatutDepuisEntries(acEntries);
  const statutCloture = statutCorrection === "REALISEE" && statutAc === "REALISEE" ? "CLOTUREE" : "EN COURS";

  const todayIso = new Date().toISOString().slice(0, 10);
  const dateCorrection = calculerDateRealisation(
    statutCorrection === "REALISEE",
    ancien?.statut_correction?.trim().toUpperCase() === "REALISEE",
    ancien?.date_realisation_correction ?? null,
    todayIso
  );
  const dateAc = calculerDateRealisation(
    statutAc === "REALISEE",
    ancien?.statut_ac?.trim().toUpperCase() === "REALISEE",
    ancien?.date_realisation_ac ?? null,
    todayIso
  );
  const dateCloture = calculerDateRealisation(
    statutCloture === "CLOTUREE",
    ancien?.statut_cloture?.trim().toUpperCase() === "CLOTUREE",
    ancien?.date_realisation ?? null,
    todayIso
  );

  const { error } = await supabaseServer
    .from(TABLE)
    .update({
      [entriesColumn(field)]: nextEntries,
      statut_correction: statutCorrection,
      statut_ac: statutAc,
      statut_cloture: statutCloture,
      date_realisation_correction: dateCorrection,
      date_realisation_ac: dateAc,
      date_realisation: dateCloture,
      updated_at: new Date().toISOString(),
    })
    .eq("id", ncId);

  if (error) {
    return { ok: false, message: error.message };
  }

  revalidatePath("/qualite/nc-confidentiel");
  revalidatePath(`/qualite/nc-confidentiel/${ncId}`);
  return { ok: true };
}
