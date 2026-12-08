import { supabaseServer } from "@/lib/supabase-server";

// Liste vivante (pas figee) des "Processus concerne" reellement presents
// dans NC Confidentiel + TAF Confidentiel - demande explicite (autoriser
// par processus) : reflete toujours le catalogue reel plutot qu'une liste
// codee en dur qui se perimerait des qu'un nouveau processus apparait.
export async function fetchDistinctProcessus(): Promise<string[]> {
  const [{ data: ncRows }, { data: tafRows }] = await Promise.all([
    supabaseServer.from("qualite_nc_confidentiel").select("processus_concerne"),
    supabaseServer.from("qualite_taf_confidentiel").select("processus_concerne"),
  ]);
  const set = new Set<string>();
  for (const row of [...(ncRows ?? []), ...(tafRows ?? [])] as { processus_concerne: string | null }[]) {
    const value = (row.processus_concerne ?? "").trim();
    if (value) set.add(value);
  }
  return [...set].sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }));
}
