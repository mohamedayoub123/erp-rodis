// Un dossier Import est reconnu par ses deux numeros (4D et ERP).

export function cleDossier(nDoss4d: string | null, nDossErp: string | null) {
  return `${nDoss4d ?? ""}|||${nDossErp ?? ""}`;
}
