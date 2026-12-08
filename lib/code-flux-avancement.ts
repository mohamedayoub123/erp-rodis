// Flux d'un code : retrouver sa ligne et ou il en est.

import { supabaseServer } from "@/lib/supabase-server";
import type { CodeFluxProduction, CodeFluxAvancement, CodeFluxEtape, CodeFluxStatut } from "@/lib/production-code-flux";

// Trace complete d'un code de dispatch precis - demande explicite : "je
// tape un code, il me dit le flux : PL, PD, TO, TI, TE, TS, entree,
// proforma livree". PL/PD viennent de programme_lignes ; la matiere
// premiere consommee et son/ses TO d'origine viennent de
// production_mp_reserve (garde la trace meme apres consommation complete,
// contrairement au Flux TO/TI qui ne regarde que le reste disponible) ;
// l'entree stock et la sortie/proforma du produit fini viennent de
// traceProduitFiniPourCode (meme fonction que le Flux TO/TI, jamais
// dupliquee).
// Un code n'a une ligne production_code_termine qu'apres un "Besoin valide" (salles de pesage / conditionnement) ou un "Fin programme".
// Avant, et sans l'un ni l'autre, il a pourtant tout son flux (programme, PD, vrac, cartons, emballage, test labo, stock) : on le
// retrouve alors par sa ligne de programme (le code est dans numero_lot) ou, a defaut, par ses saisies de production.
export async function retrouverLigneDuCode(codeSaisi: string): Promise<{ code: string; programmeLigneId: number } | null> {
  const motif = codeSaisi.replace(/[%_\\]/g, (caractere) => "\\" + caractere);
  const minuscule = codeSaisi.toLowerCase();

  const { data: lignesData } = await supabaseServer
    .from("programme_lignes")
    .select("id, groupe_id, numero_lot")
    .ilike("numero_lot", `%${motif}%`)
    .order("id", { ascending: true })
    .limit(50);
  const lignes = ((lignesData ?? []) as { id: number; groupe_id: number | null; numero_lot: string | null }[])
    .map((ligne) => ({
      ligne,
      code: (ligne.numero_lot ?? "").split(",").map((morceau) => morceau.trim()).find((morceau) => morceau.toLowerCase() === minuscule) ?? null,
    }))
    .filter((element): element is { ligne: { id: number; groupe_id: number | null; numero_lot: string | null }; code: string } => element.code !== null)
    // La ligne du vrai programme (rattachee a un groupe PL) avant une fiche "+" du meme code
    .sort((a, b) => Number(b.ligne.groupe_id !== null) - Number(a.ligne.groupe_id !== null) || a.ligne.id - b.ligne.id);
  if (lignes.length > 0) return { code: lignes[0].code, programmeLigneId: lignes[0].ligne.id };

  for (const table of ["production_rapports", "production_carton_entries", "production_emballage_entries", "production_vrac_entries"]) {
    const { data } = await supabaseServer.from(table).select("programme_ligne_id, code").ilike("code", motif).order("id", { ascending: true }).limit(1);
    const ligne = ((data ?? []) as { programme_ligne_id: number; code: string }[])[0];
    if (ligne) return { code: ligne.code, programmeLigneId: ligne.programme_ligne_id };
  }
  return null;
}

function sommeQuantites(entrees: { quantite: number }[]): number {
  return Math.round(entrees.reduce((somme, entree) => somme + Number(entree.quantite ?? 0), 0) * 100) / 100;
}

// Prevu / fait / reste de chaque etape d'un code, et son statut general (En cours des que quelque chose est fait et que tout n'est pas
// termine). Meme regles que le rapport Ecarts : une etape est "Termine" quand la quantite prevue est atteinte, "Termine manuel" quand
// "Fin programme" a ete clique, "En cours" des qu'il y a eu une saisie. Fonctionne sans aucune ligne "code termine".
export function calculerAvancement(
  code: string,
  pl: {
    numero_lot: string | null;
    numero_lot_detail: { code: string; qt_vrac: number | null; qt_carton: number | null }[] | null;
    qt_carton: number | null;
    vrac_a_fabriquer: number | null;
    programme_termine: boolean | null;
    vrac_termine: boolean | null;
    carton_termine: boolean | null;
    emballage_termine: boolean | null;
  } | null,
  production: CodeFluxProduction,
  etapesTerminees: Set<string>
): CodeFluxAvancement {
  const codesLigne = (pl?.numero_lot ?? "").split(",").map((morceau) => morceau.trim()).filter(Boolean);
  const detail = pl?.numero_lot_detail ?? [];
  const partCode =
    codesLigne.length > 1 && detail.length === codesLigne.length
      ? detail.find((entree) => (entree.code ?? "").toLowerCase() === code.toLowerCase()) ?? null
      : null;
  const vracPrevu = partCode ? partCode.qt_vrac : (pl?.vrac_a_fabriquer ?? null);
  const cartonPrevu = partCode ? partCode.qt_carton : (pl?.qt_carton ?? null);

  const vracFait = sommeQuantites(production.fabrication);
  const cartonFait = sommeQuantites(production.conditionnement);
  const emballageFait = sommeQuantites(production.emballage);

  const etape = (prevu: number | null, fait: number, manuel: boolean, natureAtteinte: boolean): CodeFluxEtape => {
    const statut: CodeFluxStatut = natureAtteinte ? "Termine" : manuel ? "Termine manuel" : fait > 0 ? "En cours" : "Pas commence";
    return { prevu, fait, reste: prevu !== null ? Math.round((prevu - fait) * 100) / 100 : null, statut };
  };

  const fin = Boolean(pl?.programme_termine);
  const vrac = etape(vracPrevu, vracFait, fin || Boolean(pl?.vrac_termine) || etapesTerminees.has("vrac"), vracPrevu !== null && vracPrevu > 0 && vracFait >= vracPrevu);
  const conditionnement = etape(
    cartonPrevu,
    cartonFait,
    fin || Boolean(pl?.carton_termine) || etapesTerminees.has("carton"),
    cartonPrevu !== null && cartonPrevu > 0 && cartonFait >= cartonPrevu
  );
  // Emballage : ce qui est a emballer = ce qui a ete conditionne
  const emballage = etape(
    cartonFait,
    emballageFait,
    fin || Boolean(pl?.emballage_termine) || etapesTerminees.has("emballage"),
    cartonFait > 0 && emballageFait >= cartonFait
  );

  const etapes = [vrac, conditionnement, emballage];
  const tousTermines = etapes.every((e) => e.statut === "Termine" || e.statut === "Termine manuel");
  const commence = vracFait > 0 || cartonFait > 0 || emballageFait > 0;
  return {
    statut: tousTermines && commence ? "Termine" : commence ? "En cours" : "Pas commence",
    vrac,
    conditionnement,
    emballage,
  };
}
