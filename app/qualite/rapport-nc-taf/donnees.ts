// Rapport NC / TAF : les lectures et les comptages.

import { supabaseServer } from "@/lib/supabase-server";

export type NcRow = {
  audit: string | null;
  numero: string | null;
  processus_concerne: string | null;
  statut_correction: string | null;
  statut_ac: string | null;
  created_at: string | null;
  date_realisation_correction: string | null;
  date_realisation_ac: string | null;
};

export type TafRow = {
  audit: string | null;
  numero: string | null;
  processus_concerne: string | null;
  statut: string | null;
  created_at: string | null;
  date_realisation: string | null;
};

export async function fetchAllRows<T>(table: string, select: string): Promise<T[]> {
  const rows: T[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer.from(table).select(select).range(from, from + pageSize - 1);
    if (error) break;

    const chunk = (data ?? []) as T[];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

// Le numero encode l'annee ("AI-1-2026-NC-033", "AI-2-2025-TAF-024") - pas
// de colonne annee dediee sur ces tableaux (calques sur le classeur Excel
// d'origine CCSIQP-ENR-053), donc extraite depuis le numero.
export function parseAnnee(numero: string | null): string {
  const m = String(numero || "").match(/-(\d{4})-/);
  return m ? m[1] : "Annee inconnue";
}

// Marqueur d'un NC/TAF reporte sur l'annee suivante (jamais rattache a un
// audit ou un processus precis) - retrouve tel quel dans "audit" ("NOUVELLE
// NC OUVERTE ANNEE N+1") ET dans "processus_concerne" ("Report 2026") selon
// le tableau - meme libelle affiche dans les 2 cas plutot que de le traiter
// comme un vrai audit/processus.
function estReporte(value: string | null): boolean {
  const upper = String(value || "").toUpperCase();
  return upper.includes("NOUVELLE NC OUVERTE") || upper.includes("REPORT ");
}

// "audit" contient parfois des annotations libres collees au chiffre
// ("1\nANNULEE", "3\nTransfere en 2026 dans la AI-1-2026-TAF-038") - seul
// le chiffre en tete designe le A1/A2/A3/A4 reel, le reste est une note.
// Quand la colonne Audit vaut "audite interne" (sans chiffre), le numero de
// l'audit est lu dans le numero de la ligne ("AI-2-2026-NC-016" -> A2).
export function parsePeriode(audit: string | null, numero: string | null = null): string {
  const raw = String(audit || "").trim();
  if (estReporte(raw)) return "Reportee N+1";
  const m = raw.match(/^(\d+)/);
  if (m) return `A${m[1]}`;
  const parNumero = String(numero || "").match(/^AI[-.](\d+)[-.]\d{4}/i);
  return parNumero ? `A${parNumero[1]}` : "Non classe";
}

// Groupe par la valeur EXACTE de processus_concerne (meme convention que le
// filtre "Processus" deja present sur NC/TAF Confidentiel) - jamais fusionne
// 2 libelles qui se ressemblent (ex: 2 formulations differentes de PR4) :
// une fusion automatique serait une decision editoriale sur la taxonomie
// qualite, pas a Claude de la prendre sans qu'on le demande explicitement.
export function parseProcessus(value: string | null): string {
  const raw = String(value || "").trim();
  if (estReporte(raw)) return "Reportee N+1";
  return raw || "Non renseigne";
}

// Ordre d'affichage naturel des periodes (A1..A4 d'abord, cas particuliers
// ensuite) - jamais alphabetique (donnerait "A1, A10, A2..." des que 2
// chiffres, et les cas speciaux se retrouveraient au milieu).
const PERIODE_ORDER = ["A1", "A2", "A3", "A4"];

export function periodeRank(periode: string): number {
  const index = PERIODE_ORDER.indexOf(periode);
  return index >= 0 ? index : PERIODE_ORDER.length + (periode === "Reportee N+1" ? 0 : 1);
}

// Pas de compteur "NC realisees" global (= cloture, les 2 a la fois) -
// demande explicite : "je veux tout la realisation pas le globale" -
// Correction et AC sont suivis separement partout dans ce rapport, jamais
// combines en un seul chiffre.
export type Compte = {
  nbNc: number;
  ncCorrectionRealisees: number;
  ncAcRealisees: number;
  nbTaf: number;
  tafRealisees: number;
};

export function nouveauCompte(): Compte {
  return { nbNc: 0, ncCorrectionRealisees: 0, ncAcRealisees: 0, nbTaf: 0, tafRealisees: 0 };
}

// % calcule SEPAREMENT pour NC et pour TAF (jamais un % combine "NC+TAF" -
// demande explicite : "le % il faut qu'il reste juste pour le NC seul et
// pour le TAF seul").
export function pct(realise: number, total: number): number | null {
  return total > 0 ? Math.round((realise / total) * 1000) / 10 : null;
}

export function pctLabel(realise: number, total: number): string {
  const value = pct(realise, total);
  return value === null ? "-" : `${value}%`;
}

// "created_at" est un timestamp ISO, "date_realisation" une simple date
// "YYYY-MM-DD" (voir nc/taf actions-lignes.ts) - les 2 commencent par "YYYY-MM", donc
// meme extraction pour les 2.
export function moisKeyFromDate(value: string | null): string | null {
  const m = String(value || "").match(/^(\d{4})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}` : null;
}

export function moisRange(debut: string, fin: string): string[] {
  const mois: string[] = [];
  const [debutY, debutM] = debut.split("-").map(Number);
  const [finY, finM] = fin.split("-").map(Number);
  let y = debutY;
  let m = debutM;
  while (y < finY || (y === finY && m <= finM)) {
    mois.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return mois;
}
