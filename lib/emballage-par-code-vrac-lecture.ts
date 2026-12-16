import { cache } from "react";
import { supabaseServer } from "@/lib/supabase-server";
import { cleChoix, codeEffectifEntree } from "@/lib/conditionnement-codes-vrac";
import { decouper } from "@/lib/decouper";
import { repartirEmballageParCodeVrac, type RepartitionEmballage } from "@/lib/emballage-par-code-vrac";

export const SQL_EMBALLAGE_CHOIX_VRAC = "scripts/sql/add_emballage_choix_vrac.sql";

// La colonne production_emballage_entries.choix_vrac_id n'existe qu'une fois le SQL lance : tant qu'elle est absente, l'Emballage marche
// exactement comme avant (une seule ligne avec le total).
export const emballageParCodeVracDisponible = cache(async () => {
  const { error } = await supabaseServer.from("production_emballage_entries").select("choix_vrac_id").limit(1);
  return !error;
});

async function lireToutes<T>(table: string, colonnes: string, ligneIds: number[]): Promise<T[]> {
  const lignes: T[] = [];
  const colonneLigne = table === "programme_lignes" ? "id" : "programme_ligne_id";
  for (const paquet of decouper(ligneIds, 200)) {
    for (let debut = 0; ; debut += 1000) {
      const { data, error } = await supabaseServer
        .from(table)
        .select(colonnes)
        .in(colonneLigne, paquet)
        .order("id", { ascending: true })
        .range(debut, debut + 999);
      if (error) throw new Error(error.message);
      const page = (data ?? []) as unknown as T[];
      lignes.push(...page);
      if (page.length < 1000) break;
    }
  }
  return lignes;
}

type Choix = { id: number; programme_ligne_id: number; code: string; code_vrac: string; created_at: string; created_by: string | null };
type Carton = { id: number; programme_ligne_id: number; code: string | null; quantite: number | string | null; created_at: string; utilisateur_conditionnement: string | null };
type Emballage = { id: number; programme_ligne_id: number; code: string | null; quantite: number | string | null; choix_vrac_id: number | null };

// Repartition par code vrac des couples (ligne, code) demandes qui ont au moins 2 codes vrac choisis ; les autres ne sont pas dans le resultat.
// Cle : cleChoix(ligneId, code). Une lecture en erreur est jetee.
export async function lireRepartitionsEmballage(demandes: { ligneId: number; code: string }[]): Promise<Map<string, RepartitionEmballage>> {
  const resultat = new Map<string, RepartitionEmballage>();
  if (demandes.length === 0 || !(await emballageParCodeVracDisponible())) return resultat;

  const ligneIds = [...new Set(demandes.map((d) => d.ligneId))];
  const [choix, lignes, cartons, emballages] = await Promise.all([
    lireToutes<Choix>("conditionnement_codes_vrac", "id, programme_ligne_id, code, code_vrac, created_at, created_by", ligneIds),
    lireToutes<{ id: number; numero_lot: string | null }>("programme_lignes", "id, numero_lot", ligneIds),
    lireToutes<Carton>("production_carton_entries", "id, programme_ligne_id, code, quantite, created_at, utilisateur_conditionnement", ligneIds),
    lireToutes<Emballage>("production_emballage_entries", "id, programme_ligne_id, code, quantite, choix_vrac_id", ligneIds),
  ]);
  const lotDe = new Map(lignes.map((l) => [l.id, l.numero_lot]));

  for (const { ligneId, code } of demandes) {
    const choisis = choix.filter((c) => c.programme_ligne_id === ligneId && c.code === code);
    if (choisis.length < 2) continue;
    const deLaDemande = (saisie: { programme_ligne_id: number; code: string | null }) =>
      saisie.programme_ligne_id === ligneId && codeEffectifEntree(saisie.code, lotDe.get(ligneId) ?? null) === code;
    resultat.set(
      cleChoix(ligneId, code),
      repartirEmballageParCodeVrac(
        choisis.map((c) => ({ id: c.id, codeVrac: c.code_vrac, creeLe: c.created_at, par: c.created_by })),
        cartons.filter(deLaDemande).map((c) => ({ id: c.id, quantite: Number(c.quantite ?? 0), creeLe: c.created_at, par: c.utilisateur_conditionnement })),
        emballages.filter(deLaDemande).map((e) => ({ id: e.id, quantite: Number(e.quantite ?? 0), choixId: e.choix_vrac_id })),
      ),
    );
  }
  return resultat;
}
