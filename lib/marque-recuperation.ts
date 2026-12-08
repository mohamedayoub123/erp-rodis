// Texte present dans la remarque d'une ligne de programme quand la preparation de vrac donne plus de cartons que le
// besoin : au Dispatch, cette ligne garde sa quantite de cartons (le reste du vrac est a recuperer).
export const MARQUE_RECUPERATION = "reste du vrac a recuperer";

export function garderCartons(remarque: string | null | undefined): boolean {
  return String(remarque ?? "").toLowerCase().includes(MARQUE_RECUPERATION);
}

// Remarque des lignes creees par la planification automatique : "Planification auto - programme du jj/mm/aaaa", puis
// eventuellement " - " et la note de la ligne.
export const DEBUT_PLANIFICATION = "Planification auto - programme du ";

export function remarquePlanification(date: string, note: string | null): string {
  const [annee, mois, jour] = date.split("-");
  return `${DEBUT_PLANIFICATION}${jour}/${mois}/${annee}${note ? ` - ${note}` : ""}`;
}

export function lireRemarque(remarque: string | null | undefined): { programme: string | null; note: string | null } {
  const texte = String(remarque ?? "");
  const trouve = /^(Planification auto - programme du [0-9]{2}[/][0-9]{2}[/][0-9]{4})(?: - (.+))?$/.exec(texte);
  return trouve ? { programme: trouve[1], note: trouve[2] ?? null } : { programme: texte || null, note: null };
}
