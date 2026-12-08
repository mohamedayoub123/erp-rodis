// Rapport capacite des machines : les lectures en base et la periode.

import { supabaseServer } from "@/lib/supabase-server";

type MachineRow = { id: number; nom: string; zone: string | null; type: string | null };

type LigneActive = {
  id: number;
  zone: string;
  chaine: string;
  produit: string | null;
  date_jour: string;
  article_id: number | null;
};

type RapportMachineRow = { programme_ligne_id: number; machine: string | null };

type ArticleTypeRow = { id: number; type_article: string | null };

const MAX_RANGE_DAYS = 366;

export function daysBetweenInclusive(startIso: string, endIso: string): string[] {
  const days: string[] = [];
  const cursor = new Date(`${startIso}T00:00:00`);
  const last = new Date(`${endIso}T00:00:00`);
  let guard = 0;
  while (cursor <= last && guard <= MAX_RANGE_DAYS) {
    days.push(cursor.toISOString().slice(0, 10));
    cursor.setDate(cursor.getDate() + 1);
    guard += 1;
  }
  return days;
}

export async function fetchAllMachines(): Promise<MachineRow[]> {
  const rows: MachineRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("machines")
      .select("id, nom, zone, type")
      .range(from, from + pageSize - 1);

    if (error) break;

    const chunk = (data ?? []) as MachineRow[];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

export async function fetchLignesInRange(dateDebut: string, dateFin: string): Promise<LigneActive[]> {
  const rows: LigneActive[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("programme_lignes")
      .select("id, zone, chaine, produit, date_jour, article_id")
      .gte("date_jour", dateDebut)
      .lte("date_jour", dateFin)
      .eq("exclu_rapports", false)
      .range(from, from + pageSize - 1);

    if (error) break;

    const chunk = (data ?? []) as LigneActive[];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

export async function fetchArticleTypes(articleIds: number[]): Promise<Map<number, string | null>> {
  const map = new Map<number, string | null>();
  if (articleIds.length === 0) return map;

  const { data, error } = await supabaseServer
    .from("articles")
    .select("id, type_article")
    .in("id", articleIds);

  if (error) return map;

  for (const row of (data ?? []) as ArticleTypeRow[]) {
    map.set(row.id, row.type_article);
  }

  return map;
}

export async function fetchRapportsMachine(ligneIds: number[]): Promise<RapportMachineRow[]> {
  if (ligneIds.length === 0) return [];

  const rows: RapportMachineRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("production_rapports")
      .select("programme_ligne_id, machine")
      .in("programme_ligne_id", ligneIds)
      .not("machine", "is", null)
      .range(from, from + pageSize - 1);

    if (error) break;

    const chunk = (data ?? []) as RapportMachineRow[];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}
