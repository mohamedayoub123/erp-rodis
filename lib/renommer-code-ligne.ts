import { supabaseServer } from "@/lib/supabase-server";
import { formatDate } from "@/lib/format-date";

// Dashboard Production > N Lot (bouton OK, admin) : un meme code peut etre sur PLUSIEURS lignes de programme (un lot partage entre 2 chaines,
// ou 2 programmes differents). La personne choisit alors : TOUTES les lignes (cascadeRenameProductionCode, app/production/suivi/renommer-code-partout.ts) ou
// CETTE ligne seulement (renommerCodeSurUneLigne) - les autres lignes gardent leur code, leurs saisies et leur PD.

export type LigneAvecCode = {
  id: number;
  groupe_id: number | null;
  article_id: number | null;
  produit: string | null;
  date_jour: string | null;
  zone: string | null;
  chaine: string | null;
  numero_lot: string | null;
  numero_lot_detail: { code: string; qt_vrac: number | null; qt_carton: number | null }[] | null;
};

// Reponse du bouton OK : null = renomme ; choix = le code est aussi sur d'autres lignes, rien n'est encore change
export type ResultatRenommage =
  | null
  | { erreur: string }
  | { choix: { nouveau: string; autres: string[] } }
  | { avertissement: string };

// Tables ou les saisies d'un code d'une ligne sont rangees (une ligne par ligne de programme + code)
export const TABLES_SAISIES_DU_CODE = [
  "production_vrac_entries",
  "production_carton_entries",
  "production_emballage_entries",
  "production_rapports",
  "production_code_termine",
  "conditionnement_codes_vrac",
] as const;

type Erreur = { message: string; code?: string } | null;

// La table des codes vrac choisis au Conditionnement est creee par un script SQL : absente = rien a renommer de ce cote
const tableAbsente = (erreur: Erreur) =>
  Boolean(erreur) && (erreur?.code === "42P01" || erreur?.code === "PGRST205" || /does not exist|schema cache/i.test(erreur?.message ?? ""));

export function codesDuTexte(numeroLot: string | null | undefined): string[] {
  return String(numeroLot ?? "")
    .split(",")
    .map((code) => code.trim())
    .filter(Boolean);
}

export function decrireLigne(ligne: LigneAvecCode): string {
  const endroit = [ligne.zone, ligne.chaine].filter(Boolean).join(" / ");
  return `${formatDate(ligne.date_jour)} ${endroit} (${ligne.produit || "-"})`;
}

// Toutes les lignes de programme qui portent EXACTEMENT ce code (AA10 ne ramene pas AA100)
export async function lignesAvecLeCode(code: string): Promise<{ lignes: LigneAvecCode[]; erreur: string | null }> {
  const motif = `%${code.replace(/[\\%_]/g, "\\$&")}%`;
  const lignes: LigneAvecCode[] = [];
  const taillePage = 1000;
  for (let debut = 0; ; debut += taillePage) {
    const { data, error } = await supabaseServer
      .from("programme_lignes")
      .select("id, groupe_id, article_id, produit, date_jour, zone, chaine, numero_lot, numero_lot_detail")
      .ilike("numero_lot", motif)
      .order("id", { ascending: true })
      .range(debut, debut + taillePage - 1);
    if (error) return { lignes: [], erreur: error.message };
    const page = (data ?? []) as LigneAvecCode[];
    lignes.push(...page.filter((ligne) => codesDuTexte(ligne.numero_lot).includes(code)));
    if (page.length < taillePage) return { lignes, erreur: null };
  }
}

// Renomme le code sur UNE ligne : la ligne, ses saisies (Fabrication, Conditionnement, Emballage, fiche / Test labo, Fin programme, choix du
// code vrac) et sa ligne de PD. "autres" = les autres lignes qui portent l'ancien code : rien d'elles n'est touche.
export async function renommerCodeSurUneLigne(
  ligne: LigneAvecCode,
  ancien: string,
  nouveau: string,
  autres: LigneAvecCode[]
): Promise<{ erreur: string | null; avertissements: string[] }> {
  const numeroLot = codesDuTexte(ligne.numero_lot)
    .map((code) => (code === ancien ? nouveau : code))
    .join(", ");
  const detail = Array.isArray(ligne.numero_lot_detail)
    ? ligne.numero_lot_detail.map((entree) => (entree.code === ancien ? { ...entree, code: nouveau } : entree))
    : ligne.numero_lot_detail;

  // La ligne d'abord, et seulement si elle n'a pas change entre-temps
  const { data: modifiees, error } = await supabaseServer
    .from("programme_lignes")
    .update({ numero_lot: numeroLot, numero_lot_detail: detail })
    .eq("id", ligne.id)
    .eq("numero_lot", ligne.numero_lot ?? "")
    .select("id");
  if (error) return { erreur: error.message, avertissements: [] };
  if ((modifiees ?? []).length !== 1) return { erreur: "La ligne a change entre-temps. Recharge la page.", avertissements: [] };

  const avertissements: string[] = [];
  for (const table of TABLES_SAISIES_DU_CODE) {
    const { error: erreurSaisies } = await supabaseServer.from(table).update({ code: nouveau }).eq("programme_ligne_id", ligne.id).eq("code", ancien);
    if (erreurSaisies && !tableAbsente(erreurSaisies)) avertissements.push(`des saisies n'ont pas suivi (${table} : ${erreurSaisies.message})`);
  }
  // Un Conditionnement de CETTE ligne qui a choisi ce code comme vrac suit aussi
  const { error: erreurVrac } = await supabaseServer
    .from("conditionnement_codes_vrac")
    .update({ code_vrac: nouveau })
    .eq("programme_ligne_id", ligne.id)
    .eq("code_vrac", ancien);
  if (erreurVrac && !tableAbsente(erreurVrac)) avertissements.push(`le code vrac choisi n'a pas suivi : ${erreurVrac.message}`);

  const avertissementPd = await renommerPdDeLaLigne(ligne, ancien, nouveau, autres);
  if (avertissementPd) avertissements.push(avertissementPd);

  // Les Conditionnements des AUTRES lignes qui ont choisi l'ancien code comme vrac ne changent pas : le dire
  const { data: ailleurs } = await supabaseServer
    .from("conditionnement_codes_vrac")
    .select("programme_ligne_id")
    .eq("code_vrac", ancien)
    .neq("programme_ligne_id", ligne.id)
    .limit(1);
  if ((ailleurs ?? []).length > 0) avertissements.push(`un Conditionnement d'une autre ligne a choisi ${ancien} comme vrac : il reste sur ${ancien}`);

  return { erreur: null, avertissements };
}

type LignePd = {
  id: number;
  groupe_id: number | null;
  source_groupe_id: number | null;
  article_id: number | null;
  zone: string | null;
  chaine: string | null;
  qt_vrac: number | null;
};

// Le PD retrouve son programme par source_groupe_id (son groupe_id est le numero du PD). Retourne un avertissement si le PD existe mais que sa
// ligne n'a pas pu etre reconnue.
async function renommerPdDeLaLigne(
  ligne: LigneAvecCode,
  ancien: string,
  nouveau: string,
  autres: LigneAvecCode[]
): Promise<string | null> {
  const { data, error } = await supabaseServer
    .from("programme_dispatcher_history")
    .select("id, groupe_id, source_groupe_id, article_id, zone, chaine, qt_vrac")
    .eq("code", ancien);
  if (error) return `le PD n'a pas pu etre lu : ${error.message}`;
  const lignesPd = (data ?? []) as LignePd[];

  const duProgramme = lignesPd.filter((pd) => ligne.groupe_id !== null && pd.source_groupe_id === ligne.groupe_id);
  const autresDuProgramme = autres.filter((autre) => autre.groupe_id === ligne.groupe_id);
  // aucune autre ligne de ce programme n'a ce code : tout le PD de ce programme est a cette ligne
  const retenues = autresDuProgramme.length === 0 ? duProgramme : lignesPdDeLaLigne(duProgramme, ligne, ancien, autresDuProgramme);
  // anciens PD sans programme d'origine : seulement si aucune autre ligne de ce code n'a le meme article
  const articlePartage = autres.some((autre) => autre.article_id === ligne.article_id);
  const sansOrigine = articlePartage ? [] : lignesPd.filter((pd) => pd.source_groupe_id === null && pd.article_id === ligne.article_id);

  const ids = [...retenues, ...sansOrigine].map((pd) => pd.id);
  if (ids.length > 0) {
    const { error: erreurPd } = await supabaseServer.from("programme_dispatcher_history").update({ code: nouveau }).in("id", ids);
    if (erreurPd) return `le PD n'a pas suivi : ${erreurPd.message}`;
  }
  if (duProgramme.length > 0 && retenues.length === 0) return `le PD n'a pas change : sa ligne pour ${ancien} n'a pas ete reconnue`;
  return null;
}

// Programme ou 2 lignes ont le meme code : les lignes de PD de CETTE ligne (meme article, puis chaine, zone et quantite quand ca departage)
function lignesPdDeLaLigne(lignesPd: LignePd[], ligne: LigneAvecCode, code: string, autresDuProgramme: LigneAvecCode[]): LignePd[] {
  let retenues = lignesPd.filter((pd) => pd.article_id === ligne.article_id);
  const quantite = Number(ligne.numero_lot_detail?.find((entree) => entree.code === code)?.qt_vrac ?? Number.NaN);
  const criteres: ((pd: LignePd) => boolean)[] = [
    (pd) => pd.chaine === ligne.chaine,
    (pd) => pd.zone === ligne.zone,
    (pd) => Math.abs(Number(pd.qt_vrac) - quantite) < 0.01,
  ];
  for (const critere of criteres) {
    const memes = retenues.filter(critere);
    if (memes.length > 0) retenues = memes;
  }
  // une autre ligne identique (meme article, chaine et zone) : dans chaque PD, une seule ligne part avec le nouveau code, et seulement s'il en
  // reste au moins une pour l'autre
  const jumelle = autresDuProgramme.some(
    (autre) => autre.article_id === ligne.article_id && autre.chaine === ligne.chaine && autre.zone === ligne.zone
  );
  if (!jumelle) return retenues;
  const parPd = new Map<number | null, LignePd[]>();
  for (const pd of retenues) parPd.set(pd.groupe_id, [...(parPd.get(pd.groupe_id) ?? []), pd]);
  return [...parPd.values()].filter((memePd) => memePd.length > 1).map((memePd) => memePd[memePd.length - 1]);
}
