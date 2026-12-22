// Cout reel : la part d'energie et de charges generales qui revient a un jour de carton.

import { type AbsInterval, ddmmHhmmToInterval, hhmmToInterval, ddmmHhmmDiffMinutes, hhmmDiffMinutes } from "@/lib/suivi-tirage-time";
import {
  type RapportEnergieRow,
  type CartonEntryTempsRow,
  type MachineRow,
  type PrixMoisRow,
  type ChargeUsineRow,
  fetchChargesUsineMap,
} from "@/lib/cout-reel-lectures";
import { normalizeMachineName } from "@/lib/machine-match";
import { fetchAllCartonEntries } from "@/app/production/suivi/data";
import { moisDe } from "@/lib/cout-reel-periode";

// Pour chaque machine Energie, la liste de TOUS les intervalles de temps
// absolus (pas juste "quel jour") ou une machine liee a reellement tourne -
// sert au partage au VRAI chevauchement dans le temps (voir
// computeEnergieShareCout) plutot qu'a "combien de machines differentes ce
// jour-la", qui appliquait le meme diviseur meme aux heures ou une seule
// machine tournait encore (demande explicite : "machine 1 travaille 3h,
// machine 2 travaille 2h... la 3eme heure ou machine 1 tourne seule doit
// couter 100% pour elle, pas la moitie"). cartonEntriesGlobal = TOUTES les
// fournees Conditionnement de l'usine (voir fetchCartonEntriesTemps sans
// ligneIds), meme portee globale que rapports pour la Fabrication.
type EnergieInterval = { machineId: number; interval: AbsInterval };

export function buildIntervalsByEnergie(
  rapports: RapportEnergieRow[],
  cartonEntriesGlobal: CartonEntryTempsRow[],
  chaineByLigneId: Map<number, string | null>,
  machineByName: Map<string, MachineRow>
): Map<number, EnergieInterval[]> {
  const map = new Map<number, EnergieInterval[]>();

  function markActive(machine: MachineRow | null | undefined, interval: AbsInterval | null) {
    if (!machine || !interval) return;
    for (const energieId of machine.energie_machine_ids ?? []) {
      const list = map.get(energieId) ?? [];
      list.push({ machineId: machine.id, interval });
      map.set(energieId, list);
    }
  }

  for (const rapport of rapports) {
    if (!rapport.temps_debut_preparation || !rapport.temps_vidange || !rapport.date_fabrication_conditionnement) continue;
    const anneeRef = Number(rapport.date_fabrication_conditionnement.slice(0, 4));
    const interval = ddmmHhmmToInterval(rapport.temps_debut_preparation, rapport.temps_vidange, anneeRef);
    const machine = rapport.machine ? machineByName.get(normalizeMachineName(rapport.machine)) : null;
    markActive(machine, interval);
  }

  for (const entry of cartonEntriesGlobal) {
    const interval = hhmmToInterval(entry.date_jour, entry.temps_demarage_lot, entry.temps_arret_batch);
    const chaine = entry.chaine || chaineByLigneId.get(entry.programme_ligne_id);
    const machine = chaine ? machineByName.get(normalizeMachineName(chaine)) : null;
    markActive(machine, interval);
  }

  return map;
}

// Prix du litre de gaz tel qu'il faut l'appliquer aux litres "au reglage des machines" : ajuste pour que
// le mois ne compte jamais plus ni moins que les litres achetes. A ne pas utiliser pour la facture.
export function prixGaz(prixMois: PrixMoisRow | undefined): number | null {
  return prixMois?.prix_gaz != null ? prixMois.prix_gaz * (prixMois.facteur_gaz ?? 1) : null;
}

// Part du cout d'une machine Energie partagee (ex: groupe electrogene
// alimentant 10 machines) attribuee a CETTE machine pour SON intervalle
// [ownInterval] : chaque source de consommation qu'elle a (kW electrique,
// gaz, gasoil - une machine Energie peut cumuler plusieurs, ex: un groupe
// electrogene tourne au gasoil mais chauffe aussi au gaz) est divisee par le
// nombre de machines VRAIMENT actives EN MEME TEMPS - pas un diviseur fixe
// pour toute la duree. Decoupe ownInterval en sous-segments a chaque
// debut/fin d'intervalle d'une AUTRE machine liee a la meme source (jamais
// la meme machine que soi-meme - plusieurs codes sur UNE MEME machine se
// partagent deja sa part au prorata de leurs heures, voir le commentaire sur
// consommerCartonProportionnel plus haut, pas une 2e fois ici), et somme
// chaque segment a son propre diviseur. S'AJOUTE au cout electrique propre
// de la machine (consommation_electrique_kw), ne le remplace pas. Une
// machine peut dependre de PLUSIEURS machines Energie a la fois (ex: un
// groupe electrogene general + un compresseur d'air dedie) - chacune
// contribue sa propre part independamment, sommees ici.
export function computeEnergieShareCout(
  machine: MachineRow | null | undefined,
  ownInterval: AbsInterval | null,
  prixMois: PrixMoisRow | undefined,
  energieMachineById: Map<number, MachineRow>,
  intervalsByEnergie: Map<number, EnergieInterval[]>,
  motifs: string[]
): number {
  if (!machine || !ownInterval || ownInterval.endMs <= ownInterval.startMs) return 0;
  const energieIds = machine.energie_machine_ids ?? [];
  if (energieIds.length === 0) return 0;

  let total = 0;
  for (const energieId of energieIds) {
    const energieMachine = energieMachineById.get(energieId);
    if (!energieMachine) {
      motifs.push(`Machine Energie liee a "${machine.nom}" introuvable.`);
      continue;
    }

    // Seuls les intervalles qui CHEVAUCHENT ownInterval peuvent le decouper ou
    // compter comme machine active : les autres sont ecartes tout de suite. Sans
    // ce filtre, chaque fournee de l'usine reparcourait toutes les fournees de la
    // periode a chaque segment (environ 1 minute pour ouvrir un article).
    const autresIntervalles = (intervalsByEnergie.get(energieId) ?? []).filter(
      (e) => e.machineId !== machine.id && e.interval.startMs < ownInterval.endMs && e.interval.endMs > ownInterval.startMs
    );

    // Points de coupure a l'interieur de ownInterval : ses 2 bornes + toute
    // borne d'un intervalle d'une autre machine qui tombe dedans.
    const points = new Set<number>([ownInterval.startMs, ownInterval.endMs]);
    for (const { interval } of autresIntervalles) {
      if (interval.startMs > ownInterval.startMs && interval.startMs < ownInterval.endMs) points.add(interval.startMs);
      if (interval.endMs > ownInterval.startMs && interval.endMs < ownInterval.endMs) points.add(interval.endMs);
    }
    const bornes = [...points].sort((a, b) => a - b);

    let uneSourceUtilisee = false;
    const sources: { conso: number | null; prix: number | null; label: string }[] = [
      { conso: energieMachine.consommation_electrique_kw, prix: prixMois?.prix_kwh ?? null, label: "kWh" },
      { conso: energieMachine.consommation_gaz_litres_heure, prix: prixGaz(prixMois), label: "gaz" },
      { conso: energieMachine.consommation_gasoil_litres_heure, prix: prixMois?.prix_gasoil ?? null, label: "gasoil" },
    ];
    const sourcesUtilisables = sources.filter((s) => s.conso !== null);
    for (const source of sourcesUtilisables) {
      if (source.prix === null) {
        motifs.push(`Prix ${source.label} non renseigne pour ce mois (machine Energie "${energieMachine.nom}").`);
      }
    }

    // Machines actives segment par segment en UN seul passage dans le temps
    // (debuts et fins tries), au lieu de relire tous les intervalles a chaque
    // segment.
    const evenements: { instant: number; machineId: number; sens: 1 | -1 }[] = [];
    for (const { machineId, interval } of autresIntervalles) {
      if (interval.endMs <= interval.startMs) continue;
      evenements.push({ instant: interval.startMs, machineId, sens: 1 }, { instant: interval.endMs, machineId, sens: -1 });
    }
    evenements.sort((a, b) => a.instant - b.instant);
    // machine -> nombre de ses intervalles ouverts a cet instant
    const autresMachinesActives = new Map<number, number>();
    let prochain = 0;

    for (let i = 0; i < bornes.length - 1; i++) {
      const segStart = bornes[i];
      const segEnd = bornes[i + 1];
      if (segEnd <= segStart) continue;
      const segMid = (segStart + segEnd) / 2;

      for (; prochain < evenements.length && evenements[prochain].instant <= segMid; prochain++) {
        const { machineId, sens } = evenements[prochain];
        const ouverts = (autresMachinesActives.get(machineId) ?? 0) + sens;
        if (ouverts > 0) autresMachinesActives.set(machineId, ouverts);
        else autresMachinesActives.delete(machineId);
      }
      const activeCount = 1 + autresMachinesActives.size;
      const heuresSeg = (segEnd - segStart) / 3600000;

      for (const source of sourcesUtilisables) {
        if (source.prix === null) continue;
        total += heuresSeg * (source.conso! / activeCount) * source.prix;
        uneSourceUtilisee = true;
      }
    }

    if (!uneSourceUtilisee && sources.every((s) => s.conso === null)) {
      motifs.push(`Machine Energie "${energieMachine.nom}" sans consommation renseignee (kW, gaz ou gasoil).`);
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

// A part du calcul pour pouvoir etre lancee en meme temps que les autres lectures.
export function lireChargeGenerale(
  moisList: string[],
  dateRange?: { from: string; toExclusive: string }
): Promise<LecturesChargeGenerale> {
  if (moisList.length === 0) return Promise.resolve<LecturesChargeGenerale>([new Map(), []]);
  return Promise.all([fetchChargesUsineMap(moisList), fetchAllCartonEntries(undefined, dateRange)]);
}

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
  intervalsByEnergie: Map<number, EnergieInterval[]>,
  prixMoisByKey: Map<string, PrixMoisRow>
): Map<string, number> {
  const machineTotalParMois = new Map<string, number>();
  function addMachineCout(machineNom: string | null, heures: number, date: string | null, interval: AbsInterval | null) {
    if (!date) return;
    const mois = moisDe(date);
    const prixMois = prixMoisByKey.get(mois);
    const machine = machineNom ? machineByName.get(normalizeMachineName(machineNom)) : null;
    if (!machine) return;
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
    cout += computeEnergieShareCout(machine, interval, prixMois, energieMachineById, intervalsByEnergie, []);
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
  intervalsByEnergie: Map<number, EnergieInterval[]>,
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
    intervalsByEnergie,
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
  intervalsByEnergie: Map<number, EnergieInterval[]>,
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
    intervalsByEnergie,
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
