// PostgREST plafonne chaque reponse a ~1000 lignes, quel que soit le .range() demande : un seul appel
// .range(0, 19999) semble tout couvrir mais ne rend qu'une partie des lignes. On lit donc page apres page
// jusqu'a la derniere.
//
// En cas d'erreur, la lecture s'arrete et rend l'erreur avec les lignes deja lues : a l'appelant de
// choisir (tout jeter, lever une exception, ou garder le debut).
//
// Voir aussi lib/fetch-all-rows-parallel.ts quand la table est grosse et que les pages peuvent partir ensemble.
export async function lireToutesLesLignes<T>(
  lirePage: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  pageSize = 1000
): Promise<{ rows: T[]; error: { message: string } | null }> {
  const rows: T[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await lirePage(from, from + pageSize - 1);
    if (error) return { rows, error };

    const chunk = (data as T[] | null) ?? [];
    rows.push(...chunk);

    if (chunk.length < pageSize) return { rows, error: null };
    from += pageSize;
  }
}
