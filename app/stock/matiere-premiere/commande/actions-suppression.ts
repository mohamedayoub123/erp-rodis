"use server";

// Supprimer un evenement, un dossier ou une ligne de BC d'un dossier.

import { requireDeleteAccess, revalidateCommandeMpPages } from "./droits";
import { supabaseServer } from "@/lib/supabase-server";
import { releaseStockForImportEvenements, type ImportEvenementForCleanup } from "./liberer-stock";
import { parseOptionalText } from "@/lib/lire-formulaire";

// Supprime un seul evenement d'import (une ligne de "Historique des
// imports") - si c'etait une Reception, retire aussi le stock credite et
// remet la ligne de commande a "Stand".
export async function deleteImportEvenementAction(formData: FormData) {
  await requireDeleteAccess();

  const importId = Number(String(formData.get("import_id") || "0"));

  if (!importId) {
    throw new Error("Import invalide.");
  }

  const { data: importRow, error: fetchError } = await supabaseServer
    .from("bons_commande_mp_imports")
    .select("id, bc_ligne_id, lot_stock_id")
    .eq("id", importId)
    .maybeSingle();

  if (fetchError || !importRow) {
    throw new Error("Import introuvable.");
  }

  await releaseStockForImportEvenements([importRow as ImportEvenementForCleanup]);

  const { error } = await supabaseServer.from("bons_commande_mp_imports").delete().eq("id", importId);

  if (error) {
    throw new Error(error.message);
  }

  revalidateCommandeMpPages();
}

// Supprime tout un dossier Import (tous les evenements qui partagent le
// meme doss. 4D/ERP), le stock credite par ses receptions, et son suivi de
// statut - pour effacer un dossier cree par erreur.
export async function deleteDossierImportsAction(formData: FormData) {
  await requireDeleteAccess();

  const nDoss4d = parseOptionalText(formData, "n_doss_4d");
  const nDossErp = parseOptionalText(formData, "n_doss_erp");

  let query = supabaseServer.from("bons_commande_mp_imports").select("id, bc_ligne_id, lot_stock_id");
  query = nDoss4d ? query.eq("n_doss_4d_import", nDoss4d) : query.is("n_doss_4d_import", null);
  query = nDossErp ? query.eq("n_doss_erp_import", nDossErp) : query.is("n_doss_erp_import", null);
  const { data: importRows, error: fetchError } = await query;

  if (fetchError) {
    throw new Error(fetchError.message);
  }

  const rows = (importRows ?? []) as ImportEvenementForCleanup[];
  await releaseStockForImportEvenements(rows);

  if (rows.length > 0) {
    const { error } = await supabaseServer
      .from("bons_commande_mp_imports")
      .delete()
      .in("id", rows.map((row) => row.id));

    if (error) {
      throw new Error(error.message);
    }
  }

  let statutQuery = supabaseServer.from("dossiers_import_mp_statut").delete();
  statutQuery = nDoss4d ? statutQuery.eq("n_doss_4d", nDoss4d) : statutQuery.is("n_doss_4d", null);
  statutQuery = nDossErp ? statutQuery.eq("n_doss_erp", nDossErp) : statutQuery.is("n_doss_erp", null);
  await statutQuery;

  revalidateCommandeMpPages();
}

// Retire une ligne de commande de CE dossier Import uniquement - supprime
// les evenements d'import qui la relient a ce doss. 4D/ERP (et le stock
// credite par une eventuelle reception parmi eux), mais PAS la ligne de
// commande elle-meme : sa quantite commandee reste intacte sur le BC, et
// "reste a importer" remonte tout seul puisqu'il se recalcule a partir des
// evenements restants. Supprimer completement la ligne (et sa quantite) se
// fait depuis le detail du BC (bc/actions.ts deleteCommandeBcLigneAction),
// pas depuis cette vue Import qui n'est qu'un regroupement par dossier.
export async function deleteBcLigneFromDossierAction(formData: FormData) {
  await requireDeleteAccess();

  const bcId = Number(String(formData.get("bc_id") || "0"));
  const nDoss4d = parseOptionalText(formData, "n_doss_4d");
  const nDossErp = parseOptionalText(formData, "n_doss_erp");

  if (!bcId) {
    throw new Error("Ligne invalide.");
  }

  let query = supabaseServer
    .from("bons_commande_mp_imports")
    .select("id, bc_ligne_id, lot_stock_id")
    .eq("bc_ligne_id", bcId);
  query = nDoss4d ? query.eq("n_doss_4d_import", nDoss4d) : query.is("n_doss_4d_import", null);
  query = nDossErp ? query.eq("n_doss_erp_import", nDossErp) : query.is("n_doss_erp_import", null);
  const { data: importRows } = await query;

  const rows = (importRows ?? []) as ImportEvenementForCleanup[];
  await releaseStockForImportEvenements(rows);

  if (rows.length > 0) {
    const { error } = await supabaseServer
      .from("bons_commande_mp_imports")
      .delete()
      .in("id", rows.map((row) => row.id));

    if (error) {
      throw new Error(error.message);
    }
  }

  revalidateCommandeMpPages();
}
