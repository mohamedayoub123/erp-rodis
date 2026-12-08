// Toutes les valeurs differentes (non vides) d'une colonne texte, sur la table entiere : pour remplir les menus
// de recherche, qui doivent proposer meme ce que le filtre de la page a masque.
import { supabaseServer } from "@/lib/supabase-server";
import { lireToutesLesLignes } from "@/lib/lire-toutes-les-lignes";

export async function lireValeursDistinctes(table: string, colonne: string) {
  const { rows, error } = await lireToutesLesLignes<Record<string, string | null>>((from, to) =>
    supabaseServer.from(table).select(colonne).range(from, to)
  );

  const values = new Set<string>();
  for (const row of rows) {
    const value = row[colonne];
    if (value) values.add(value);
  }

  return { values: [...values], error };
}
