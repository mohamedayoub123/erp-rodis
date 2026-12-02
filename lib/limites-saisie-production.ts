// Limites de saisie du bouton "+" (nouvelle fiche hors programme) du Dashboard, Conditionnement ET Emballage.
// Seuls les admins (mayoub / ayoub) peuvent depasser.

// Nombre maximum de cartons pour UNE fiche "+".
export const MAX_CARTONS_FICHE_PLUS = 6;

// Nombre maximum de fiches "+" pour un MEME code (N de lot), par etape (Conditionnement / Emballage), tous utilisateurs confondus.
export const MAX_FICHES_PLUS_PAR_CODE = 2;

// Utilisateurs (en plus des admins) qui n'ont PAS ces maximums : ni limite de cartons par fiche "+", ni limite du nombre de fiches "+" par code.
// Au Conditionnement, la saisie reste refusee quand le vrac du code ne peut pas faire les cartons saisis (voir
// messageSiVracInsuffisantFichePlus dans lib/conditionnement-codes-vrac.ts).
export const UTILISATEURS_SANS_LIMITE_PLUS = ["aziz"];

export function sansLimiteFichePlus(utilisateur: string | null | undefined): boolean {
  return !!utilisateur && UTILISATEURS_SANS_LIMITE_PLUS.includes(utilisateur.trim().toLowerCase());
}
