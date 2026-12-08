// Les lectures des ecrans du Ravitailleur par ligne.
import { supabaseServer } from "@/lib/supabase-server";
import { lireToutesLesLignes } from "@/lib/lire-toutes-les-lignes";
import { computePlCodesByGroupeId } from "@/lib/programme-pl-code";
import { buildPdLabelByCode } from "@/app/production/suivi/data";
import type { ArticleProductionInfo } from "@/app/_components/tableau-dispatcher";
import {
  countProgrammesByChaine,
  listDistinctPlCodes,
  listDistinctRemarques,
  uniqueDatesFrom,
} from "./calcul";

export type DispatcherRow = {
  id: number;
  zone?: string;
  article_id: number | null;
  date_jour: string | null;
  chaine: string | null;
  produit: string | null;
  code: string | null;
  qt_carton: number | null;
  qt_vrac: number | null;
  groupe_id: number | null;
};

// Les lignes du Dispatcher d'une zone, ou de toutes les zones (zone = null), triees par date puis par chaine
// (tri numerique : « 5 » avant « 10A »). L'ordre d'enregistrement ne suffit pas : le decoupage en lots peut
// inserer les lignes d'une chaine avant celles d'une chaine plus petite.
export async function lireLignesDispatcher(zone: string | null): Promise<DispatcherRow[]> {
  const { rows } = await lireToutesLesLignes<DispatcherRow>((from, to) => {
    const table = supabaseServer.from("programme_dispatcher_lignes");
    const requete =
      zone === null
        ? table.select("id, zone, article_id, date_jour, chaine, produit, code, qt_carton, qt_vrac, groupe_id")
        : table.select("id, article_id, date_jour, chaine, produit, code, qt_carton, qt_vrac, groupe_id").eq("zone", zone);
    return requete.order("created_at", { ascending: true }).range(from, to);
  });

  rows.sort((a, b) => {
    const dateCompare = (a.date_jour || "").localeCompare(b.date_jour || "");
    if (dateCompare !== 0) return dateCompare;
    return (a.chaine || "").localeCompare(b.chaine || "", "fr", { numeric: true });
  });

  return rows;
}

export async function lireInfosArticles(articleIds: number[]): Promise<Map<number, ArticleProductionInfo>> {
  const map = new Map<number, ArticleProductionInfo>();
  if (articleIds.length === 0) return map;

  const { data } = await supabaseServer
    .from("articles")
    .select(
      "id, piece_par_carton, dispenseur_pcs_carton, besoin_pot_flacon, besoin_capsule, besoin_sleeve, besoin_carton, besoin_etiquette, besoin_etui, besoin_dispenseur"
    )
    .in("id", articleIds);

  const rows = (data ?? []) as (ArticleProductionInfo & { id: number })[];
  for (const row of rows) {
    map.set(row.id, row);
  }

  return map;
}

// TOUTES les lignes de programme, pas seulement celles affichees : le rang PLn.annee depend de tous les groupes.
async function lireProgrammeLignesPourPl() {
  const { rows } = await lireToutesLesLignes<{ groupe_id: number | null; created_at: string; date_jour: string }>(
    (from, to) => supabaseServer.from("programme_lignes").select("groupe_id, created_at, date_jour").range(from, to)
  );
  return rows;
}

// La remarque est un champ libre pour tout le programme (voir Programme par ligne), pas par ligne : lue
// seulement pour les programmes affiches.
async function lireRemarqueParGroupe(groupeIds: number[]): Promise<Map<number, string>> {
  const map = new Map<number, string>();
  if (groupeIds.length === 0) return map;

  const { data } = await supabaseServer
    .from("programme_lignes")
    .select("groupe_id, remarque")
    .in("groupe_id", groupeIds)
    .not("remarque", "is", null);

  for (const row of (data as { groupe_id: number; remarque: string }[] | null) ?? []) {
    if (row.remarque && !map.has(row.groupe_id)) {
      map.set(row.groupe_id, row.remarque);
    }
  }

  return map;
}

// Tout ce qui accompagne les lignes affichees : numero PD de chaque code (vide tant que le code n'a pas ete
// enregistre dans un PD), besoins d'emballage des articles, et le resume de l'entete.
export async function lireContexteDesLignes(lignes: DispatcherRow[]) {
  const pdLabelByCode = await buildPdLabelByCode();
  const articleIds = [...new Set(lignes.map((row) => row.article_id).filter((id): id is number => !!id))];
  const articlesInfo = await lireInfosArticles(articleIds);
  const programmesByChaine = countProgrammesByChaine(lignes);
  const dates = uniqueDatesFrom(lignes);
  const plCodeByGroupeId = await computePlCodesByGroupeId(await lireProgrammeLignesPourPl());
  const plCodes = listDistinctPlCodes(lignes, plCodeByGroupeId);
  const groupeIdsInView = [...new Set(lignes.map((row) => row.groupe_id).filter((id): id is number => id !== null))];
  const remarques = listDistinctRemarques(lignes, await lireRemarqueParGroupe(groupeIdsInView));

  return { pdLabelByCode, articlesInfo, programmesByChaine, dates, plCodes, remarques };
}
