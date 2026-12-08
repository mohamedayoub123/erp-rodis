// Petits calculs sur les dates, partages entre les modules.

// Nombre de mois "calendaires" entre deux dates : du 31 janvier au 1er fevrier = 1 mois (les jours ne comptent pas).
export function monthsBetween(fromDate: Date, toDate: Date) {
  return (
    (toDate.getFullYear() - fromDate.getFullYear()) * 12 +
    (toDate.getMonth() - fromDate.getMonth())
  );
}
