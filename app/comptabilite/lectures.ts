// Les lectures de la comptabilite : plan comptable, ecritures et leurs lignes.
// Les ecritures se creent et se suppriment dans lib/comptabilite.ts, jamais ici.
import { supabaseServer } from "@/lib/supabase-server";
import { lireToutesLesLignes } from "@/lib/lire-toutes-les-lignes";
import type { CompteOption } from "./ecriture-manuelle/compte-search";
import type { EcritureManuelleRow } from "./ecriture-manuelle/recent-list";
import type { ChargeRowData } from "./charges-recurrentes/charge-row";
import type { ImmoRowData } from "./immobilisations/immo-row";
import type { EmployeRowData } from "./paie/employe-row";

// ---------- plan comptable ----------

export function lireComptes<T>(colonnes: string) {
  return lireToutesLesLignes<T>((from, to) =>
    supabaseServer.from("comptes_comptables").select(colonnes).order("code", { ascending: true }).range(from, to)
  );
}

// Le plan comptable pour les listes de choix des formulaires.
export async function lireComptesPourSaisie(): Promise<CompteOption[]> {
  return (await lireComptes<CompteOption>("code, libelle, classe")).rows;
}

// ---------- balance et grand livre ----------

export type MouvementCompte = { compte_id: number; debit: number; credit: number };

export async function lireMouvementsDesComptes(): Promise<MouvementCompte[]> {
  const { rows } = await lireToutesLesLignes<MouvementCompte>((from, to) =>
    supabaseServer.from("ecriture_lignes").select("compte_id, debit, credit").range(from, to)
  );
  return rows;
}

type EnteteEcriture = { date_ecriture: string; libelle: string; piece_reference: string | null };

export type LigneDuCompte = {
  debit: number;
  credit: number;
  ecritures_comptables: EnteteEcriture | EnteteEcriture[] | null;
};

export function lireLignesDuCompte(compteId: number) {
  return lireToutesLesLignes<LigneDuCompte>((from, to) =>
    supabaseServer
      .from("ecriture_lignes")
      .select("debit, credit, ecritures_comptables(date_ecriture, libelle, piece_reference)")
      .eq("compte_id", compteId)
      .range(from, to)
  );
}

// ---------- journal ----------

export type EcritureDuJournal = {
  id: number;
  date_ecriture: string;
  piece_reference: string | null;
  libelle: string;
  source_type: string;
  created_by: string | null;
};

export type LigneDuJournal = {
  ecriture_id: number;
  debit: number;
  credit: number;
  comptes_comptables: { code: string; libelle: string } | { code: string; libelle: string }[] | null;
};

export function lireEcrituresDuJournal(dateFrom: string, dateTo: string, sourceType: string) {
  return lireToutesLesLignes<EcritureDuJournal>((from, to) => {
    let query = supabaseServer
      .from("ecritures_comptables")
      .select("id, date_ecriture, piece_reference, libelle, source_type, created_by")
      .order("id", { ascending: false })
      .range(from, to);

    if (dateFrom) query = query.gte("date_ecriture", dateFrom);
    if (dateTo) query = query.lte("date_ecriture", dateTo);
    if (sourceType) query = query.eq("source_type", sourceType);

    return query;
  });
}

export async function lireLignesDuJournal(ecritureIds: number[]): Promise<LigneDuJournal[]> {
  if (ecritureIds.length === 0) return [];
  const { rows } = await lireToutesLesLignes<LigneDuJournal>((from, to) =>
    supabaseServer
      .from("ecriture_lignes")
      .select("ecriture_id, debit, credit, comptes_comptables(code, libelle)")
      .in("ecriture_id", ecritureIds)
      .range(from, to)
  );
  return rows;
}

// ---------- montants par ecriture (clients et fournisseurs) ----------

export async function lireEcrituresParSourceType(sourceType: string) {
  const { rows } = await lireToutesLesLignes<{ id: number; source_id: string }>((from, to) =>
    supabaseServer.from("ecritures_comptables").select("id, source_id").eq("source_type", sourceType).range(from, to)
  );
  return rows;
}

type LigneCompteRow = {
  ecriture_id: number;
  debit: number;
  credit: number;
  comptes_comptables: { code: string } | { code: string }[] | null;
};

// Montant (debit ou credit selon `champ`) par ecriture, uniquement pour les lignes du compte `compteCode`.
// comptes_comptables revient en objet ou en tableau d'un element selon la relation.
export async function lireMontantParEcriture(ecritureIds: number[], compteCode: string, champ: "debit" | "credit") {
  const montantByEcriture = new Map<number, number>();
  const idChunkSize = 500;

  for (let i = 0; i < ecritureIds.length; i += idChunkSize) {
    const idsChunk = ecritureIds.slice(i, i + idChunkSize);
    const { rows } = await lireToutesLesLignes<LigneCompteRow>((from, to) =>
      supabaseServer
        .from("ecriture_lignes")
        .select("ecriture_id, debit, credit, comptes_comptables(code)")
        .in("ecriture_id", idsChunk)
        .range(from, to)
    );

    for (const ligne of rows) {
      const compte = Array.isArray(ligne.comptes_comptables) ? ligne.comptes_comptables[0] : ligne.comptes_comptables;
      if (compte?.code !== compteCode) continue;
      const montant = champ === "debit" ? Number(ligne.debit ?? 0) : Number(ligne.credit ?? 0);
      montantByEcriture.set(ligne.ecriture_id, (montantByEcriture.get(ligne.ecriture_id) ?? 0) + montant);
    }
  }

  return montantByEcriture;
}

// ---------- charges, salaires, amortissements, ecritures saisies a la main ----------

// Total au debit de chacune des ecritures demandees.
async function lireDebitParEcriture(ecritureIds: number[]) {
  const { data } = await supabaseServer.from("ecriture_lignes").select("ecriture_id, debit").in("ecriture_id", ecritureIds);

  const debitByEcriture = new Map<number, number>();
  for (const ligne of (data ?? []) as { ecriture_id: number; debit: number }[]) {
    debitByEcriture.set(ligne.ecriture_id, (debitByEcriture.get(ligne.ecriture_id) ?? 0) + Number(ligne.debit ?? 0));
  }
  return debitByEcriture;
}

// Pour ce qui se passe en compta periode par periode (charge, salaire, amortissement), la source de l'ecriture
// est « numero::periode ». Rend la fonction qui donne, pour un numero, ses periodes deja passees (la plus
// recente d'abord).
async function lirePeriodesComptabilisees(sourceType: string) {
  const { data } = await supabaseServer.from("ecritures_comptables").select("source_id, id").eq("source_type", sourceType);

  const ecritures = (data ?? []) as { source_id: string; id: number }[];
  const ecritureIdBySourceId = new Map(ecritures.map((e) => [e.source_id, e.id]));
  const debitByEcritureId = await lireDebitParEcriture(ecritures.map((e) => e.id));

  return (numero: number) =>
    [...ecritureIdBySourceId.entries()]
      .filter(([sourceId]) => sourceId.startsWith(`${numero}::`))
      .map(([sourceId, ecritureId]) => ({
        periode: sourceId.split("::")[1],
        montant: debitByEcritureId.get(ecritureId) ?? 0,
      }))
      .sort((a, b) => b.periode.localeCompare(a.periode));
}

export async function lireChargesAvecPaiements(): Promise<ChargeRowData[]> {
  const { data: chargesData } = await supabaseServer
    .from("charges_recurrentes")
    .select("id, nom, categorie, montant, actif")
    .order("nom", { ascending: true });

  const charges = (chargesData ?? []) as {
    id: number;
    nom: string;
    categorie: string;
    montant: number;
    actif: boolean;
  }[];
  if (charges.length === 0) return [];

  const paiementsDe = await lirePeriodesComptabilisees("charge_recurrente");

  return charges.map((charge) => ({
    id: charge.id,
    nom: charge.nom,
    categorie: charge.categorie,
    montant: Number(charge.montant),
    actif: charge.actif,
    paiements: paiementsDe(charge.id),
  }));
}

export async function lireImmosAvecAmortissements(): Promise<ImmoRowData[]> {
  const { data: immosData } = await supabaseServer
    .from("immobilisations")
    .select("id, nom, categorie, date_acquisition, valeur_acquisition, duree_amortissement_mois, statut")
    .order("date_acquisition", { ascending: false });

  const immos = (immosData ?? []) as {
    id: number;
    nom: string;
    categorie: string | null;
    date_acquisition: string;
    valeur_acquisition: number;
    duree_amortissement_mois: number;
    statut: string;
  }[];
  if (immos.length === 0) return [];

  const amortissementsDe = await lirePeriodesComptabilisees("immobilisation_amortissement");

  return immos.map((immo) => ({
    id: immo.id,
    nom: immo.nom,
    categorie: immo.categorie,
    dateAcquisition: immo.date_acquisition,
    valeurAcquisition: Number(immo.valeur_acquisition),
    dureeAmortissementMois: immo.duree_amortissement_mois,
    statut: immo.statut,
    amortissements: amortissementsDe(immo.id),
  }));
}

export async function lireEmployesAvecPaiements(): Promise<EmployeRowData[]> {
  const { data: employesData } = await supabaseServer
    .from("employes")
    .select("id, nom, poste, salaire_mensuel, actif")
    .order("nom", { ascending: true });

  const employes = (employesData ?? []) as {
    id: number;
    nom: string;
    poste: string | null;
    salaire_mensuel: number;
    actif: boolean;
  }[];
  if (employes.length === 0) return [];

  const paiementsDe = await lirePeriodesComptabilisees("paie");

  return employes.map((employe) => ({
    id: employe.id,
    nom: employe.nom,
    poste: employe.poste,
    salaireMensuel: Number(employe.salaire_mensuel),
    actif: employe.actif,
    paiements: paiementsDe(employe.id),
  }));
}

export async function lireEcrituresManuellesRecentes(): Promise<EcritureManuelleRow[]> {
  const { data: ecritures } = await supabaseServer
    .from("ecritures_comptables")
    .select("id, date_ecriture, libelle, piece_reference, created_by")
    .eq("source_type", "ecriture_manuelle")
    .order("id", { ascending: false })
    .limit(50);

  const rows = (ecritures ?? []) as {
    id: number;
    date_ecriture: string;
    libelle: string;
    piece_reference: string | null;
    created_by: string | null;
  }[];
  if (rows.length === 0) return [];

  const totalByEcritureId = await lireDebitParEcriture(rows.map((r) => r.id));

  return rows.map((row) => ({ ...row, total: totalByEcritureId.get(row.id) ?? 0 }));
}
