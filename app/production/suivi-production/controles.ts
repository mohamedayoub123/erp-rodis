// Les controles qui bloquent ou avertissent avant d'enregistrer.

import { supabaseServer } from "@/lib/supabase-server";
import { resolveVracArticleId } from "@/lib/vrac-article";
import { lireChoixLigneCode, cleChoix, codesVracBloquesParQualite } from "@/lib/conditionnement-codes-vrac";
import { lireLotsVracDepotBPourArticle } from "@/lib/lots-vrac-depot-b";

export const MESSAGE_DEJA_PAR_LIGNE =
  "Ce code est deja saisi en Entree par ligne - l'Entree simple n'est plus possible pour ce code.";

export const MESSAGE_DEJA_SIMPLE =
  "Ce code est deja saisi en Entree simple - l'Entree par ligne n'est plus possible pour ce code.";

// La ligne appartient a un vrai programme dispatche (Programme MB OU
// Programme par ligne) des que source_numero_programme OU groupe_id est
// renseigne - une fiche "nouveau" (bouton "+" du Dashboard, cree a la
// volee sans passer par aucun programme, voir createManualEntryLigne) ne
// met ni l'un ni l'autre et n'a donc jamais de Fabrication independante a
// attendre en Conditionnement. Bug reel corrige : ne verifiait QUE
// source_numero_programme (rempli uniquement par le flux Programme MB),
// donc toute ligne dispatchee depuis "Programme par ligne" (groupe_id
// rempli, source_numero_programme toujours null, ex: AA4264V) etait vue a
// tort comme une fiche manuelle et sautait le blocage Fabrication.
async function ligneVientDunPogramme(ligneId: number): Promise<boolean> {
  const { data, error } = await supabaseServer
    .from("programme_lignes")
    .select("source_numero_programme, groupe_id")
    .eq("id", ligneId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const row = data as { source_numero_programme: number | null; groupe_id: number | null } | null;
  return row?.source_numero_programme !== null || row?.groupe_id !== null;
}

// Un doublon EXACT (meme quantite que la toute derniere saisie de ce
// (ligne, code)) vient presque toujours de rouvrir une fiche deja
// enregistree et de re-Enregistrer sans rien changer (le champ garde la
// derniere valeur saisie) - on l'ignore. Toute quantite differente est une
// vraie nouvelle fournee/correction et s'ajoute normalement (voir le cas
// WA1219 : 240 puis 42 etaient 2 productions reelles distinctes, jamais un
// remplacement de l'une par l'autre).
export async function dernierEntreeQuantiteIdentique(
  table: "production_vrac_entries" | "production_carton_entries" | "production_emballage_entries",
  ligneId: number,
  code: string,
  quantite: number
): Promise<boolean> {
  const { data } = await supabaseServer
    .from(table)
    .select("quantite")
    .eq("programme_ligne_id", ligneId)
    .eq("code", code)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const derniere = (data as { quantite: number } | null)?.quantite;
  return derniere !== undefined && derniere !== null && Number(derniere) === Number(quantite);
}

async function fabricationDejaProduite(ligneId: number, code: string): Promise<boolean> {
  const { data, error } = await supabaseServer
    .from("production_vrac_entries")
    .select("id")
    .eq("programme_ligne_id", ligneId)
    .eq("code", code)
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return Boolean(data);
}

// Le Test labo n'est pas reserve aux lignes issues d'un Programme - un
// controle qualite doit se faire sur TOUT batch physiquement fabrique, y
// compris une fiche manuelle ("+" du Dashboard).
async function testLaboEstFait(ligneId: number, code: string): Promise<boolean> {
  const { data, error } = await supabaseServer
    .from("production_rapports")
    .select("utilisateur_test_labo")
    .eq("programme_ligne_id", ligneId)
    .eq("code", code)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return Boolean((data as { utilisateur_test_labo: string | null } | null)?.utilisateur_test_labo);
}

export async function messageSiTestLaboInvalide(ligneId: number, code: string): Promise<string | null> {
  if (!(await testLaboEstFait(ligneId, code))) {
    return "Le Test labo doit etre enregistre avant de pouvoir saisir la Fabrication pour ce code.";
  }
  return null;
}

// Recalcule le hors-spec cote serveur (meme logique que NumericSpecField/
// stabilite/couleur/odeur du formulaire Test labo) - jamais confiance au
// seul calcul client pour decider si l'enregistrement doit etre bloque.
// sousDerogation debloque volontairement l'enregistrement malgre un hors
// spec, le motif etant trace separement sur le rapport.
export async function messageSiHorsSpecSansDerogation(
  ligneId: number,
  values: {
    ph: number | null;
    densite: number | null;
    viscosite: number | null;
    degreAlcool: number | null;
    stabilite: string | null;
    couleur: string | null;
    odeur: string | null;
    tauxHumidite: number | null;
    pressionAtmospherique: number | null;
    texture: string | null;
    temperatureTest: number | null;
    sousDerogation: boolean;
  }
): Promise<string | null> {
  if (values.sousDerogation) return null;

  const { data: ligneData } = await supabaseServer
    .from("programme_lignes")
    .select("article_id")
    .eq("id", ligneId)
    .maybeSingle();
  const articleId = (ligneData as { article_id: number | null } | null)?.article_id ?? null;
  if (!articleId) return null;

  const vracArticleId = await resolveVracArticleId(articleId);
  if (!vracArticleId) return null;

  const { data: specData } = await supabaseServer
    .from("articles_specs_qualite")
    .select(
      "ph_min, ph_max, viscosite_min, viscosite_max, densite_min, densite_max, degre_alcool_min, degre_alcool_max, stabilite, couleur, taux_humidite_min, taux_humidite_max, pression_atmospherique_min, pression_atmospherique_max, texture, temperature_min, temperature_max"
    )
    .eq("article_id", vracArticleId)
    .maybeSingle();
  const spec = specData as {
    ph_min: number | null;
    ph_max: number | null;
    viscosite_min: number | null;
    viscosite_max: number | null;
    densite_min: number | null;
    densite_max: number | null;
    degre_alcool_min: number | null;
    degre_alcool_max: number | null;
    stabilite: string | null;
    couleur: string | null;
    taux_humidite_min: number | null;
    taux_humidite_max: number | null;
    pression_atmospherique_min: number | null;
    pression_atmospherique_max: number | null;
    texture: string | null;
    temperature_min: number | null;
    temperature_max: number | null;
  } | null;
  if (!spec) return null;

  function horsRange(value: number | null, min: number | null, max: number | null): boolean {
    if (value === null || min === null || max === null) return false;
    return value < min || value > max;
  }

  const horsSpec =
    horsRange(values.ph, spec.ph_min, spec.ph_max) ||
    horsRange(values.densite, spec.densite_min, spec.densite_max) ||
    horsRange(values.viscosite, spec.viscosite_min, spec.viscosite_max) ||
    horsRange(values.degreAlcool, spec.degre_alcool_min, spec.degre_alcool_max) ||
    horsRange(values.tauxHumidite, spec.taux_humidite_min, spec.taux_humidite_max) ||
    horsRange(values.pressionAtmospherique, spec.pression_atmospherique_min, spec.pression_atmospherique_max) ||
    horsRange(values.temperatureTest, spec.temperature_min, spec.temperature_max) ||
    (Boolean(spec.stabilite) && values.stabilite !== "" && values.stabilite !== null && values.stabilite !== spec.stabilite) ||
    (Boolean(spec.couleur) &&
      values.couleur !== null &&
      values.couleur.trim() !== "" &&
      values.couleur.trim().toLowerCase() !== (spec.couleur || "").trim().toLowerCase()) ||
    (Boolean(spec.texture) &&
      values.texture !== null &&
      values.texture.trim() !== "" &&
      values.texture.trim().toLowerCase() !== (spec.texture || "").trim().toLowerCase()) ||
    values.odeur === "Non OK";

  if (horsSpec) {
    return 'Au moins un parametre est hors spec - coche "Je valide sous derogation" pour enregistrer quand meme.';
  }
  return null;
}

// TOUTES les raisons qui bloquent le Conditionnement de ce code, la plus importante en premier : une demande d'autorisation les
// montre toutes a l'admin (autoriser la premiere ne doit pas en faire passer une autre en silence).
export async function lireBlocagesConditionnement(ligneId: number, code: string): Promise<string[]> {
  if (!code) return [];
  const blocages: string[] = [];

  // Les 3 requetes ne dependent que de (ligneId, code), jamais l'une du
  // resultat de l'autre - lancees en parallele au lieu d'enchainer 3
  // allers-retours reseau sequentiels vers Supabase (c'etait la moitie du
  // temps de latence ressenti au Save du Conditionnement).
  const [rapportResult, vientDunProgramme, fabricationFaite, choixResult] = await Promise.all([
    supabaseServer
      .from("production_rapports")
      .select("disposition_qualite")
      .eq("programme_ligne_id", ligneId)
      .eq("code", code)
      .maybeSingle(),
    ligneVientDunPogramme(ligneId),
    fabricationDejaProduite(ligneId, code),
    lireChoixLigneCode(ligneId, code),
  ]);

  // Dashboard > Conditionnement > colonne N Lot : le code vrac se CHOISIT (liste des codes qui ont du vrac a conditionner, voir
  // lib/conditionnement-codes-vrac.ts). Code(s) vrac choisi(s) : on ne controle plus la Fabrication / le Test labo du code de la ligne, seulement
  // que le statut qualite d'un code choisi n'est pas passe a "A detruire" depuis. Table absente (script SQL pas lance) =
  // ancien fonctionnement.
  if (choixResult.ok) {
    const choix = choixResult.parLigneCode.get(cleChoix(ligneId, code)) ?? [];
    if (choix.length > 0) {
      const bloques = await codesVracBloquesParQualite(choix.map((c) => c.codeVrac));
      if (bloques.length > 0) {
        return [`Le code vrac ${bloques.join(", ")} est marque "A detruire" au Test labo - il ne peut pas etre conditionne.`];
      }
      return [];
    }
    // Ligne d'un programme sans code vrac choisi : le choix vient avant la premiere saisie (une ligne deja commencee garde son code)
    if (vientDunProgramme) {
      const { data: cartonsExistants, error: cartonsErreur } = await supabaseServer
        .from("production_carton_entries")
        .select("id")
        .eq("programme_ligne_id", ligneId)
        .in("code", [code, ""])
        .limit(1);
      if (cartonsErreur) throw new Error(cartonsErreur.message);
      if ((cartonsExistants ?? []).length === 0) {
        blocages.push("Choisis d'abord le code vrac (colonne N Lot du Conditionnement, bouton Choisir le code vrac dans le Dashboard) avant de saisir le Conditionnement.");
      }
    }
  }

  // "A recuperer" ne bloque pas (demande de l'utilisateur : tout vrac disponible peut etre conditionne) ; "A detruire" bloque toujours
  const dispositionQualite = (rapportResult.data as { disposition_qualite: string | null } | null)
    ?.disposition_qualite;
  if (dispositionQualite === "a_detruire") {
    blocages.push('Ce vrac est marque "A detruire" au Test labo - il ne peut pas etre conditionne.');
  }

  if (!vientDunProgramme) return blocages;
  // Pas de Fabrication sur CETTE ligne, mais le vrac du code est au Depot B (fabrique sur une autre ligne...) : le Conditionnement ne s'arrete pas
  if (!fabricationFaite && !(await codeAVracAuDepotB(ligneId, code))) {
    blocages.push("La Fabrication doit etre faite (vrac produit) avant de pouvoir saisir le Conditionnement pour ce code.");
  }
  return blocages;
}

// Le code a-t-il du vrac au Depot B (fabrique ou a recuperer) pour le produit de la ligne ? (lecture en erreur = non)
async function codeAVracAuDepotB(ligneId: number, code: string): Promise<boolean> {
  const { data } = await supabaseServer.from("programme_lignes").select("article_id").eq("id", ligneId).maybeSingle();
  const articleId = (data as { article_id: number | null } | null)?.article_id ?? null;
  if (!articleId) return false;
  const depotB = await lireLotsVracDepotBPourArticle(articleId);
  return depotB.ok && depotB.lots.some((lot) => lot.code === code);
}
