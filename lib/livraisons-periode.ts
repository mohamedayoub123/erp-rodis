import { supabaseServer } from "@/lib/supabase-server";
import { fetchAllRowsFirstPageCount } from "@/lib/fetch-all-rows-parallel";
import { lignesSortieDeLaNote } from "@/lib/livraisons-client-codes";

// Cartons LIVRES sur une periode, tous clients, par article (rapport "Eau / Base / MP par type", bouton Livraison).
//
// Meme source et memes regles que "Livraison par client" (lib/livraisons-client-codes.ts) : les SORTIES de lots_stock (qte_sortie > 0)
// dont la note porte une ligne SORTIEWEB / SORTIEIMPORT avec un "livre pour" (une sortie sans client, comme "A VIDER", n'est pas une
// livraison). Une note a une seule ligne : la quantite du mouvement fait foi ; plusieurs lignes : la quantite de chaque ligne.
// La date d'une livraison est celle de sa ligne de sortie, sinon celle du mouvement.

const DATE_ISO = /^\d{4}-\d{2}-\d{2}$/;

type SortieLue = { id: number; article_id: number | null; date_jour: string | null; qte_sortie: number | string | null; note: string | null };

// Cartons livres par article entre dateDebut et dateFin (comprises)
export async function lireCartonsLivres(dateDebut: string, dateFin: string): Promise<Map<number, number>> {
  // Lecture sur la date du mouvement ; la date de la ligne de sortie est ensuite verifiee (jamais apres la date du mouvement)
  const sorties = await fetchAllRowsFirstPageCount<SortieLue>(
    (debut, fin, avecCompte) =>
      supabaseServer
        .from("lots_stock")
        .select("id, article_id, date_jour, qte_sortie, note", avecCompte ? { count: "exact" } : undefined)
        .gt("qte_sortie", 0)
        .gte("date_jour", dateDebut)
        .lte("date_jour", dateFin)
        .order("id", { ascending: true })
        .range(debut, fin) as unknown as PromiseLike<{ data: SortieLue[] | null; count?: number | null; error: { message: string } | null }>,
    1000
  );

  const parArticle = new Map<number, number>();
  for (const sortie of sorties) {
    if (!sortie.article_id) continue;
    const lignes = lignesSortieDeLaNote(sortie.note);
    for (const ligne of lignes) {
      const jour = ligne.date ?? String(sortie.date_jour ?? "").slice(0, 10);
      if (!DATE_ISO.test(jour) || jour < dateDebut || jour > dateFin) continue;
      const quantite = lignes.length === 1 ? Number(sortie.qte_sortie ?? 0) : ligne.quantite;
      if (!(quantite > 0)) continue;
      parArticle.set(sortie.article_id, (parArticle.get(sortie.article_id) ?? 0) + quantite);
    }
  }
  return parArticle;
}
