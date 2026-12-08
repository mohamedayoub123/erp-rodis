// Les motifs d'arret affiches dans la liste, par etape.

import type { ArretField, FabricationArretField, EmballageArretField } from "./types-liste";

export const ARRET_LABELS: { field: ArretField; label: string }[] = [
  { field: "arret_depot", label: "Arret depot" },
  { field: "arret_consommable_non_livre", label: "Arret consommable" },
  { field: "arret_manque_conditionnement", label: "Arret manque cond." },
  { field: "arret_manque_vrac", label: "Arret manque vrac" },
  { field: "arret_technique", label: "Arret technique" },
  { field: "arret_coupure_courant", label: "Arret coupure courant" },
  { field: "arret_raclage_vrac", label: "Arret raclage vrac" },
  { field: "arret_changement_lot", label: "Arret changement lot" },
  { field: "arret_flacons_nc", label: "Arret flacons NC" },
  { field: "arret_autre", label: "Autre arret" },
];

export const FABRICATION_ARRET_LABELS: { field: FabricationArretField; label: string }[] = [
  { field: "fabrication_arret_absence_air", label: "Absence d'air" },
  { field: "fabrication_arret_absence_vapeur", label: "Absence de vapeur" },
  { field: "fabrication_arret_attente_aspiration_aqueuse", label: "Attente aspiration aqueuse vers trimix" },
  { field: "fabrication_arret_attente_cuves_mobiles", label: "Attente de cuves mobiles" },
  { field: "fabrication_arret_attente_eau_osmosee", label: "Attente eau osmosee" },
  { field: "fabrication_arret_coupure_electrique", label: "Coupure electrique" },
  { field: "fabrication_arret_maintenance_plateforme", label: "Maintenance sur la plateforme" },
  { field: "fabrication_arret_manque_cuves_mobiles", label: "Manque de cuves mobiles" },
  { field: "fabrication_arret_probleme_pompe", label: "Probleme de la pompe" },
  { field: "fabrication_arret_probleme_ph", label: "Probleme de PH" },
  { field: "fabrication_arret_probleme_technique", label: "Probleme technique" },
];

export const EMBALLAGE_ARRET_LABELS: { field: EmballageArretField; label: string }[] = [
  { field: "emballage_arret_changement_bobine", label: "Arret changement bobine" },
  { field: "emballage_arret_technique", label: "Arret technique (emb.)" },
  { field: "emballage_arret_reglage", label: "Arret reglage" },
  { field: "emballage_arret_coupure", label: "Arret coupure" },
  { field: "emballage_arret_autre", label: "Autre arret (emb.)" },
];
