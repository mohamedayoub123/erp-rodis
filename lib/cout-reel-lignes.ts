// Cout reel : ce que coute UNE fabrication, UNE fournee de conditionnement ou d'emballage (electricite,
// gaz, gasoil, part des machines d'energie, journaliers). Partage par la fiche d'un article et par la
// liste de tous les articles, pour que les deux donnent le meme chiffre.

import { normalizeMachineName } from "@/lib/machine-match";
import { hhmmDiffMinutes, ddmmHhmmDiffMinutes, ddmmHhmmToInterval, hhmmToInterval } from "@/lib/suivi-tirage-time";
import { type Occupation, cleEquipe, computeEnergieShareCout, heuresPartagees, prixGaz } from "@/lib/cout-reel-energie";
import type { MachineRow, PrixMoisRow, RapportCoutRow, CartonEntryTempsRow, EmballageEntryTempsRow } from "@/lib/cout-reel-lectures";
import { moisDe } from "@/lib/cout-reel-periode";

export type ContexteCout = {
  machineByName: Map<string, MachineRow>;
  energieMachineById: Map<number, MachineRow>;
  occupation: Occupation;
  prixMoisByKey: Map<string, PrixMoisRow>;
};

export type CoutPoste = {
  courant: number;
  gazGasoil: number;
  partagee: number;
  journaliers: number;
  heuresMachine: number;
  // heures x nombre de journaliers
  heuresHomme: number;
  motifs: string[];
};

const vide = (): CoutPoste => ({ courant: 0, gazGasoil: 0, partagee: 0, journaliers: 0, heuresMachine: 0, heuresHomme: 0, motifs: [] });

export const totalPoste = (p: CoutPoste) => p.courant + p.gazGasoil + p.partagee + p.journaliers;

// kW propre de la machine, puis son gaz / gasoil propre (independants d'une machine Energie liee).
function ajouterMachine(p: CoutPoste, machine: MachineRow, libelle: string, heures: number, prixMois: PrixMoisRow | undefined) {
  p.heuresMachine = heures;
  if (machine.consommation_electrique_kw === null) {
    p.motifs.push(`${libelle} sans kW renseigne.`);
  } else if (!prixMois || prixMois.prix_kwh === null) {
    p.motifs.push("Prix electricite (par kWh) non renseigne pour ce mois.");
  } else {
    p.courant += machine.consommation_electrique_kw * heures * prixMois.prix_kwh;
  }
  const gaz = prixGaz(prixMois);
  if (machine.consommation_gaz_litres_heure !== null && gaz !== null) {
    p.gazGasoil += machine.consommation_gaz_litres_heure * heures * gaz;
  }
  if (machine.consommation_gasoil_litres_heure !== null && prixMois?.prix_gasoil != null) {
    p.gazGasoil += machine.consommation_gasoil_litres_heure * heures * prixMois.prix_gasoil;
  }
}

function ajouterJournaliers(p: CoutPoste, nombre: number | null, poste: string, heures: number, prixMois: PrixMoisRow | undefined) {
  if (nombre === null) {
    p.motifs.push(`Nombre de journaliers ${poste} non renseigne.`);
  } else if (!prixMois || prixMois.prix_heure_journalier === null) {
    p.motifs.push("Prix de l'heure journaliere non renseigne pour ce mois.");
  } else {
    p.journaliers += nombre * heures * prixMois.prix_heure_journalier;
    p.heuresHomme += nombre * heures;
  }
}

// Fabrication : temps "JJ/MM HH:MM" (peut s'etaler sur plusieurs jours). Temps machine = tout
// l'intervalle Debut preparation -> Vidange (decision actee, y compris l'attente du test labo).
export function coutFabrication(rapport: RapportCoutRow, ctx: ContexteCout): CoutPoste {
  const p = vide();
  if (!rapport.temps_debut_preparation || !rapport.temps_vidange) return p;

  const date = rapport.date_fabrication_conditionnement;
  const anneeRef = date ? Number(date.slice(0, 4)) : new Date().getFullYear();
  const prixMois = date ? ctx.prixMoisByKey.get(moisDe(date)) : undefined;
  const minutes = ddmmHhmmDiffMinutes(rapport.temps_debut_preparation, rapport.temps_vidange, anneeRef);
  if (minutes === null) {
    p.motifs.push("Temps de fabrication invalide.");
    return p;
  }

  const heures = minutes / 60;
  const intervalle = ddmmHhmmToInterval(rapport.temps_debut_preparation, rapport.temps_vidange, anneeRef);
  const machine = rapport.machine ? ctx.machineByName.get(normalizeMachineName(rapport.machine)) : null;
  if (!machine) {
    p.motifs.push(`Machine de fabrication "${rapport.machine || "-"}" introuvable.`);
  } else {
    const occupees = intervalle ? heuresPartagees(intervalle, ctx.occupation.parMachine.get(machine.id)) : heures;
    ajouterMachine(p, machine, `Machine de fabrication "${rapport.machine}"`, occupees, prixMois);
  }

  // Part de machine Energie partagee (voir computeEnergieShareCout), en plus du kW propre.
  const partage = computeEnergieShareCout(machine, intervalle, prixMois, ctx.energieMachineById, ctx.occupation, p.motifs);
  if (partage > 0) p.partagee += partage;

  const equipe = intervalle && rapport.machine ? heuresPartagees(intervalle, ctx.occupation.parEquipe.get(cleEquipe("fab", rapport.machine))) : heures;
  ajouterJournaliers(p, rapport.nb_journaliers_fabrication, "Fabrication", equipe, prixMois);
  return p;
}

// Conditionnement : une fournee reelle a la fois (production_carton_entries), temps "HH:MM". La
// machine est la chaine de la fournee (chaineDeLaLigne seulement pour les anciennes sans chaine).
export function coutConditionnement(entry: CartonEntryTempsRow, chaineDeLaLigne: string | null | undefined, ctx: ContexteCout): CoutPoste {
  const p = vide();
  if (!entry.temps_demarage_lot || !entry.temps_arret_batch) return p;

  const prixMois = ctx.prixMoisByKey.get(moisDe(entry.date_jour));
  const heures = hhmmDiffMinutes(entry.temps_demarage_lot, entry.temps_arret_batch) / 60;
  const chaine = entry.chaine || chaineDeLaLigne;
  const intervalle = hhmmToInterval(entry.date_jour, entry.temps_demarage_lot, entry.temps_arret_batch);
  const machine = chaine ? ctx.machineByName.get(normalizeMachineName(chaine)) : null;
  if (!machine) {
    p.motifs.push(`Machine de conditionnement "${chaine || "-"}" introuvable.`);
  } else {
    const occupees = intervalle ? heuresPartagees(intervalle, ctx.occupation.parMachine.get(machine.id)) : heures;
    ajouterMachine(p, machine, `Machine de conditionnement "${chaine}"`, occupees, prixMois);
  }

  const partage = computeEnergieShareCout(machine, intervalle, prixMois, ctx.energieMachineById, ctx.occupation, p.motifs);
  if (partage > 0) p.partagee += partage;

  const equipe = intervalle && chaine ? heuresPartagees(intervalle, ctx.occupation.parEquipe.get(cleEquipe("cond", chaine))) : heures;
  ajouterJournaliers(p, entry.nb_journaliers_conditionnement, "Conditionnement", equipe, prixMois);
  return p;
}

// Emballage : journaliers seulement, pas d'electricite (pas de machine tracee pour ce poste).
export function coutEmballage(entry: EmballageEntryTempsRow, ctx: ContexteCout): CoutPoste {
  const p = vide();
  if (!entry.emballage_temps_demarrer || !entry.emballage_temps_arret) return p;

  const prixMois = ctx.prixMoisByKey.get(moisDe(entry.date_jour));
  const heures = hhmmDiffMinutes(entry.emballage_temps_demarrer, entry.emballage_temps_arret) / 60;
  const intervalle = hhmmToInterval(entry.date_jour, entry.emballage_temps_demarrer, entry.emballage_temps_arret);
  const equipe =
    intervalle && entry.emballage_machine
      ? heuresPartagees(intervalle, ctx.occupation.parEquipe.get(cleEquipe("emb", entry.emballage_machine)))
      : heures;
  ajouterJournaliers(p, entry.nb_journaliers_emballage, "Emballage", equipe, prixMois);
  return p;
}
