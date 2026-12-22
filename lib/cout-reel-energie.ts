// Cout reel : la part d'energie et de charges generales qui revient a un jour de carton.

import { type AbsInterval, ddmmHhmmToInterval, hhmmToInterval, ddmmHhmmDiffMinutes, hhmmDiffMinutes } from "@/lib/suivi-tirage-time";
import {
  type RapportEnergieRow,
  type CartonEntryTempsRow,
  type EmballageEntryTempsRow,
  type MachineRow,
  type PrixMoisRow,
  type ChargeUsineRow,
} from "@/lib/cout-reel-lectures";
import { normalizeMachineName } from "@/lib/machine-match";
import { moisDe } from "@/lib/cout-reel-periode";

// Qui occupe quoi, et quand : toutes les saisies de l'usine (tous articles).
type EnergieInterval = { machineId: number; interval: AbsInterval };
export type Occupation = {
  // machine d'energie -> intervalles des machines qui y sont reliees, pour la partager au VRAI
  // chevauchement ("machine 1 travaille 3h, machine 2 travaille 2h : la 3eme heure est a 100% pour la 1")
  parEnergie: Map<number, EnergieInterval[]>;
  // machine -> ses saisies de fabrication et de conditionnement
  parMachine: Map<number, AbsInterval[]>;
  // "poste:machine" -> saisies d'une meme equipe, pour les journaliers
  parEquipe: Map<string, AbsInterval[]>;
  // parEnergie range par jour : une saisie n'est comparee qu'a celles des memes jours
  energieParJour: Map<number, Map<number, EnergieInterval[]>>;
  // parts deja calculees, pour ne pas les refaire (gaz, fiche, charge generale)
  dejaCalcule: Map<string, number>;
};

const UN_JOUR = 86400000;

export const cleEquipe = (poste: "fab" | "cond" | "emb", machine: string) => `${poste}:${normalizeMachineName(machine)}`;

export function buildOccupation(
  rapports: RapportEnergieRow[],
  cartonEntriesGlobal: CartonEntryTempsRow[],
  emballageEntriesGlobal: EmballageEntryTempsRow[],
  chaineByLigneId: Map<number, string | null>,
  machineByName: Map<string, MachineRow>
): Occupation {
  const occupation: Occupation = {
    parEnergie: new Map(),
    parMachine: new Map(),
    parEquipe: new Map(),
    energieParJour: new Map(),
    dejaCalcule: new Map(),
  };

  function ajouter<K>(map: Map<K, AbsInterval[]>, cle: K, interval: AbsInterval) {
    const liste = map.get(cle);
    if (liste) liste.push(interval);
    else map.set(cle, [interval]);
  }

  function noter(poste: "fab" | "cond", nom: string | null | undefined, interval: AbsInterval | null) {
    if (!nom || !interval || interval.endMs <= interval.startMs) return;
    ajouter(occupation.parEquipe, cleEquipe(poste, nom), interval);
    const machine = machineByName.get(normalizeMachineName(nom));
    if (!machine) return;
    ajouter(occupation.parMachine, machine.id, interval);
    for (const energieId of machine.energie_machine_ids ?? []) {
      const element = { machineId: machine.id, interval };
      const list = occupation.parEnergie.get(energieId) ?? [];
      list.push(element);
      occupation.parEnergie.set(energieId, list);

      const parJour = occupation.energieParJour.get(energieId) ?? new Map<number, EnergieInterval[]>();
      occupation.energieParJour.set(energieId, parJour);
      for (let jour = Math.floor(interval.startMs / UN_JOUR); jour <= Math.floor(interval.endMs / UN_JOUR); jour++) {
        const duJour = parJour.get(jour);
        if (duJour) duJour.push(element);
        else parJour.set(jour, [element]);
      }
    }
  }

  for (const rapport of rapports) {
    if (!rapport.temps_debut_preparation || !rapport.temps_vidange || !rapport.date_fabrication_conditionnement) continue;
    const anneeRef = Number(rapport.date_fabrication_conditionnement.slice(0, 4));
    noter("fab", rapport.machine, ddmmHhmmToInterval(rapport.temps_debut_preparation, rapport.temps_vidange, anneeRef));
  }

  for (const entry of cartonEntriesGlobal) {
    const interval = hhmmToInterval(entry.date_jour, entry.temps_demarage_lot, entry.temps_arret_batch);
    noter("cond", entry.chaine || chaineByLigneId.get(entry.programme_ligne_id), interval);
  }

  for (const entry of emballageEntriesGlobal) {
    const interval = hhmmToInterval(entry.date_jour, entry.emballage_temps_demarrer, entry.emballage_temps_arret);
    if (entry.emballage_machine && interval && interval.endMs > interval.startMs) {
      ajouter(occupation.parEquipe, cleEquipe("emb", entry.emballage_machine), interval);
    }
  }

  return occupation;
}

// Combien d'intervalles de la liste sont en cours a l'instant demande (recherche dans les debuts et
// les fins tries).
function compteurPresents(intervalles: AbsInterval[]) {
  const debuts = intervalles.map((i) => i.startMs).sort((a, b) => a - b);
  const fins = intervalles.map((i) => i.endMs).sort((a, b) => a - b);
  const jusqua = (liste: number[], instant: number) => {
    let bas = 0;
    let haut = liste.length;
    while (bas < haut) {
      const milieu = (bas + haut) >> 1;
      if (liste[milieu] <= instant) bas = milieu + 1;
      else haut = milieu;
    }
    return bas;
  };
  return (instant: number) => jusqua(debuts, instant) - jusqua(fins, instant);
}

const chevauchent = (a: AbsInterval, b: AbsInterval) => a.startMs < b.endMs && a.endMs > b.startMs;

// Une machine (ou une equipe) ne travaille pas deux fois en meme temps : quand plusieurs saisies, une par
// code, se chevauchent, elles se partagent ce temps a parts egales. Rend les heures qui reviennent a
// [propre] ; "toutes" contient aussi [propre].
export function heuresPartagees(propre: AbsInterval, toutes: AbsInterval[] | undefined): number {
  if (propre.endMs <= propre.startMs) return 0;
  const presentes = (toutes ?? []).filter((i) => chevauchent(i, propre));
  if (presentes.length <= 1) return (propre.endMs - propre.startMs) / 3600000;

  const points = new Set<number>([propre.startMs, propre.endMs]);
  for (const i of presentes) {
    if (i.startMs > propre.startMs && i.startMs < propre.endMs) points.add(i.startMs);
    if (i.endMs > propre.startMs && i.endMs < propre.endMs) points.add(i.endMs);
  }
  const bornes = [...points].sort((a, b) => a - b);
  const compter = compteurPresents(presentes);
  let total = 0;
  for (let i = 0; i < bornes.length - 1; i++) {
    total += (bornes[i + 1] - bornes[i]) / Math.max(1, compter((bornes[i] + bornes[i + 1]) / 2));
  }
  return total / 3600000;
}

// Prix du litre de gaz tel qu'il faut l'appliquer aux litres "au reglage des machines" : ajuste pour que
// le mois ne compte jamais plus ni moins que les litres achetes. A ne pas utiliser pour la facture.
export function prixGaz(prixMois: PrixMoisRow | undefined): number | null {
  return prixMois?.prix_gaz != null ? prixMois.prix_gaz * (prixMois.facteur_gaz ?? 1) : null;
}

// Heures d'une machine d'energie qui reviennent a UNE saisie, sans aucun prix : a chaque instant la
// machine d'energie est divisee par le nombre de machines VRAIMENT actives en meme temps, puis la part de
// la machine par le nombre de codes qui y sont en meme temps.
function heuresEnergie(occupation: Occupation, energieId: number, machineId: number, propre: AbsInterval): number {
  const cle = `${energieId}|${machineId}|${propre.startMs}|${propre.endMs}`;
  const connu = occupation.dejaCalcule.get(cle);
  if (connu !== undefined) return connu;

  // Seules les AUTRES machines qui chevauchent la saisie peuvent la decouper.
  const autres = new Set<EnergieInterval>();
  const parJour = occupation.energieParJour.get(energieId);
  for (let jour = Math.floor(propre.startMs / UN_JOUR); jour <= Math.floor(propre.endMs / UN_JOUR); jour++) {
    for (const element of parJour?.get(jour) ?? []) {
      if (element.machineId !== machineId && chevauchent(element.interval, propre)) autres.add(element);
    }
  }
  const memeMachine = (occupation.parMachine.get(machineId) ?? []).filter((i) => chevauchent(i, propre));
  const surLaMachine = compteurPresents(memeMachine);

  // Points de coupure : les 2 bornes de la saisie et toute borne qui tombe dedans.
  const points = new Set<number>([propre.startMs, propre.endMs]);
  for (const interval of [...[...autres].map((a) => a.interval), ...memeMachine]) {
    if (interval.startMs > propre.startMs && interval.startMs < propre.endMs) points.add(interval.startMs);
    if (interval.endMs > propre.startMs && interval.endMs < propre.endMs) points.add(interval.endMs);
  }
  const bornes = [...points].sort((a, b) => a - b);

  // Machines actives segment par segment en UN seul passage dans le temps (debuts et fins tries).
  const evenements: { instant: number; machineId: number; sens: 1 | -1 }[] = [];
  for (const { machineId: autre, interval } of autres) {
    if (interval.endMs <= interval.startMs) continue;
    evenements.push({ instant: interval.startMs, machineId: autre, sens: 1 }, { instant: interval.endMs, machineId: autre, sens: -1 });
  }
  evenements.sort((a, b) => a.instant - b.instant);
  // machine -> nombre de ses intervalles ouverts a cet instant
  const actives = new Map<number, number>();
  let prochain = 0;
  let heures = 0;

  for (let i = 0; i < bornes.length - 1; i++) {
    const segStart = bornes[i];
    const segEnd = bornes[i + 1];
    if (segEnd <= segStart) continue;
    const segMid = (segStart + segEnd) / 2;

    for (; prochain < evenements.length && evenements[prochain].instant <= segMid; prochain++) {
      const { machineId: autre, sens } = evenements[prochain];
      const ouverts = (actives.get(autre) ?? 0) + sens;
      if (ouverts > 0) actives.set(autre, ouverts);
      else actives.delete(autre);
    }
    heures += (segEnd - segStart) / 3600000 / Math.max(1, surLaMachine(segMid)) / (1 + actives.size);
  }

  occupation.dejaCalcule.set(cle, heures);
  return heures;
}

// Part du cout d'une machine Energie partagee (ex: chaudiere alimentant 40 machines) attribuee a CETTE
// machine pour SON intervalle : chaque source de consommation (kW, gaz, gasoil) multipliee par les heures
// qui lui reviennent (voir heuresEnergie). S'AJOUTE au cout electrique propre de la machine
// (consommation_electrique_kw), ne le remplace pas. Une machine peut dependre de PLUSIEURS machines
// Energie a la fois (ex: groupe electrogene + compresseur) : leurs parts sont sommees.
export function computeEnergieShareCout(
  machine: MachineRow | null | undefined,
  ownInterval: AbsInterval | null,
  prixMois: PrixMoisRow | undefined,
  energieMachineById: Map<number, MachineRow>,
  occupation: Occupation,
  motifs: string[]
): number {
  if (!machine || !ownInterval || ownInterval.endMs <= ownInterval.startMs) return 0;

  let total = 0;
  for (const energieId of machine.energie_machine_ids ?? []) {
    const energieMachine = energieMachineById.get(energieId);
    if (!energieMachine) {
      motifs.push(`Machine Energie liee a "${machine.nom}" introuvable.`);
      continue;
    }

    const sources: { conso: number | null; prix: number | null; label: string }[] = [
      { conso: energieMachine.consommation_electrique_kw, prix: prixMois?.prix_kwh ?? null, label: "kWh" },
      { conso: energieMachine.consommation_gaz_litres_heure, prix: prixGaz(prixMois), label: "gaz" },
      { conso: energieMachine.consommation_gasoil_litres_heure, prix: prixMois?.prix_gasoil ?? null, label: "gasoil" },
    ];
    const sourcesUtilisables = sources.filter((s) => s.conso !== null);
    if (sourcesUtilisables.length === 0) {
      motifs.push(`Machine Energie "${energieMachine.nom}" sans consommation renseignee (kW, gaz ou gasoil).`);
    }
    for (const source of sourcesUtilisables) {
      if (source.prix === null) {
        motifs.push(`Prix ${source.label} non renseigne pour ce mois (machine Energie "${energieMachine.nom}").`);
      } else {
        total += heuresEnergie(occupation, energieId, machine.id, ownInterval) * source.conso! * source.prix;
      }
    }
  }

  return total;
}

// Facture reelle du mois (Charges Usine, deja en FCFA sauf gaz/gasoil/essence
// qui sont en litres x prix du mois) pour electricite+gaz+gasoil+essence.
function factureEnergieMois(charge: ChargeUsineRow | undefined, prixMois: PrixMoisRow | undefined): number {
  if (!charge) return 0;
  const gazCout = prixMois?.prix_gaz != null ? (charge.gaz ?? 0) * prixMois.prix_gaz : 0;
  const gasoilCout =
    prixMois?.prix_gasoil != null
      ? ((charge.gasoil_plastique ?? 0) + (charge.gasoil_cosmetique ?? 0)) * prixMois.prix_gasoil
      : 0;
  const essenceCout = prixMois?.prix_essence != null ? (charge.essence ?? 0) * prixMois.prix_essence : 0;
  return (charge.electricite_plastique ?? 0) + (charge.electricite_cosmetique ?? 0) + gazCout + gasoilCout + essenceCout;
}

// Part de la facture Charges Usine (electricite+gaz+gasoil+essence) qui n'est
// PAS deja attribuee a une machine tracee (kW x heures, voir plus haut) +
// depenses fixes sans equivalent machine (embauche, cadre, depense usine
// generale) - demande explicite : "pour l'electricite/gaz/gazoil/essence il
// faut deduire de total machine consomme par mois d'abord". Les salaires
// journaliers (salaire_journalier_*) sont volontairement EXCLUS ici : ils
// sont deja chiffres plus precisement, poste par poste, via coutJournaliers
// (nb_journaliers x heures reelles x prix_heure_journalier) - les inclure
// ici doublonnerait ce cout.
export type LecturesChargeGenerale = [Map<string, ChargeUsineRow>, { quantite: number; date_jour: string }[]];

// Ce qui fait la charge d'une journee d'un mois, pour l'ecrire sous le chiffre.
export type MoisCharge = {
  factureEnergie: number;
  dejaAuxMachines: number;
  chargesFixes: number;
  joursTravail: number;
  parJour: number;
};

// Total FCFA attribue a des machines tracees (kW x heures + part Energie partagee), toutes machines et
// tous articles confondus, regroupe par mois - meme calcul que sur un article, en portee usine, pour
// pouvoir le deduire de la facture reelle du mois.
function totalMachinesParMois(
  rapportsEnergie: RapportEnergieRow[],
  cartonEntriesEnergieGlobal: CartonEntryTempsRow[],
  chaineByLigneIdGlobal: Map<number, string | null>,
  machineByName: Map<string, MachineRow>,
  energieMachineById: Map<number, MachineRow>,
  occupation: Occupation,
  prixMoisByKey: Map<string, PrixMoisRow>
): Map<string, number> {
  const machineTotalParMois = new Map<string, number>();
  function addMachineCout(machineNom: string | null, saisies: number, date: string | null, interval: AbsInterval | null) {
    if (!date) return;
    const mois = moisDe(date);
    const prixMois = prixMoisByKey.get(mois);
    const machine = machineNom ? machineByName.get(normalizeMachineName(machineNom)) : null;
    if (!machine) return;
    // meme partage que sur un article : plusieurs codes en meme temps = une seule fois la machine
    const heures = interval ? heuresPartagees(interval, occupation.parMachine.get(machine.id)) : saisies;
    let cout = 0;
    if (machine.consommation_electrique_kw !== null && prixMois?.prix_kwh != null) {
      cout += machine.consommation_electrique_kw * heures * prixMois.prix_kwh;
    }
    // Conso gaz/gasoil PROPRE a la machine (pas via une machine Energie liee,
    // deja geree par computeEnergieShareCout plus bas) - une machine peut
    // bruler directement du gaz/gasoil sans passer par un chaudier partage.
    const gaz = prixGaz(prixMois);
    if (machine.consommation_gaz_litres_heure !== null && gaz !== null) {
      cout += machine.consommation_gaz_litres_heure * heures * gaz;
    }
    if (machine.consommation_gasoil_litres_heure !== null && prixMois?.prix_gasoil != null) {
      cout += machine.consommation_gasoil_litres_heure * heures * prixMois.prix_gasoil;
    }
    cout += computeEnergieShareCout(machine, interval, prixMois, energieMachineById, occupation, []);
    if (cout > 0) {
      machineTotalParMois.set(mois, (machineTotalParMois.get(mois) ?? 0) + cout);
    }
  }

  for (const rapport of rapportsEnergie) {
    if (!rapport.temps_debut_preparation || !rapport.temps_vidange || !rapport.date_fabrication_conditionnement) continue;
    const anneeRef = Number(rapport.date_fabrication_conditionnement.slice(0, 4));
    const minutes = ddmmHhmmDiffMinutes(rapport.temps_debut_preparation, rapport.temps_vidange, anneeRef);
    if (minutes === null) continue;
    const interval = ddmmHhmmToInterval(rapport.temps_debut_preparation, rapport.temps_vidange, anneeRef);
    addMachineCout(rapport.machine, minutes / 60, rapport.date_fabrication_conditionnement, interval);
  }
  for (const entry of cartonEntriesEnergieGlobal) {
    if (!entry.temps_demarage_lot || !entry.temps_arret_batch) continue;
    const minutes = hhmmDiffMinutes(entry.temps_demarage_lot, entry.temps_arret_batch);
    const chaine = entry.chaine || chaineByLigneIdGlobal.get(entry.programme_ligne_id) || null;
    const interval = hhmmToInterval(entry.date_jour, entry.temps_demarage_lot, entry.temps_arret_batch);
    addMachineCout(chaine, minutes / 60, entry.date_jour, interval);
  }

  return machineTotalParMois;
}

// Gaz : l'ERP ne sait pas ce que la chaudiere brule a chaque heure, mais il sait ce qui est achete. Les
// litres saisis dans Charges Usine pour le mois sont partages entre les machines au gaz selon leurs
// heures ; le reglage "litres par heure" ne sert plus qu'a comparer les machines entre elles. Sans
// litres saisis, le gaz du mois vaut 0.
export function reglerGazSurLesAchats(
  rapportsEnergie: RapportEnergieRow[],
  cartonEntriesEnergieGlobal: CartonEntryTempsRow[],
  chaineByLigneIdGlobal: Map<number, string | null>,
  machineByName: Map<string, MachineRow>,
  energieMachineById: Map<number, MachineRow>,
  occupation: Occupation,
  prixMoisByKey: Map<string, PrixMoisRow>,
  chargesByMois: Map<string, ChargeUsineRow>
): Map<string, PrixMoisRow> {
  // Gaz a 1 le litre et rien d'autre : le "cout" obtenu est le nombre de litres au reglage des machines.
  const litresSeuls = new Map(
    [...prixMoisByKey].map(([mois, p]) => [mois, { ...p, prix_kwh: null, prix_gaz: 1, prix_gasoil: null, facteur_gaz: 1 }])
  );
  const litres = totalMachinesParMois(
    rapportsEnergie,
    cartonEntriesEnergieGlobal,
    chaineByLigneIdGlobal,
    machineByName,
    energieMachineById,
    occupation,
    litresSeuls
  );
  return new Map(
    [...prixMoisByKey].map(([mois, p]) => {
      const auReglage = litres.get(mois) ?? 0;
      return [mois, { ...p, facteur_gaz: auReglage > 0 ? (chargesByMois.get(mois)?.gaz ?? 0) / auReglage : 0 }];
    })
  );
}

export function computeChargeGeneraleParJourCarton(
  moisList: string[],
  rapportsEnergie: RapportEnergieRow[],
  cartonEntriesEnergieGlobal: CartonEntryTempsRow[],
  chaineByLigneIdGlobal: Map<number, string | null>,
  machineByName: Map<string, MachineRow>,
  energieMachineById: Map<number, MachineRow>,
  occupation: Occupation,
  prixMoisByKey: Map<string, PrixMoisRow>,
  [chargesByMois, cartonsGlobal]: LecturesChargeGenerale,
  detailMois?: Map<string, MoisCharge>
): Map<string, number> {
  const result = new Map<string, number>();
  if (moisList.length === 0) return result;

  const machineTotalParMois = totalMachinesParMois(
    rapportsEnergie,
    cartonEntriesEnergieGlobal,
    chaineByLigneIdGlobal,
    machineByName,
    energieMachineById,
    occupation,
    prixMoisByKey
  );

  // Jours travailles + cartons produits par jour, TOUTE l'usine confondue
  // (tous articles) - "jour travaille" = un jour ou du carton a reellement
  // ete produit (pas de champ de saisie manuel dedie).
  const cartonsParJour = new Map<string, number>();
  const joursParMois = new Map<string, Set<string>>();
  for (const entry of cartonsGlobal) {
    const quantite = Number(entry.quantite ?? 0);
    if (quantite <= 0) continue;
    cartonsParJour.set(entry.date_jour, (cartonsParJour.get(entry.date_jour) ?? 0) + quantite);
    const mois = moisDe(entry.date_jour);
    const set = joursParMois.get(mois) ?? new Set<string>();
    set.add(entry.date_jour);
    joursParMois.set(mois, set);
  }

  const chargeParJourParMois = new Map<string, number>();
  for (const mois of moisList) {
    const charge = chargesByMois.get(mois);
    const prixMois = prixMoisByKey.get(mois);
    const factureEnergie = factureEnergieMois(charge, prixMois);
    const machineTotal = machineTotalParMois.get(mois) ?? 0;
    const resteEnergie = Math.max(0, factureEnergie - machineTotal);
    const chargesFixes = (charge?.salaire_embauche ?? 0) + (charge?.salaire_cadre ?? 0) + (charge?.depense_usine ?? 0);
    const totalGeneral = resteEnergie + chargesFixes;
    const joursTravail = joursParMois.get(mois)?.size ?? 0;
    if (joursTravail > 0 && totalGeneral > 0) {
      chargeParJourParMois.set(mois, totalGeneral / joursTravail);
    }
    detailMois?.set(mois, {
      factureEnergie,
      dejaAuxMachines: machineTotal,
      chargesFixes,
      joursTravail,
      parJour: chargeParJourParMois.get(mois) ?? 0,
    });
  }

  for (const [date, nbCarton] of cartonsParJour.entries()) {
    const chargeJour = chargeParJourParMois.get(moisDe(date));
    if (chargeJour && nbCarton > 0) {
      result.set(date, chargeJour / nbCarton);
    }
  }

  return result;
}
