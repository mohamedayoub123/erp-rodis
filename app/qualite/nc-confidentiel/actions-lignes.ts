"use server";

// Les lignes NC : enregistrer, creer, completer, supprimer.

import type { AuditRow } from "../audit-table";
import { getCurrentStockUser, canWritePageUser, canDeletePageUser } from "@/lib/stock-auth";
import { saisiParDisponible } from "../saisi-par";
import { supabaseServer } from "@/lib/supabase-server";
import { TABLE, type AttachmentFile, BUCKET } from "./constantes";
import { type AncienEtat, calculerDateRealisation, estValeur } from "./suivi-entrees";
import { synchroniserCompteursDepuisNumeros, genererProchainNumero } from "./numeros";
import { revalidatePath } from "next/cache";
import { parseOptionalText } from "@/lib/lire-formulaire";
import { redirect } from "next/navigation";
import { ecrireNumeros, peutModifierNumero, preparerNumeros } from "../numeros-modifies";

export async function saveNcConfidentielBatchAction(
  rows: AuditRow[]
): Promise<{ ok: boolean; message?: string; insertedIds?: number[] }> {
  const currentUser = await getCurrentStockUser();
  if (!(await canWritePageUser(currentUser, "qualiteNcConfidentiel"))) {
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
    await synchroniserCompteursDepuisNumeros(numeros.modifies);
    revalidatePath("/qualite/nc-confidentiel");
    return { ok: true, insertedIds: [] };
  }

  if (toUpdate.length > 0) {
    const ids = toUpdate.map((r) => r.id as number);
    const { data: existingRows } = await supabaseServer
      .from(TABLE)
      .select("id, statut_correction, statut_ac, statut_cloture, date_realisation_correction, date_realisation_ac, date_realisation")
      .in("id", ids);
    const existingById = new Map(((existingRows ?? []) as AncienEtat[]).map((r) => [r.id, r]));

    const payload = toUpdate.map((r) => {
      const { created_at, saisi_par, ...rest } = r;
      const ancien = existingById.get(r.id as number);

      const dateCorrection = calculerDateRealisation(
        estValeur(r, "statut_correction", "REALISEE"),
        ancien?.statut_correction?.trim().toUpperCase() === "REALISEE",
        ancien?.date_realisation_correction ?? null,
        todayIso
      );
      const dateAc = calculerDateRealisation(
        estValeur(r, "statut_ac", "REALISEE"),
        ancien?.statut_ac?.trim().toUpperCase() === "REALISEE",
        ancien?.date_realisation_ac ?? null,
        todayIso
      );
      const dateCloture = calculerDateRealisation(
        estValeur(r, "statut_cloture", "CLOTUREE"),
        ancien?.statut_cloture?.trim().toUpperCase() === "CLOTUREE",
        ancien?.date_realisation ?? null,
        todayIso
      );

      return {
        ...rest,
        // une ligne effacee entre-temps n est plus dans la base : son numero envoye est garde
        numero: numeros.valeurs.has(r.id as number) ? numeros.valeurs.get(r.id as number) : rest.numero,
        date_realisation_correction: dateCorrection,
        date_realisation_ac: dateAc,
        date_realisation: dateCloture,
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
    const payload = toInsert.map((r) => ({
      ...r,
      ...saisiPar,
      date_realisation_correction: estValeur(r, "statut_correction", "REALISEE") ? todayIso : null,
      date_realisation_ac: estValeur(r, "statut_ac", "REALISEE") ? todayIso : null,
      date_realisation: estValeur(r, "statut_cloture", "CLOTUREE") ? todayIso : null,
    }));
    const { data, error } = await supabaseServer.from(TABLE).insert(payload).select("id");
    if (error) {
      return { ok: false, message: error.message };
    }
    insertedIds = (data ?? []).map((row) => (row as { id: number }).id);
  }

  await synchroniserCompteursDepuisNumeros(rows);

  revalidatePath("/qualite/nc-confidentiel");
  return { ok: true, insertedIds };
}

export async function createNcConfidentielAction(formData: FormData): Promise<void> {
  const currentUser = await getCurrentStockUser();
  if (!(await canWritePageUser(currentUser, "qualiteNcConfidentiel"))) {
    throw new Error("Cet utilisateur ne peut pas ajouter de NC.");
  }

  const audit = parseOptionalText(formData, "audit");
  const numero = await genererProchainNumero(audit ?? "");
  // "Saisi par" : toujours l'utilisateur connecte, pose par le serveur (jamais envoye par le navigateur)
  const saisiPar = (await saisiParDisponible()) ? { saisi_par: currentUser } : {};

  const { error } = await supabaseServer.from(TABLE).insert({
    audit,
    numero,
    constat: parseOptionalText(formData, "constat"),
    classe: parseOptionalText(formData, "classe"),
    processus_concerne: parseOptionalText(formData, "processus_concerne"),
    service_concerne: parseOptionalText(formData, "service_concerne"),
    norme_concernee: parseOptionalText(formData, "norme_concernee"),
    chapitre: parseOptionalText(formData, "chapitre"),
    sous_chapitre: parseOptionalText(formData, "sous_chapitre"),
    sous_sous_chapitre: parseOptionalText(formData, "sous_sous_chapitre"),
    // Sans entree, computeStatutDepuisEntries([]) vaut "EN ATTENTE" - pose
    // directement cette valeur a la creation (pas d'entree possible avant
    // que la ligne existe) plutot que de laisser statut_correction/statut_ac
    // a null jusqu'au premier ajout d'entree (rendu vide/"-" dans le
    // tableau, contraire a la regle "jamais vide, EN ATTENTE si rien").
    statut_correction: "EN ATTENTE",
    statut_ac: "EN ATTENTE",
    statut_cloture: "EN COURS",
    ...saisiPar,
  });

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath("/qualite/nc-confidentiel");
  redirect("/qualite/nc-confidentiel");
}

// Champs de suivi modifies depuis la page dediee /qualite/nc-confidentiel/[id]
// - saisie plus confortable en formulaire vertical plein ecran que dans les
// cellules etroites du tableau (demande explicite). Correction et Action
// Corrective ne sont PAS dans cette liste - ce sont desormais des listes
// d'entrees (voir addNcEntryAction plus bas), pas de simples champs texte.
// Statut correction/Statut AC/Statut cloture ne sont PAS non plus dans ce
// formulaire - demande explicite ("si je ecrit il faut que le statut
// arrive en cours... si y'a fichier joint sur tout il faut qu'il vienne
// realisee") : deduits automatiquement de l'etat des entrees (voir
// computeStatutDepuisEntries/saveEntriesAndRecomputeStatuses), plus jamais
// choisis a la main nulle part.
const DETAIL_FIELD_KEYS = [
  "responsable_correction",
  "delais_correction",
  "commentaire",
  "analyse_causes",
  "responsable_ac",
  "delais_ac",
  "commentaire2",
  "methode_mesure_efficacite_ac",
  "mesure_efficacite_ac",
  "realise_par",
  "commentaire3",
] as const;

export async function updateNcConfidentielDetailAction(formData: FormData): Promise<void> {
  const currentUser = await getCurrentStockUser();
  if (!(await canWritePageUser(currentUser, "qualiteNcConfidentiel"))) {
    throw new Error("Cet utilisateur ne peut pas modifier cette NC.");
  }

  const id = Number(formData.get("id"));
  if (!id) {
    throw new Error("NC invalide.");
  }

  const payload: Record<string, string | null> = {};
  for (const key of DETAIL_FIELD_KEYS) {
    payload[key] = parseOptionalText(formData, key);
  }

  const { error } = await supabaseServer
    .from(TABLE)
    .update({ ...payload, updated_at: new Date().toISOString() })
    .eq("id", id);

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath("/qualite/nc-confidentiel");
  revalidatePath(`/qualite/nc-confidentiel/${id}`);
  redirect("/qualite/nc-confidentiel");
}

export async function deleteNcConfidentielRowAction(id: number): Promise<void> {
  const currentUser = await getCurrentStockUser();
  if (!(await canDeletePageUser(currentUser, "qualiteNcConfidentiel"))) {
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

  revalidatePath("/qualite/nc-confidentiel");
}
