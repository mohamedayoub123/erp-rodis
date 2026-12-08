import type { LigneQuantites } from "./quantites-fin-programme";
import { supabaseServer } from "@/lib/supabase-server";

// Ce que les historiques « Fin programme » lisent et affichent de la meme facon.

export type LigneRow = LigneQuantites & {
  zone: string | null;
  chaine: string | null;
  produit: string | null;
  date_jour: string | null;
};

export async function fetchLignesByIds(ids: number[]): Promise<LigneRow[]> {
  if (ids.length === 0) return [];
  const rows: LigneRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("programme_lignes")
      .select("id, zone, chaine, produit, date_jour, numero_lot, numero_lot_detail, vrac_a_fabriquer, qt_carton")
      .in("id", ids)
      .range(from, from + pageSize - 1);

    if (error) break;

    const chunk = (data ?? []) as LigneRow[];
    rows.push(...chunk);
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

// Fins "automatiques" faites par un nettoyage des lignes sans quantite, pas par une personne : jamais comptees dans le rapport d'ecarts.
export const NETTOYAGE_AUTO = "nettoyage_lignes_sans_quantite";

export function libelleUtilisateur(utilisateur: string | null) {
  if (!utilisateur) return "Non enregistre (avant le 19/08/2026)";
  if (utilisateur === NETTOYAGE_AUTO) return "Nettoyage automatique";
  return utilisateur;
}
