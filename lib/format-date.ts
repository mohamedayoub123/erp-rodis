// Format unique pour tout le systeme : JJ-MM-AAAA. L'ancre T00:00:00 evite
// qu'une date "YYYY-MM-DD" (minuit UTC) ne recule d'un jour une fois relue
// en heure locale dans un fuseau derriere UTC.
export function formatDate(value: string | null | undefined): string {
  if (!value) return "-";
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return "-";
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = date.getFullYear();
  return `${day}-${month}-${year}`;
}

// Pour "Date de saisie" (l'horodatage REEL d'un enregistrement, ex:
// created_at) - distinct de formatDate qui affiche une date CHOISIE par
// l'utilisateur (ex: date_jour) sans heure. Garde l'heure locale exacte,
// pas d'ancre a minuit ici puisque value est un vrai timestamp avec heure.
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = date.getFullYear();
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${day}-${month}-${year} ${hours}:${minutes}`;
}

// "JJ-MM-AAAA 14h05" (pages du cout de l'eau).
export function formaterDateHeure(iso: string | null) {
  if (!iso) return "-";
  const d = new Date(iso);
  const jj = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${jj}-${mm}-${d.getFullYear()} ${hh}h${mi}`;
}

// Aujourd'hui, JJ-MM-AAAA (en-tete des PDF).
export function dateDuJour() {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${d.getFullYear()}`;
}

// Le jour d'un horodatage a l'heure locale, JJ-MM-AAAA (historiques des programmes).
export function formaterJourLocal(value: string) {
  const date = new Date(value);
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = date.getFullYear();
  return `${day}-${month}-${year}`;
}
