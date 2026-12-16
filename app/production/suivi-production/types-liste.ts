// Les types de la liste « Suivi production ».

export type ArretField =
  | "arret_depot"
  | "arret_consommable_non_livre"
  | "arret_manque_conditionnement"
  | "arret_manque_vrac"
  | "arret_technique"
  | "arret_coupure_courant"
  | "arret_raclage_vrac"
  | "arret_changement_lot"
  | "arret_flacons_nc"
  | "arret_autre";

export type FabricationArretField =
  | "fabrication_arret_absence_air"
  | "fabrication_arret_absence_vapeur"
  | "fabrication_arret_attente_aspiration_aqueuse"
  | "fabrication_arret_attente_cuves_mobiles"
  | "fabrication_arret_attente_eau_osmosee"
  | "fabrication_arret_coupure_electrique"
  | "fabrication_arret_maintenance_plateforme"
  | "fabrication_arret_manque_cuves_mobiles"
  | "fabrication_arret_probleme_pompe"
  | "fabrication_arret_probleme_ph"
  | "fabrication_arret_probleme_technique";

export type EmballageArretField =
  | "emballage_arret_changement_bobine"
  | "emballage_arret_technique"
  | "emballage_arret_reglage"
  | "emballage_arret_coupure"
  | "emballage_arret_autre";

export type LigneRow = {
  id: number;
  zone: string;
  chaine: string;
  produit: string | null;
  numero_lot: string | null;
  numero_lot_detail: { code: string; qt_vrac: number | null; qt_carton: number | null }[] | null;
  date_jour: string;
  vrac_a_fabriquer: number | null;
  qt_carton: number | null;
  groupe_id: number | null;
  created_at: string;
  exclu_rapports?: boolean | null;
};

export type RapportRow = {
  id: number;
  programme_ligne_id: number;
  code: string;
  machine: string | null;
  type_fabrication: string | null;
  preparateur: string | null;
  nb_journaliers_fabrication: number | null;
  cuve_1_numero: string | null;
  cuve_1_poids: number | null;
  cuve_2_numero: string | null;
  cuve_2_poids: number | null;
  cuve_3_numero: string | null;
  cuve_3_poids: number | null;
  cuve_4_numero: string | null;
  cuve_4_poids: number | null;
  temps_debut_preparation: string | null;
  temps_envoi_echantillon_labo: string | null;
  temps_fin_test: string | null;
  temps_vidange: string | null;
  ph: number | null;
  densite: number | null;
  viscosite: number | null;
  degre_alcool: number | null;
  stabilite: string | null;
  couleur: string | null;
  temperature_test: number | null;
  odeur: string | null;
  taux_humidite: number | null;
  pression_atmospherique: number | null;
  texture: string | null;
  remarque: string | null;
  disposition_qualite: string | null;
  sous_derogation: boolean | null;
  motif_derogation: string | null;
  date_prise_echantillon: string | null;
  heure_prise_echantillon: string | null;
  heure_debut_analyse: string | null;
  heure_fin_analyse: string | null;
  nom_labo: string | null;
  utilisateur_test_labo: string | null;
  date_saisie_test_labo: string | null;
  vrac_fabrique: number | null;
  qt_vrac_recupere: number | null;
  code_vrac_recupere: string | null;
  chef_zone: string | null;
  chef_ligne: string | null;
  ravitailleur: string | null;
  tireur: string | null;
  qt_fabriquer: number | null;
  cadence: number | null;
  poids_reel: number | null;
  dechet_sleeve: number | null;
  dechet_capsule: number | null;
  dechet_pompe: number | null;
  dechet_flacon: number | null;
  dechet_pot: number | null;
  dechet_etiquette: number | null;
  arret_depot: number | null;
  arret_consommable_non_livre: number | null;
  arret_manque_conditionnement: number | null;
  arret_manque_vrac: number | null;
  arret_technique: number | null;
  arret_coupure_courant: number | null;
  arret_raclage_vrac: number | null;
  arret_changement_lot: number | null;
  arret_flacons_nc: number | null;
  arret_autre: number | null;
  temps_demarage_lot: string | null;
  temps_arret_batch: string | null;
  date_fabrication_conditionnement: string | null;
  date_peremption: string | null;
  emballage_machine: string | null;
  emballage_operateur: string | null;
  emballage_scotcheuse: string | null;
  emballage_temps_demarrer: string | null;
  emballage_temps_arret: string | null;
  emballage_arret_changement_bobine: number | null;
  emballage_arret_technique: number | null;
  emballage_arret_reglage: number | null;
  emballage_arret_coupure: number | null;
  emballage_arret_autre: number | null;
  fabrication_arret_absence_air: number | null;
  fabrication_arret_absence_vapeur: number | null;
  fabrication_arret_attente_aspiration_aqueuse: number | null;
  fabrication_arret_attente_cuves_mobiles: number | null;
  fabrication_arret_attente_eau_osmosee: number | null;
  fabrication_arret_coupure_electrique: number | null;
  fabrication_arret_maintenance_plateforme: number | null;
  fabrication_arret_manque_cuves_mobiles: number | null;
  fabrication_arret_probleme_pompe: number | null;
  fabrication_arret_probleme_ph: number | null;
  fabrication_arret_probleme_technique: number | null;
  utilisateur_fabrication: string | null;
  date_saisie_fabrication: string | null;
  utilisateur_conditionnement: string | null;
  date_saisie_conditionnement: string | null;
  utilisateur_emballage: string | null;
  date_saisie_emballage: string | null;
};

// Champs Conditionnement/Emballage optionnels - presents seulement sur les
// lignes venant de production_carton_entries/production_emballage_entries
// respectivement (jamais sur production_vrac_entries). Portes directement
// PAR FOURNEE depuis le correctif du bug d'ecrasement (voir
// app/production/suivi-production/actions-conditionnement.ts) - avant, ces infos vivaient
// sur production_rapports (une seule ligne par code, ecrasee a chaque
// nouvelle fournee).
export type EntryRow = {
  id: number;
  programme_ligne_id: number;
  code: string;
  quantite: number;
  date_jour: string;
  created_at?: string | null;
  // Conditionnement
  chaine?: string | null;
  zone?: string | null;
  chef_zone?: string | null;
  chef_ligne?: string | null;
  ravitailleur?: string | null;
  tireur?: string | null;
  nb_journaliers_conditionnement?: number | null;
  qt_fabriquer?: number | null;
  cadence?: number | null;
  poids_reel?: number | null;
  dechet_sleeve?: number | null;
  dechet_capsule?: number | null;
  dechet_pompe?: number | null;
  dechet_flacon?: number | null;
  dechet_pot?: number | null;
  dechet_etiquette?: number | null;
  dechet_etui?: number | null;
  arret_depot?: number | null;
  arret_consommable_non_livre?: number | null;
  arret_manque_conditionnement?: number | null;
  arret_manque_vrac?: number | null;
  arret_technique?: number | null;
  arret_coupure_courant?: number | null;
  arret_raclage_vrac?: number | null;
  arret_changement_lot?: number | null;
  arret_flacons_nc?: number | null;
  arret_autre?: number | null;
  temps_demarage_lot?: string | null;
  temps_arret_batch?: string | null;
  utilisateur_conditionnement?: string | null;
  date_saisie_conditionnement?: string | null;
  // Emballage
  emballage_chef_zone?: string | null;
  emballage_machine?: string | null;
  emballage_operateur?: string | null;
  emballage_scotcheuse?: string | null;
  nb_journaliers_emballage?: number | null;
  emballage_temps_demarrer?: string | null;
  emballage_temps_arret?: string | null;
  emballage_arret_changement_bobine?: number | null;
  emballage_arret_technique?: number | null;
  emballage_arret_reglage?: number | null;
  emballage_arret_coupure?: number | null;
  emballage_arret_autre?: number | null;
  utilisateur_emballage?: string | null;
  date_saisie_emballage?: string | null;
};

// StageEntry porte les memes champs optionnels que EntryRow (voir
// toStageEntry, qui les copie tels quels) - {entryId, quantite, date} sont
// les seuls garantis, tout le reste depend de la table d'origine.
export type StageEntry = Omit<EntryRow, "id" | "programme_ligne_id" | "code" | "date_jour"> & {
  entryId: number;
  date: string;
  // saisie d'emballage affichee sur 2 codes (chacun sa part) : la supprimer l'efface en entier
  partagee?: boolean;
};

// La saisie (ligne de programme + code) d'ou viennent le Conditionnement et l'Emballage d'une ligne affichee
// marqueurs = les Fin programme et reserves MP (production_code_termine.stage) a effacer si on supprime ce Conditionnement
export type SourceCond = { ligne: LigneRow; code: string; rapport: RapportRow | null; marqueurs: string[] };

export type DisplayRow = {
  key: string;
  ligne: LigneRow;
  rapport: RapportRow | null;
  fabrication: StageEntry | null;
  conditionnement: StageEntry | null;
  emballage: StageEntry | null;
  isGeneral: boolean;
  generalRapportId: number | null;
  displayCode: string;
  displayVrac: number | null;
  displayCarton: number | null;
  // Fournees Conditionnement/Emballage supplementaires pour ce meme code
  // (ex: 2 passages faits des jours differents) - repliees par defaut,
  // deployees independamment l'une de l'autre au clic (voir
  // SuiviProductionTableBody). Chaque extra est un DisplayRow complet
  // (meme forme, memes cellules "-" pour les etapes non concernees) pour
  // reutiliser exactement le meme template de rendu qu'une ligne de base.
  conditionnementExtras: DisplayRow[];
  emballageExtras: DisplayRow[];
  // Rempli quand le Conditionnement vient d'une autre saisie que la ligne (code vrac donne different du code du programme, voir
  // ranger-par-code-vrac.ts) ; absent = la meme saisie que la ligne
  cond?: SourceCond;
  // ligne qui ne doit pas proposer Supprimer
  sansSuppression?: boolean;
  // Marqueurs a effacer avec les saisies propres de la ligne quand une partie est affichee ailleurs ; absent = tous
  marqueurs?: string[];
};
