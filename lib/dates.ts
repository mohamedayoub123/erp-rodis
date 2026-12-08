// Petits calculs sur les dates, partages entre les modules (aucun import serveur : utilisable partout).

// Nombre de mois "calendaires" entre deux dates : du 31 janvier au 1er fevrier = 1 mois (les jours ne comptent pas).
export function monthsBetween(fromDate: Date, toDate: Date) {
  return (
    (toDate.getFullYear() - fromDate.getFullYear()) * 12 +
    (toDate.getMonth() - fromDate.getMonth())
  );
}

// Aujourd'hui, "aaaa-mm-jj".
export function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

// Le mois en cours, "aaaa-mm".
export function moisActuel() {
  return new Date().toISOString().slice(0, 7);
}

// Du 1er du mois en cours a aujourd'hui.
export function currentMonthRange() {
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth(), 1);
  return { fromIso: from.toISOString().slice(0, 10), toIso: now.toISOString().slice(0, 10) };
}

// Aujourd'hui moins 3 mois, "aaaa-mm-jj" : la periode affichee par defaut (sans recherche) dans les rapports de production.
export function ilYaTroisMois() {
  const threeMonthsAgo = new Date();
  threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);
  return threeMonthsAgo.toISOString().slice(0, 10);
}

// "aaaa-mm-jj..." -> "aaaa-mm" ("" si pas de date).
export function getMonthKey(value: string | null) {
  if (!value) return "";
  return value.slice(0, 7);
}

// "2026-03" -> "03/26"
export function formatMoisCourt(monthKey: string) {
  const [year, month] = monthKey.split("-");
  if (!year || !month) return monthKey;
  return `${month}/${year.slice(2)}`;
}

// "2026-03" -> "mars 2026"
export function formatMoisLong(monthKey: string) {
  const [year, month] = monthKey.split("-");
  if (!year || !month) return monthKey;
  const date = new Date(Number(year), Number(month) - 1, 1);
  return new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" }).format(date);
}

// Nombre de jours entre deux dates "aaaa-mm-jj..." (l'heure ne compte pas).
export function joursEntre(fromValue: string, toValue: string) {
  const fromDate = new Date(`${fromValue.slice(0, 10)}T00:00:00`);
  const toDate = new Date(`${toValue.slice(0, 10)}T00:00:00`);
  return Math.round((toDate.getTime() - fromDate.getTime()) / 86400000);
}

// L'annee et le mois en cours, en nombres.
export function moisCourant() {
  const maintenant = new Date();
  return { annee: maintenant.getFullYear(), mois: maintenant.getMonth() + 1 };
}

// "aaaa-mm-jj..." coupe en annee, mois, jour.
export function splitIso(value: string) {
  const [year = "", month = "", day = ""] = (value || "").slice(0, 10).split("-");
  return { year, month, day };
}
