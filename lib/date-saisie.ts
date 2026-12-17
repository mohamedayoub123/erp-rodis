// Bornes des dates tapees a la main (programmes, Transfer Orders) : une annee mal tapee (20206, 2062) ne doit plus passer,
// ni etre recopiee ensuite sur les transferts et les mouvements de stock.
// Du 1er janvier de l'annee derniere au 31 decembre de l'annee prochaine.
// Sans import serveur : utilise par des pages, des composants du navigateur et des actions.

export function bornesDateSaisie(aujourdhui: Date = new Date()): { min: string; max: string } {
  const annee = aujourdhui.getFullYear();
  return { min: `${annee - 1}-01-01`, max: `${annee + 1}-12-31` };
}

// jour = "aaaa-mm-jj" : faux aussi pour une date qui n'existe pas (31 fevrier)
export function dateSaisieValide(jour: string, aujourdhui?: Date): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(jour)) return false;
  const date = new Date(`${jour}T12:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== jour) return false;
  const { min, max } = bornesDateSaisie(aujourdhui);
  return jour >= min && jour <= max;
}

export function messageDateSaisie(aujourdhui?: Date): string {
  const { min, max } = bornesDateSaisie(aujourdhui);
  return `Date incorrecte : verifie le jour et l'annee (entre ${min.slice(0, 4)} et ${max.slice(0, 4)}).`;
}
