// Modification a la main du N° d'une NC ou d'un TAF (colonne "N°" des deux tableaux).

import { supabaseServer } from "@/lib/supabase-server";
import { isAdminUser } from "@/lib/stock-auth";
import { lireToutesLesLignes } from "@/lib/lire-toutes-les-lignes";
import type { AuditRow } from "./audit-table";

// Qui peut corriger un numero : felicite et les administrateurs.
export function peutModifierNumero(utilisateur: string | null | undefined) {
  return utilisateur === "felicite" || isAdminUser(utilisateur);
}

// Deux numeros sont les memes sans tenir compte des majuscules et des espaces en trop.
export function cleNumero(numero: unknown) {
  return String(numero ?? "").replace(/\s+/g, " ").trim().toUpperCase();
}

export async function lireNumeros(table: string) {
  const { rows, error } = await lireToutesLesLignes<{ id: number; numero: string | null }>((from, to) =>
    supabaseServer.from(table).select("id, numero").order("id", { ascending: true }).range(from, to)
  );
  if (error) throw new Error(error.message);
  return new Map(rows.map((row) => [row.id, row.numero]));
}

export type NumeroModifie = { id: number; numero: string };

type Numeros =
  | { ok: false; message: string }
  // valeurs : le numero que chaque ligne doit avoir apres l'enregistrement
  | { ok: true; valeurs: Map<number, string | null>; modifies: NumeroModifie[] };

// Compare les numeros envoyes par le tableau a ceux de la base. Sans le droit, on garde ceux de la base. Avec le droit,
// un numero ne peut ni etre efface ni reprendre celui d'une autre ligne.
export async function preparerNumeros(table: string, lignes: AuditRow[], autorise: boolean): Promise<Numeros> {
  const valeurs = await lireNumeros(table);
  if (!autorise) return { ok: true, valeurs, modifies: [] };

  const modifies: NumeroModifie[] = [];
  for (const ligne of lignes) {
    const id = Number(ligne.id);
    if (!valeurs.has(id) || ligne.numero === undefined) continue;
    const numero = String(ligne.numero ?? "").trim();
    const ancien = String(valeurs.get(id) ?? "").trim();
    if (numero === ancien) continue;
    if (!numero) return { ok: false, message: `Le numero « ${ancien} » ne peut pas etre efface.` };
    modifies.push({ id, numero });
  }

  for (const { id, numero } of modifies) valeurs.set(id, numero);
  for (const { id, numero } of modifies) {
    const cle = cleNumero(numero);
    if ([...valeurs].some(([autre, valeur]) => autre !== id && cleNumero(valeur) === cle)) {
      return { ok: false, message: `Le numero « ${numero} » est deja utilise par une autre ligne. Rien n'a ete enregistre.` };
    }
  }

  return { ok: true, valeurs, modifies };
}

// N'ecrit que les numeros : aucune autre colonne des lignes n'est touchee. Rend le message d'erreur, ou null.
export async function ecrireNumeros(table: string, modifies: NumeroModifie[]): Promise<string | null> {
  for (const { id, numero } of modifies) {
    const { error } = await supabaseServer
      .from(table)
      .update({ numero, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) return error.message;
  }
  return null;
}
