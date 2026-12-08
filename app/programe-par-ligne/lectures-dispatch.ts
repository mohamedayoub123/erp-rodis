// Les lectures du Dispatch.

import type { ArticleFullInfo } from "./types-dispatch";
import { supabaseServer } from "@/lib/supabase-server";
import type { MachineCapacite } from "@/lib/machine-capacite";
import { fetchCapacitesMachines } from "@/lib/machine-capacite-server";

export async function fetchArticleInfoMap(articleIds: number[]): Promise<Map<number, ArticleFullInfo>> {
  const map = new Map<number, ArticleFullInfo>();
  if (articleIds.length === 0) return map;

  const { data } = await supabaseServer
    .from("articles")
    .select(
      "id, gamme, type_article, code_manu, code_auto, contenance, piece_par_carton, max_vrac_auto, vrac_max_manuel, min_vrac, vrac_article_id"
    )
    .in("id", articleIds);

  for (const row of (data as ArticleFullInfo[] | null) ?? []) {
    map.set(row.id, row);
  }

  return map;
}

// Capacites des machines (voir lib/machine-capacite.ts), les memes que la
// grille "Programme par ligne" : Min / Max ecrits sur les machines et
// capacites saisies produit par produit.
export async function fetchMachineCapaciteMap(): Promise<Map<string, MachineCapacite>> {
  const capacites = await fetchCapacitesMachines();
  return new Map(capacites.map((capacite) => [`${capacite.machineId}::${capacite.articleId}`, capacite]));
}

// Nom des machines Fabrication choisies sur les lignes - sert uniquement au
// message d'avertissement quand une machine n'a pas de Min / Max (voir
// buildDispatcherDraftRows).
export async function fetchMachineNameMap(machineIds: number[]): Promise<Map<number, string>> {
  const map = new Map<number, string>();
  if (machineIds.length === 0) return map;

  const { data } = await supabaseServer.from("machines").select("id, nom").in("id", machineIds);
  for (const row of (data ?? []) as { id: number; nom: string }[]) {
    map.set(row.id, row.nom);
  }

  return map;
}

// Tous les codes deja utilises quelque part dans le systeme (numero_lot_detail
// de toute ligne non exclue des rapports) - sert UNIQUEMENT a prevenir
// l'utilisateur quand un code genere existe deja ailleurs (voir
// generateAutoCodes), jamais a changer la numerotation : "Code par article"
// fait toujours foi (demande explicite : un vieux programme jamais confirme
// et jamais produit - ex DA0554V/DA0555V d'un programme d'aout - ne doit pas
// faire sauter des numeros au prochain programme). Les lignes du programme
// en cours de dispatch (excludeLigneIds) ne comptent pas : sinon redispatcher
// un programme deja enregistre se signalerait lui-meme.
export async function fetchAllUsedCodes(excludeLigneIds: number[]): Promise<Set<string>> {
  const used = new Set<string>();
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("programme_lignes")
      .select("id, numero_lot_detail, exclu_rapports")
      .order("id")
      .range(from, from + pageSize - 1);

    if (error) break;

    const chunk =
      (data as { id: number; numero_lot_detail: { code: string }[] | null; exclu_rapports: boolean | null }[] | null) ??
      [];
    for (const row of chunk) {
      if (row.exclu_rapports) continue;
      if (excludeLigneIds.includes(row.id)) continue;
      for (const entry of row.numero_lot_detail ?? []) {
        if (entry.code) used.add(entry.code);
      }
    }

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return used;
}
