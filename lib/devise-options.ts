// Constante partagee entre composants client (selecteurs) et server actions
// (validation) - reste dans un module SANS "use client" : un export simple
// depuis un fichier "use client" devient une reference client (pas la
// valeur reelle) quand une server action l'importe, et ".includes" plante.
export const DEVISE_OPTIONS = ["FCFA", "USD", "EUR"] as const;

// Une devise inconnue ou absente vaut FCFA.
export function resolveDevise(value: string | null | undefined) {
  return (DEVISE_OPTIONS as readonly string[]).includes(value || "") ? (value as string) : "FCFA";
}
