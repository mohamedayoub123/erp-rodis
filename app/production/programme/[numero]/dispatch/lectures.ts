// Les lectures de l'ecran Dispatch d'un programme.
import { supabaseServer } from "@/lib/supabase-server";
import { lireToutesLesLignes } from "@/lib/lire-toutes-les-lignes";

export type DispatcherRow = {
  id: number;
  zone: string;
  article_id: number | null;
  date_jour: string | null;
  chaine: string | null;
  produit: string | null;
  code: string | null;
  qt_carton: number | null;
  qt_vrac: number | null;
};

// Le groupe_id est desormais un vrai groupe_id programme_lignes (positif),
// pas une formule fixe - retrouve via source_numero_programme (voir
// syncProgrammeLignesMirror, app/production/programme/actions.ts). Null si
// ce programme n'a jamais ete dispatche.
export async function lireGroupeDuProgramme(numeroProgramme: number): Promise<number | null> {
  const { data, error } = await supabaseServer
    .from("programme_lignes")
    .select("groupe_id")
    .eq("source_numero_programme", numeroProgramme)
    .not("groupe_id", "is", null)
    .limit(1)
    .maybeSingle();

  if (error) return null;

  return (data as { groupe_id: number } | null)?.groupe_id ?? null;
}

// Les lignes du Dispatcher de ce programme seulement, triees par zone puis par chaine.
export async function lireLignesDuDispatch(groupeId: number): Promise<DispatcherRow[]> {
  const { rows } = await lireToutesLesLignes<DispatcherRow>((from, to) =>
    supabaseServer
      .from("programme_dispatcher_lignes")
      .select("id, zone, article_id, date_jour, chaine, produit, code, qt_carton, qt_vrac")
      .eq("groupe_id", groupeId)
      .order("created_at", { ascending: true })
      .range(from, to)
  );

  rows.sort((a, b) => {
    const zoneCompare = (a.zone || "").localeCompare(b.zone || "", "fr", { numeric: true });
    if (zoneCompare !== 0) return zoneCompare;
    return (a.chaine || "").localeCompare(b.chaine || "", "fr", { numeric: true });
  });

  return rows;
}

// Machine Fabrication n'existe pas sur programme_dispatcher_lignes (table
// partagee avec "Programme par ligne", qui n'a pas cette notion) - retrouvee
// ici via les lignes source du programme (programmes.machine_fabrication_id),
// associee par article_id.
export async function lireMachineFabricationParArticle(numeroProgramme: number): Promise<Map<number, string>> {
  const map = new Map<number, string>();

  const { data: lignesData } = await supabaseServer
    .from("programmes")
    .select("article_id, machine_fabrication_id")
    .eq("numero_programme", numeroProgramme);

  const lignes = (lignesData ?? []) as { article_id: number; machine_fabrication_id: number | null }[];
  const machineIds = [...new Set(lignes.map((l) => l.machine_fabrication_id).filter((id): id is number => !!id))];
  if (machineIds.length === 0) return map;

  const { data: machinesData } = await supabaseServer.from("machines").select("id, nom").in("id", machineIds);
  const machineNomById = new Map(((machinesData ?? []) as { id: number; nom: string }[]).map((m) => [m.id, m.nom]));

  for (const ligne of lignes) {
    if (ligne.machine_fabrication_id) {
      const nom = machineNomById.get(ligne.machine_fabrication_id);
      if (nom) map.set(ligne.article_id, nom);
    }
  }

  return map;
}
