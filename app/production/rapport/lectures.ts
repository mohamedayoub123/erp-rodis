// Lectures de la base partagees par les rapports de production et les indicateurs PR4.
import { supabaseServer } from "@/lib/supabase-server";
import { decouper } from "@/lib/decouper";

// Par paquets de numeros de ligne : toute la liste d'un coup (2 500 numeros et plus = adresse de requete trop longue) faisait echouer la lecture,
// et l'erreur etait avalee - aucun poids reel / dechet n'etait lu sur les periodes longues.
const PAQUET_LIGNES = 500;

type PoidsReelRow = { programme_ligne_id: number; code: string; poids_reel: number | null };

// Poids reel releve en Conditionnement (grammes), par ligne+code - prime sur la contenance nominale de la fiche article
// pour la conversion carton->kg (ex: 239g releve pour 237g theorique).
export async function fetchPoidsReelByLigneCode(ligneIds: number[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (ligneIds.length === 0) return map;

  const pageSize = 1000;

  for (const paquet of decouper(ligneIds, PAQUET_LIGNES)) {
    let from = 0;
    while (true) {
      const { data, error } = await supabaseServer
        .from("production_rapports")
        .select("programme_ligne_id, code, poids_reel")
        .in("programme_ligne_id", paquet)
        .not("poids_reel", "is", null)
        .range(from, from + pageSize - 1);

      if (error) break;

      const chunk = (data ?? []) as PoidsReelRow[];
      for (const row of chunk) {
        if (row.poids_reel !== null && row.poids_reel > 0) {
          map.set(`${row.programme_ligne_id}::${row.code}`, row.poids_reel);
        }
      }

      if (chunk.length < pageSize) break;
      from += pageSize;
    }
  }

  return map;
}

const DECHET_FIELDS = [
  "dechet_sleeve",
  "dechet_capsule",
  "dechet_pompe",
  "dechet_flacon",
  "dechet_pot",
  "dechet_etiquette",
  "dechet_etui",
] as const;

type DechetRow = { programme_ligne_id: number; code: string; dechet_vrac?: number | null } & Record<
  (typeof DECHET_FIELDS)[number],
  number | null
>;

// Dechets d'un code : des PIECES (les 7 champs ci-dessus) et, a part, le vrac jete en KG (jamais additionne aux pieces)
export type Dechets = { pieces: number; vracKg: number };

// Lu depuis production_carton_entries (une ligne PAR FOURNEE), PAS depuis production_rapports - ce dernier ne garde
// qu'une seule ligne par code, ECRASEE a chaque nouvelle fournee de conditionnement, donc les dechets d'une fournee
// anterieure disparaissaient silencieusement des qu'un meme code recevait une fournee plus recente.
export async function fetchDechetsByLigneCode(ligneIds: number[], avecVrac: boolean): Promise<Map<string, Dechets>> {
  const map = new Map<string, Dechets>();
  if (ligneIds.length === 0) return map;

  const columns = ["programme_ligne_id", "code", ...DECHET_FIELDS, ...(avecVrac ? ["dechet_vrac"] : [])].join(", ");
  const pageSize = 1000;

  for (const paquet of decouper(ligneIds, PAQUET_LIGNES)) {
    let from = 0;
    while (true) {
      const { data, error } = await supabaseServer
        .from("production_carton_entries")
        .select(columns)
        .in("programme_ligne_id", paquet)
        .range(from, from + pageSize - 1);

      if (error) break;

      const chunk = (data ?? []) as unknown as DechetRow[];
      for (const row of chunk) {
        const total = DECHET_FIELDS.reduce((sum, field) => sum + Number(row[field] ?? 0), 0);
        const key = `${row.programme_ligne_id}::${row.code}`;
        const avant = map.get(key) ?? { pieces: 0, vracKg: 0 };
        map.set(key, { pieces: avant.pieces + total, vracKg: avant.vracKg + Number(row.dechet_vrac ?? 0) });
      }

      if (chunk.length < pageSize) break;
      from += pageSize;
    }
  }

  return map;
}
