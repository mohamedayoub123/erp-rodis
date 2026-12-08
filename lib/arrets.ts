// Les 10 motifs d'arret saisis en Conditionnement (minutes), colonnes de production_carton_entries.
export const CHAMPS_ARRET = [
  "arret_depot",
  "arret_consommable_non_livre",
  "arret_manque_conditionnement",
  "arret_manque_vrac",
  "arret_technique",
  "arret_coupure_courant",
  "arret_raclage_vrac",
  "arret_changement_lot",
  "arret_flacons_nc",
  "arret_autre",
] as const;
