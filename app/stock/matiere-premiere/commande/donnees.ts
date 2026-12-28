// Commandes matiere premiere : les lectures en base et le regroupement par dossier.

import { lireLignesBc, lireStatutsDossiers } from "../lectures";
import { supabaseServer } from "@/lib/supabase-server";
import { lireToutesLesLignes } from "@/lib/lire-toutes-les-lignes";
import { dossierKey } from "@/lib/dossier-import-mp";

export type ImportRow = {
  id: number;
  bc_ligne_id: number;
  quantite_importee: number;
  n_doss_4d_import: string | null;
  n_doss_erp_import: string | null;
  date_import: string | null;
  lot_stock_id: number | null;
};

type DossierStatutRow = {
  n_doss_4d: string | null;
  n_doss_erp: string | null;
  statut: string;
  date_prevue_reception: string | null;
};

export type BcLigneInfo = {
  id: number;
  code: string;
  article_label: string | null;
};

export const fetchAllBcLigneInfo = async () => (await lireLignesBc<BcLigneInfo>("id, code, article_label", null)).rows;

export type DossierGroup = {
  nDoss4d: string | null;
  nDossErp: string | null;
  nbArticles: number;
  quantiteTotale: number;
  dateRecente: string | null;
  statut: string;
  datePrevueReception: string | null;
  modeTransport: string | null;
  // Depart prevu / arrivee prevue : "aaaa-mm-01" (seuls le mois et l'annee comptent)
  etd: string | null;
  eta: string | null;
  codes: string[];
  articles: string[];
};

// Trie sur le NUMERO du dossier 4D (ex: "D 20260538" -> 20260538), pas sur
// la date recente - demande explicite : une seule date_import erronee (ex:
// saisie en 2027 au lieu de 2026) faisait sinon remonter tout un dossier en
// tete de liste, meme un dossier ancien deja receptionne. "Sans dossier"
// (nDoss4d null) part toujours en dernier.
export function doss4dSortValue(nDoss4d: string | null): number {
  if (!nDoss4d) return -1;
  const match = nDoss4d.match(/\d+/);
  return match ? Number(match[0]) : -1;
}

export async function fetchAllImports() {
  const rows: ImportRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("bons_commande_mp_imports")
      .select("id, bc_ligne_id, quantite_importee, n_doss_4d_import, n_doss_erp_import, date_import, lot_stock_id")
      .order("date_import", { ascending: false })
      .range(from, from + pageSize - 1);

    if (error) return { rows, error };

    const chunk = (data ?? []) as ImportRow[];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return { rows, error: null };
}

export const fetchAllDossierStatuts = () => lireStatutsDossiers<DossierStatutRow>();

// Mode de transport choisi pour chaque dossier. Lu a part des statuts : tant que la colonne n'existe pas
// (add_mode_transport_dossiers_import_mp.sql pas lance), les statuts doivent continuer a s'afficher.
export async function lireModesTransport() {
  const { rows, error } = await lireToutesLesLignes<{ n_doss_4d: string | null; n_doss_erp: string | null; mode_transport: string | null }>(
    (from, to) => supabaseServer.from("dossiers_import_mp_statut").select("n_doss_4d, n_doss_erp, mode_transport").order("id").range(from, to)
  );
  const parDossier = new Map<string, string>();
  for (const row of rows) {
    if (row.mode_transport) parDossier.set(dossierKey(row.n_doss_4d, row.n_doss_erp), row.mode_transport);
  }
  return { parDossier, erreur: error ? error.message : null };
}

// ETD / ETA de chaque dossier, lus a part pour la meme raison (add_etd_eta_dossiers_import_mp.sql).
export async function lireMoisPrevus() {
  const { rows, error } = await lireToutesLesLignes<{ n_doss_4d: string | null; n_doss_erp: string | null; etd: string | null; eta: string | null }>(
    (from, to) => supabaseServer.from("dossiers_import_mp_statut").select("n_doss_4d, n_doss_erp, etd, eta").order("id").range(from, to)
  );
  const parDossier = new Map<string, { etd: string | null; eta: string | null }>();
  for (const row of rows) {
    if (row.etd || row.eta) parDossier.set(dossierKey(row.n_doss_4d, row.n_doss_erp), { etd: row.etd, eta: row.eta });
  }
  return { parDossier, erreur: error ? error.message : null };
}
