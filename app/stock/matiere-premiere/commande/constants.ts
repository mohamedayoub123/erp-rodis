export const STATUT_DOSSIER_MP_OPTIONS = [
  "Fabrication",
  "Depart",
  "Receptionne au port",
  "Receptionne Rodis",
] as const;

export type StatutDossierMp = (typeof STATUT_DOSSIER_MP_OPTIONS)[number];

// Mode de transport d'un dossier, choisi sur la liste (memes valeurs que la contrainte de la colonne mode_transport)
export const MODES_TRANSPORT = ["Conteneur", "Camion", "Avion", "Local"] as const;

export function statutDossierMpBadgeClass(statut: string) {
  switch (statut) {
    case "Fabrication":
      return "bg-slate-100 text-slate-800";
    case "Depart":
      return "bg-amber-100 text-amber-800";
    case "Receptionne au port":
      return "bg-sky-100 text-sky-800";
    case "Receptionne Rodis":
      return "bg-emerald-100 text-emerald-800";
    default:
      return "bg-slate-100 text-slate-800";
  }
}
