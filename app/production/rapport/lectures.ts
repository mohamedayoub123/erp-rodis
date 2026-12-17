// Lectures de la base partagees par les rapports de production et les indicateurs PR4.
import { supabaseServer } from "@/lib/supabase-server";
import { decouper } from "@/lib/decouper";
import { poidsPlausible } from "@/lib/ecart-contenance";

// Par paquets de numeros de ligne : toute la liste d'un coup (2 500 numeros et plus = adresse de requete trop longue) faisait echouer la lecture,
// et l'erreur etait avalee - aucun poids reel / dechet n'etait lu sur les periodes longues.
const PAQUET_LIGNES = 500;

type PoidsReelRow = { programme_ligne_id: number; code: string | null; poids_reel: number | null; quantite?: number | string | null };

const cleLigneCode = (row: PoidsReelRow) => `${row.programme_ligne_id}::${row.code ?? ""}`;

// Toutes les lignes d'une table qui ont un poids saisi, pour un paquet de lignes de programme
async function lirePoidsSaisis(table: "production_carton_entries" | "production_rapports", colonnes: string, paquet: number[]) {
  const rows: PoidsReelRow[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabaseServer
      .from(table)
      .select(colonnes)
      .in("programme_ligne_id", paquet)
      .gt("poids_reel", 0)
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) break;
    const chunk = (data ?? []) as unknown as PoidsReelRow[];
    rows.push(...chunk);
    if (chunk.length < pageSize) break;
  }
  return rows;
}

// Contenance de l'article de chaque ligne de programme : sert a ecarter les fautes de frappe
async function lireContenanceParLigne(paquet: number[]) {
  const { data: lignes } = await supabaseServer.from("programme_lignes").select("id, article_id").in("id", paquet);
  const rows = (lignes ?? []) as { id: number; article_id: number | null }[];
  const ids = [...new Set(rows.map((l) => l.article_id).filter((id): id is number => id !== null))];
  const { data: articles } = ids.length ? await supabaseServer.from("articles").select("id, contenance").in("id", ids) : { data: [] };
  const parArticle = new Map(((articles ?? []) as { id: number; contenance: number | null }[]).map((a) => [a.id, a.contenance]));
  return new Map(rows.map((l) => [l.id, l.article_id !== null ? (parArticle.get(l.article_id) ?? null) : null]));
}

// Poids reel (grammes) par ligne+code - prime sur la contenance nominale de la fiche article pour la conversion
// carton->kg (ex: 239g releve pour 237g theorique). Ce sont les poids saisis a l'Entree du Conditionnement (simple ou
// par ligne), une fournee par ligne de production_carton_entries : moyenne ponderee par les cartons. Les saisies d'avant
// les fournees (aout 2026) sont restees dans production_rapports et servent quand le code n'a aucun poids de fournee.
export async function fetchPoidsReelByLigneCode(ligneIds: number[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (ligneIds.length === 0) return map;

  for (const paquet of decouper(ligneIds, PAQUET_LIGNES)) {
    const [fournees, anciennes, contenances] = await Promise.all([
      lirePoidsSaisis("production_carton_entries", "programme_ligne_id, code, poids_reel, quantite", paquet),
      lirePoidsSaisis("production_rapports", "programme_ligne_id, code, poids_reel", paquet),
      lireContenanceParLigne(paquet),
    ]);
    const plausible = (row: PoidsReelRow) => poidsPlausible(Number(row.poids_reel), contenances.get(row.programme_ligne_id));

    const cumul = new Map<string, { somme: number; cartons: number }>();
    for (const row of fournees.filter(plausible)) {
      const cartons = Number(row.quantite ?? 0) > 0 ? Number(row.quantite) : 1;
      const avant = cumul.get(cleLigneCode(row)) ?? { somme: 0, cartons: 0 };
      cumul.set(cleLigneCode(row), { somme: avant.somme + Number(row.poids_reel) * cartons, cartons: avant.cartons + cartons });
    }
    for (const [cle, { somme, cartons }] of cumul) map.set(cle, somme / cartons);
    for (const row of anciennes.filter(plausible)) {
      if (!map.has(cleLigneCode(row))) map.set(cleLigneCode(row), Number(row.poids_reel));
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
