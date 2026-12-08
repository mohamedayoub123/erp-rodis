// Le controle article / machine avant d'enregistrer.

import type { PendingProgrammeRow } from "./types-dispatch";
import { supabaseServer } from "@/lib/supabase-server";
import { typeAccepte } from "@/lib/machine-type-produit";

// Revalide cote serveur (jamais confiance au seul filtrage cote client) que
// chaque article choisi est bien compatible avec la/les machine(s)
// (Conditionnement + Fabrication) choisies sur sa ligne - une machine sans
// type_produit configure (liste vide) n'est jamais bloquante, meme regle que
// cote client (voir LigneRowCells/MachineFabricationSelect).
export async function validateMachineTypeCompatibility(filledRows: PendingProgrammeRow[]): Promise<string | null> {
  const machineIds = new Set<number>();
  for (const row of filledRows) {
    if (row.machine_id) machineIds.add(row.machine_id);
    if (row.machine_fabrication_id) machineIds.add(row.machine_fabrication_id);
  }
  if (machineIds.size === 0) return null;

  const { data, error } = await supabaseServer
    .from("machines")
    .select("id, nom, type_produit")
    .in("id", [...machineIds]);

  if (error) {
    throw new Error(error.message);
  }

  const machineById = new Map(
    ((data ?? []) as { id: number; nom: string; type_produit: string[] | null }[]).map((machine) => [
      machine.id,
      machine,
    ])
  );

  for (const row of filledRows) {
    if (!row.type_article) continue;

    if (row.machine_id) {
      const machine = machineById.get(row.machine_id);
      const typeProduit = machine?.type_produit ?? [];
      if (typeProduit.length > 0 && !typeAccepte(typeProduit, row.type_article)) {
        return `"${row.produit || "Cet article"}" (${row.type_article}) n'est pas compatible avec la machine Conditionnement "${machine?.nom ?? row.chaine}".`;
      }
    }

    if (row.machine_fabrication_id) {
      const machine = machineById.get(row.machine_fabrication_id);
      const typeProduit = machine?.type_produit ?? [];
      if (typeProduit.length > 0 && !typeAccepte(typeProduit, row.type_article)) {
        return `"${row.produit || "Cet article"}" (${row.type_article}) n'est pas compatible avec la machine Fabrication "${machine?.nom ?? ""}".`;
      }
    }
  }

  return null;
}
