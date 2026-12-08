// Un dossier d'import matiere premiere est designe par ses deux numeros (4D et ERP) : la cle qui sert a les rapprocher.
export function dossierKey(nDoss4d: string | null, nDossErp: string | null) {
  return `${nDoss4d ?? ""}|||${nDossErp ?? ""}`;
}
