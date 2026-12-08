// Resume des lignes affichees d'un Dispatcher (sans acces a la base).

export function uniqueDatesFrom(rows: { date_jour: string | null }[]) {
  return [...new Set(rows.map((row) => row.date_jour).filter((date): date is string => !!date))].sort();
}

export function countProgrammesByChaine(rows: { chaine: string | null }[]) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = row.chaine || "-";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], "fr", { numeric: true }));
}

// Les programmes « Programme par ligne » (PL<n>.<annee>) derriere les lignes affichees. Repose sur groupe_id,
// rempli seulement depuis l'ajout de cette colonne : les lignes plus anciennes ne sont pas comptees. Un
// programme supprime depuis (Historique programme) n'a plus de code PL et n'est plus compte non plus, sinon
// « PL » annoncerait un programme qui n'existe plus.
export function listDistinctPlCodes(rows: { groupe_id: number | null }[], plCodeByGroupeId: Map<number, string>) {
  const groupeIds = new Set(
    rows.map((row) => row.groupe_id).filter((id): id is number => id !== null && plCodeByGroupeId.has(id))
  );
  return [...groupeIds].map((id) => plCodeByGroupeId.get(id)!).sort();
}

export function listDistinctRemarques(rows: { groupe_id: number | null }[], remarqueByGroupeId: Map<number, string>) {
  const groupeIds = new Set(
    rows.map((row) => row.groupe_id).filter((id): id is number => id !== null && remarqueByGroupeId.has(id))
  );
  return [...new Set([...groupeIds].map((id) => remarqueByGroupeId.get(id)!))];
}
