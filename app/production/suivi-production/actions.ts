"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase-server";
import { canDeletePageUser, canWritePageUser, getCurrentStockUser, isAdminUser } from "@/lib/stock-auth";
import { MAX_CARTONS_FICHE_PLUS, MAX_FICHES_PLUS_PAR_CODE, sansLimiteFichePlus } from "@/lib/limites-saisie-production";
import { estValideurTestLabo } from "@/lib/valideurs-test-labo";
import { verifierNomsConditionnement } from "@/lib/noms-conditionnement";
import { logAudit } from "@/lib/audit-log";
import { controleSaisie, type ControleSaisie } from "@/lib/autorisations";
import { typeBlocageConditionnement } from "@/lib/autorisations-regles";
import { zoneChaineDeLaFiche } from "@/lib/zone-chaine-fiche";
import {
  cleChoix,
  codesVracBloquesParQualite,
  lireChoixLigneCode,
  messageSiVracInsuffisant,
  messageSiVracInsuffisantFichePlus,
} from "@/lib/conditionnement-codes-vrac";
import { lireLotsVracDepotBPourArticle, messageSiLotPasAuDepotB } from "@/lib/lots-vrac-depot-b";
import { messageSiEmballageDepasseConditionnement } from "@/lib/emballage-vs-conditionnement";
import { trouverMessageStockNegatif } from "@/lib/controle-stock-negatif";
import { fetchVracDepotBParArticle } from "@/lib/vrac-depot-b";
import { planifierSynchroVrac } from "@/lib/vrac-stock-depot-b";
import { planifierRetourConditionnement } from "@/lib/retour-conditionnement";
import { SOURCE_VRAC_A_RECUPERER, noteVracEnRecuperationFabrication } from "@/lib/vrac-a-recuperer";
import {
  encoderRecuperations,
  fusionnerRecuperations,
  lireRecuperations,
  lireRecuperationsFormulaire,
} from "@/lib/vrac-recuperations";
import { resolveVracArticleId, resolveVracArticleIdForLigne } from "@/lib/vrac-article";
import { calculerCartonsCasiers, lireCasiersCoches, lireReleves, moyenne } from "@/lib/conditionnement-par-ligne";
import {
  MODE_PAR_LIGNE,
  fetchInfosArticleLigne,
  fetchModesSaisieConditionnement,
} from "@/lib/conditionnement-modes";
import { ajouterAnnees } from "@/lib/date-peremption";
import { fetchCoutReelDepuisReservation, fetchCoutVracParKg } from "@/lib/prix-revient";
import {
  COMPTE_EN_COURS_PRODUCTION,
  COMPTE_STOCK_MP,
  creerEcriture,
  enregistrerLotsUtilisesPourEcriture,
  supprimerEcriturePourSource,
} from "@/lib/comptabilite";

function parseOptionalNumber(formData: FormData, name: string) {
  const raw = String(formData.get(name) || "").trim().replace(",", ".");
  if (!raw) return null;
  const value = Number(raw);
  return Number.isNaN(value) ? null : value;
}

function parseOptionalText(formData: FormData, name: string) {
  const raw = String(formData.get(name) || "").trim();
  return raw || null;
}

function revalidateRapportPages() {
  revalidatePath("/production/suivi-production");
  revalidatePath("/production/suivi/dashboard");
  // Fabrication, cartons, Test labo : le stock de vrac du Depot B se recalcule apres la reponse (lib/vrac-stock-depot-b.ts)
  planifierSynchroVrac();
}

const MESSAGE_DEJA_PAR_LIGNE =
  "Ce code est deja saisi en Entree par ligne - l'Entree simple n'est plus possible pour ce code.";
const MESSAGE_DEJA_SIMPLE =
  "Ce code est deja saisi en Entree simple - l'Entree par ligne n'est plus possible pour ce code.";

// Chaque fournee de carton reellement produite doit deduire sa PART de la
// reservation MP tout de suite (pas seulement a "Fin Programme", qui peut
// ne jamais arriver et laissait la reservation bloquee indefiniment - cas
// reel confirme : Sleeve/Capsule/Flacon/Carton restes "reserves" pour
// AA4263V malgre 313/313 cartons deja produits). Part proportionnelle a ce
// que represente CETTE fournee sur le total prevu pour ce code (qtFabriquer
// / cartonPrevu) - jamais plus que ce qui reste reellement reserve. Ce qui
// n'est jamais produit (production arretee en cours de route) reste
// reserve jusqu'a "Fin Programme", qui le LIBERE (redevient disponible
// Depot B) plutot que de le consommer, puisque jamais physiquement pris.
async function consommerCartonProportionnel(
  ligneId: number,
  code: string,
  qtFabriquer: number,
  currentUser: string | null
) {
  const { data: ligneData } = await supabaseServer
    .from("programme_lignes")
    .select("qt_carton, numero_lot_detail")
    .eq("id", ligneId)
    .maybeSingle();
  const ligne = ligneData as
    | { qt_carton: number | null; numero_lot_detail: { code: string; qt_carton: number | null }[] | null }
    | null;
  if (!ligne) return;

  const detailMatch = (ligne.numero_lot_detail ?? []).find((d) => d.code === code);
  const cartonPrevuBrut = detailMatch?.qt_carton ?? ligne.qt_carton ?? null;
  // Arrondi au carton superieur ici aussi (voir computeQtCarton,
  // lib/dispatcher-shared.ts) - numero_lot_detail peut encore contenir une
  // vieille valeur non arrondie (ex: 312.5) pour une ligne enregistree avant
  // le arrondi generalise ailleurs. Sans ce ceil, le ratio qtFabriquer/
  // cartonPrevu ne vaut jamais exactement 1 meme quand tout a ete produit
  // (300/312.5 = 0.96 au lieu de 300/313 = 0.958..., dedduit alors 300.48
  // au lieu de 300 - bug reel confirme, code AA4252).
  const cartonPrevu = cartonPrevuBrut !== null ? Math.ceil(cartonPrevuBrut) : null;
  if (!cartonPrevu || cartonPrevu <= 0) return;

  const { data: codeTermineData } = await supabaseServer
    .from("production_code_termine")
    .select("id")
    .eq("programme_ligne_id", ligneId)
    .eq("code", code)
    .eq("stage", "salle_conditionnement")
    .maybeSingle();
  const codeTermine = codeTermineData as { id: number } | null;
  if (!codeTermine) return;

  const { data: reserveData } = await supabaseServer
    .from("production_mp_reserve")
    .select("id, article_mp_id, depot_id, quantite, quantite_initiale, numero_lot")
    .eq("production_code_termine_id", codeTermine.id)
    .gt("quantite", 0);
  const reserves = (reserveData ?? []) as {
    id: number;
    article_mp_id: number;
    depot_id: number;
    quantite: number;
    quantite_initiale: number;
    numero_lot: string | null;
  }[];
  if (reserves.length === 0) return;

  const ratio = Math.min(1, qtFabriquer / cartonPrevu);
  const dateJour = new Date().toISOString().slice(0, 10);

  for (const reserve of reserves) {
    const aDeduire = Math.min(reserve.quantite, Math.round(reserve.quantite_initiale * ratio * 1000) / 1000);
    if (aDeduire <= 1e-9) continue;

    const { error: insertError } = await supabaseServer.from("lots_stock_matiere_premiere").insert({
      article_id: reserve.article_mp_id,
      numero_lot: reserve.numero_lot,
      qte_entree: 0,
      qte_sortie: aDeduire,
      depot_id: reserve.depot_id,
      date_jour: dateJour,
      utilisateur: currentUser,
      note: "Consommation production",
    });
    if (insertError) {
      throw new Error(insertError.message);
    }

    const { error: updateError } = await supabaseServer
      .from("production_mp_reserve")
      .update({ quantite: reserve.quantite - aDeduire })
      .eq("id", reserve.id);
    if (updateError) {
      throw new Error(updateError.message);
    }
  }
}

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

async function fetchDepotBId(): Promise<number | null> {
  const { data } = await supabaseServer.from("depots").select("id").ilike("nom", "Depot B").maybeSingle();
  return (data as { id: number } | null)?.id ?? null;
}

// Un doublon EXACT (meme quantite que la toute derniere saisie de ce
// (ligne, code)) vient presque toujours de rouvrir une fiche deja
// enregistree et de re-Enregistrer sans rien changer (le champ garde la
// derniere valeur saisie) - on l'ignore. Toute quantite differente est une
// vraie nouvelle fournee/correction et s'ajoute normalement (voir le cas
// WA1219 : 240 puis 42 etaient 2 productions reelles distinctes, jamais un
// remplacement de l'une par l'autre).
async function dernierEntreeQuantiteIdentique(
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
async function messageSiHorsSpecSansDerogation(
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

// Statut qualite decide au Test labo - s'applique a TOUT code (y compris une
// fiche manuelle), meme principe que testLaboEstFait : un vrac "A recuperer"
// ou "A detruire" ne peut jamais etre conditionne tel quel. Une fiche
// manuelle (pas de vrai Programme source) n'a pas de Fabrication a attendre.
export async function messageSiConditionnementInvalide(ligneId: number, code: string): Promise<string | null> {
  return (await lireBlocagesConditionnement(ligneId, code))[0] ?? null;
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

// Une ligne "Programme par ligne" decoupee en plusieurs lots (voir
// buildDispatcherDraftRows) donne plusieurs codes physiques distincts
// (ex: 9000 -> 3x3000) - Conditionnement/Emballage se font par code (chaque
// lot avance independamment), donc "code" identifie precisement quel rapport
// completer (contrainte unique sur (programme_ligne_id, code) cote base).
// Fabrication reste au niveau de la ligne entiere (code = "") : le vrac est
// fabrique en un seul bloc avant meme d'etre reparti en lots/codes.
async function upsertRapport(ligneId: number, code: string, fields: Record<string, unknown>) {
  const { error } = await supabaseServer
    .from("production_rapports")
    .upsert([{ programme_ligne_id: ligneId, code, ...fields }], {
      onConflict: "programme_ligne_id,code",
    });

  if (error) {
    throw new Error(error.message);
  }
}

// De NOUVEAUX cartons de Conditionnement sur un code dont l'Emballage avait deja ete termine ("Fin programme" Emballage) doivent
// revenir a emballer : sans ca, le code restait cache en Emballage pour toujours (cas reel BCA0021 : Fin programme Emballage le
// 10/10, puis 3 cartons de Conditionnement le 15/10 qui n'arrivaient jamais en Emballage). Meme effet que "Ramener" dans
// Historique Fin programme Emballage : supprime seulement la ligne production_code_termine (stage "emballage") de ce code - cette
// etape n'a aucune reservation MP (elles sont sur pesage / salle_conditionnement). Les cartons sont deja enregistres a ce stade :
// un echec ici ne doit pas faire echouer la saisie (le code se ramene aussi a la main depuis l'historique).
async function rouvrirEmballageSiTermine(ligneId: number, code: string, currentUser: string | null) {
  const { data, error } = await supabaseServer
    .from("production_code_termine")
    .delete()
    .eq("programme_ligne_id", ligneId)
    .eq("code", code)
    .eq("stage", "emballage")
    .select("id");
  if (error || !data || data.length === 0) return;

  await logAudit({
    utilisateur: currentUser,
    module: "SuiviProduction",
    action: "modification",
    cible: code,
    resume: `Emballage rouvert pour ${code} (ligne ${ligneId}) : nouveaux cartons de Conditionnement saisis apres la Fin programme Emballage`,
  });
}

// Supprime une ligne du tableau "Suivi Production" - une ligne peut
// regrouper jusqu'a 3 entrees (fabrication/conditionnement/emballage,
// chacune de sa propre date), toutes supprimees d'un seul coup avec ce
// bouton. Sans entree du tout (ligne "generale"), c'est le rapport
// lui-meme qui est supprime. La suppression d'une entree retire aussi sa
// quantite du "reste a faire" du Dashboard, qui se recalcule automatiquement
// a partir de ces memes tables.
//
// Efface aussi les marqueurs "Besoin valide" (pesage/salle_conditionnement,
// production_code_termine) et leurs reservations MP (production_mp_reserve)
// pour ce meme (ligneId, code) - ces 2 tables n'ont AUCUNE autre page/bouton
// pour les supprimer (voir Salle de pesage/conditionnement), donc sans ce
// nettoyage ici, elles restaient bloquees pour toujours et empechaient la
// suppression du Programme par ligne parent (bug reel signale : "PL181.2026
// refuse de s'effacer" alors que fabrication/conditionnement/emballage/
// rapport avaient deja tous ete supprimes un par un).
export async function deleteSuiviProductionRowAction(targets: {
  fabricationId?: number | null;
  conditionnementId?: number | null;
  emballageId?: number | null;
  rapportId?: number | null;
  ligneId: number;
  code: string;
}) {
  const currentUser = await getCurrentStockUser();

  if (!(await canDeletePageUser(currentUser, "productionSuiviProductionListe"))) {
    throw new Error("Cet utilisateur ne peut pas supprimer cette ligne.");
  }

  const { fabricationId, conditionnementId, emballageId, rapportId, ligneId, code } = targets;

  // ligneId/code seuls (les 4 autres deja supprimes precedemment) restent
  // un cas valide - c'est justement ce qui manquait pour finir de nettoyer
  // une ligne dont il ne reste plus que ses marqueurs Besoin valide.
  if (!fabricationId && !conditionnementId && !emballageId && !rapportId && !(ligneId && code)) {
    throw new Error("Rien a supprimer.");
  }

  // Vrac mis en recuperation par cette fabrication (ligne de stock du Depot B) : s'il a deja ete repris sur une autre fiche, le retirer
  // passerait le stock de ce code en negatif. Message renvoye (pas jete : un throw perd son texte en production). Cherche aussi avec le
  // rapport seul : une fabrication dont TOUT le vrac est parti en recuperation n'a plus d'entree vrac.
  const supprimeFabrication = Boolean(fabricationId || rapportId) && Boolean(ligneId && code);
  if (supprimeFabrication) {
    const refus = await messageSiVracEnRecuperationDejaRepris(ligneId, code);
    if (refus) return { error: refus };
  }

  const deletions: PromiseLike<{ error: { message: string } | null } | void>[] = [];

  if (supprimeFabrication) {
    deletions.push(
      supabaseServer.from("lots_stock").delete().eq("note", noteVracEnRecuperationFabrication(ligneId, code))
    );
  }
  if (fabricationId) {
    deletions.push(supabaseServer.from("production_vrac_entries").delete().eq("id", fabricationId));
    // Sans ca, l'ecriture comptable "fabrication_vrac" de ce vrac restait
    // dans le Journal apres suppression de sa source (bug remonte par
    // l'utilisateur : "si j'efface il faut que le montant parte aussi").
    // Meme sourceId que celui qui la cree (voir plus haut, ligne ~725).
    deletions.push(supprimerEcriturePourSource("fabrication_vrac", `${ligneId}-${code}`));
    // Meme principe : le stock vrac mis de cote/recupere en Depot B par
    // cette fabrication (voir saveFabricationRapportAction) ne doit pas
    // rester une trace orpheline apres suppression de sa source.
    deletions.push(
      supabaseServer
        .from("lots_stock")
        .delete()
        .in("note", [noteVracMisDeCote(ligneId, code), noteVracRecuperation(ligneId, code)])
    );
  }
  if (conditionnementId) {
    deletions.push(supabaseServer.from("production_carton_entries").delete().eq("id", conditionnementId));
  }
  if (emballageId) {
    deletions.push(supabaseServer.from("production_emballage_entries").delete().eq("id", emballageId));
  }
  if (rapportId) {
    deletions.push(supabaseServer.from("production_rapports").delete().eq("id", rapportId));
  }

  if (ligneId && code) {
    deletions.push(deleteCodeTermineEtReserves(ligneId, code, currentUser));
  }

  const results = await Promise.all(deletions);
  const failed = results.find((result) => result?.error);

  if (failed?.error) {
    throw new Error(failed.error.message);
  }

  revalidatePath("/production/suivi-production");
  revalidatePath("/production/suivi/dashboard");
  if (supprimeFabrication) revalidatePath("/production/vrac-a-recuperer");
  planifierSynchroVrac();
}

// production_mp_reserve reference production_code_termine (pas
// programme_lignes directement) - doit etre supprimee AVANT, sinon la
// suppression de production_code_termine echoue sur la contrainte de cle
// etrangere.
//
// AVANT d'effacer une reserve, restitue au stock ce qu'elle avait deja
// physiquement sorti (consommerCartonProportionnel/consommerRemainingMpReserve
// reduisent reserve.quantite au fur et a mesure SANS jamais toucher
// quantite_initiale - la difference est donc exactement ce qui a deja ete
// sorti reellement). Sans ca, supprimer une ligne dont la Fabrication ou le
// Conditionnement avait deja consomme de la matiere laissait cette sortie a
// jamais orpheline (bug reel signale : stock reste a -15000 apres avoir
// efface le code qui l'avait consomme, meme apres suppression complete de
// la ligne).
async function deleteCodeTermineEtReserves(
  ligneId: number,
  code: string,
  currentUser: string | null
): Promise<{ error: { message: string } | null }> {
  // Toutes les stages (pesage, salle_conditionnement, vrac, carton,
  // emballage...), pas seulement pesage/salle_conditionnement - bug reel
  // confirme : une ligne dont le Conditionnement avait recu "Fin Programme"
  // (stage "carton", cree par markCartonTermineAction) gardait cette ligne
  // production_code_termine orpheline apres le nettoyage, bloquant ensuite
  // la suppression de programme_lignes elle-meme (violation de la contrainte
  // de cle etrangere production_code_termine_programme_ligne_id_fkey). Seuls
  // pesage/salle_conditionnement ont une reservation MP associee (voir plus
  // bas) - les autres stages n'en ont simplement aucune a restituer.
  const { data: codeTermineRows, error: fetchError } = await supabaseServer
    .from("production_code_termine")
    .select("id, stage")
    .eq("programme_ligne_id", ligneId)
    .eq("code", code);

  if (fetchError) return { error: fetchError };

  const codeTermineIds = (codeTermineRows ?? []).map((row) => row.id);
  if (codeTermineIds.length === 0) return { error: null };

  // Une reservation MP (production_mp_reserve) n'existe que pour les stages
  // pesage/salle_conditionnement (voir markVracTermineAction/le rapport
  // Conditionnement) - inclure aussi vrac/carton/emballage dans ce filtre
  // ne changerait rien (ils n'ont simplement aucune ligne correspondante),
  // la requete reste correcte avec la liste complete des ids.
  const { data: reserveRows, error: reserveFetchError } = await supabaseServer
    .from("production_mp_reserve")
    .select("article_mp_id, depot_id, numero_lot, quantite, quantite_initiale")
    .in("production_code_termine_id", codeTermineIds);
  if (reserveFetchError) return { error: reserveFetchError };

  const reserves = (reserveRows ?? []) as {
    article_mp_id: number;
    depot_id: number;
    numero_lot: string | null;
    quantite: number;
    quantite_initiale: number;
  }[];
  const dateJour = new Date().toISOString().slice(0, 10);
  const restitutions = reserves
    .map((reserve) => ({
      article_id: reserve.article_mp_id,
      numero_lot: reserve.numero_lot,
      qte_entree: Math.round((reserve.quantite_initiale - reserve.quantite) * 1000) / 1000,
      qte_sortie: 0,
      depot_id: reserve.depot_id,
      date_jour: dateJour,
      utilisateur: currentUser,
      note: "Restitution stock (ligne/code supprime)",
    }))
    .filter((row) => row.qte_entree > 1e-9);

  if (restitutions.length > 0) {
    const { error: restitutionError } = await supabaseServer
      .from("lots_stock_matiere_premiere")
      .insert(restitutions);
    if (restitutionError) return { error: restitutionError };
  }

  const { error: reserveError } = await supabaseServer
    .from("production_mp_reserve")
    .delete()
    .in("production_code_termine_id", codeTermineIds);
  if (reserveError) return { error: reserveError };

  const { error: codeTermineError } = await supabaseServer
    .from("production_code_termine")
    .delete()
    .in("id", codeTermineIds);
  return { error: codeTermineError };
}

// Nettoyage complet de TOUTES les traces de production d'une ligne entiere
// (tous ses codes) - Fabrication, Conditionnement, Emballage, Rapports,
// marqueurs Besoin valide/reserves MP, et leurs ecritures comptables
// (fabrication_vrac/conditionnement_mp). Reutilise ici pour que "Supprimer"
// depuis le Dashboard/Rapport Ecarts efface vraiment tout comme promis,
// au lieu de ne supprimer que la ligne et laisser des restes orphelins
// (bug reel : Cout Reel continuait a compter une fabrication dont la ligne
// parente n'existait plus). Ne touche jamais au stock Produit Fini deja
// entre (lots_stock) ni a son ecriture entree_production - un stock deja
// entre peut deja avoir ete vendu/livre, sa suppression reste un choix
// separe et explicite (Gestion Stock PF), jamais automatique ici.
export async function supprimerToutesTracesProductionPourLigne(
  ligneId: number,
  currentUser: string | null,
  // Un seul code : seules les traces de CE code de la ligne sont effacees, les autres codes de la ligne ne sont pas touches (suppression
  // depuis le Dashboard : on n'efface que ce qu'on a clique). Sans code : toute la ligne, comme avant.
  code?: string
): Promise<{ error: string | null }> {
  let vracQuery = supabaseServer.from("production_vrac_entries").select("id, code").eq("programme_ligne_id", ligneId);
  let cartonQuery = supabaseServer.from("production_carton_entries").select("id, code").eq("programme_ligne_id", ligneId);
  let emballageQuery = supabaseServer.from("production_emballage_entries").select("id").eq("programme_ligne_id", ligneId);
  let rapportQuery = supabaseServer.from("production_rapports").select("id, code").eq("programme_ligne_id", ligneId);
  let codeTermineQuery = supabaseServer.from("production_code_termine").select("code").eq("programme_ligne_id", ligneId);
  if (code) {
    vracQuery = vracQuery.eq("code", code);
    cartonQuery = cartonQuery.eq("code", code);
    emballageQuery = emballageQuery.eq("code", code);
    rapportQuery = rapportQuery.eq("code", code);
    codeTermineQuery = codeTermineQuery.eq("code", code);
  }
  const [{ data: vracRows }, { data: cartonRows }, { data: emballageRows }, { data: rapportRows }, { data: codeTermineRows }] =
    await Promise.all([vracQuery, cartonQuery, emballageQuery, rapportQuery, codeTermineQuery]);

  const vrac = (vracRows ?? []) as { id: number; code: string }[];
  const carton = (cartonRows ?? []) as { id: number; code: string }[];
  const emballage = (emballageRows ?? []) as { id: number }[];
  const rapports = (rapportRows ?? []) as { id: number; code: string }[];

  // Codes dont la Fabrication a pu mettre du vrac en recuperation (ligne de stock du Depot B) : ceux qui ont une entree vrac OU un
  // rapport (une fabrication dont tout le vrac est parti en recuperation n'a pas d'entree vrac). Refus si ce vrac a deja ete repris ailleurs.
  const codesFabrication = [...new Set([...vrac.map((row) => row.code), ...rapports.map((row) => row.code)])].filter(Boolean);
  for (const codeFabrication of codesFabrication) {
    const refus = await messageSiVracEnRecuperationDejaRepris(ligneId, codeFabrication);
    if (refus) return { error: refus };
  }
  const codes = new Set<string>([
    ...vrac.map((row) => row.code),
    ...carton.map((row) => row.code),
    ...((codeTermineRows ?? []) as { code: string }[]).map((row) => row.code),
  ]);

  const deletions: PromiseLike<{ error: { message: string } | null } | void>[] = [];

  for (const codeFabrication of codesFabrication) {
    deletions.push(
      supabaseServer.from("lots_stock").delete().eq("note", noteVracEnRecuperationFabrication(ligneId, codeFabrication))
    );
  }
  for (const row of vrac) {
    deletions.push(supabaseServer.from("production_vrac_entries").delete().eq("id", row.id));
    deletions.push(supprimerEcriturePourSource("fabrication_vrac", `${ligneId}-${row.code}`));
    deletions.push(
      supabaseServer
        .from("lots_stock")
        .delete()
        .in("note", [noteVracMisDeCote(ligneId, row.code), noteVracRecuperation(ligneId, row.code)])
    );
  }
  for (const row of carton) {
    deletions.push(supabaseServer.from("production_carton_entries").delete().eq("id", row.id));
    deletions.push(supprimerEcriturePourSource("conditionnement_mp", `${ligneId}-${row.code}`));
  }
  if (emballage.length > 0) {
    deletions.push(supabaseServer.from("production_emballage_entries").delete().in("id", emballage.map((row) => row.id)));
  }
  if (rapports.length > 0) {
    deletions.push(supabaseServer.from("production_rapports").delete().in("id", rapports.map((row) => row.id)));
  }
  for (const code of codes) {
    deletions.push(deleteCodeTermineEtReserves(ligneId, code, currentUser));
  }

  const results = await Promise.all(deletions);
  const failed = results.find((result) => result?.error);
  return { error: failed?.error?.message ?? null };
}

// La zone/chaine appartient a la ligne de programme (programme_lignes), pas
// au rapport (production_rapports) - modification immediate independante du
// Save du rapport, pour corriger une ligne saisie sur la mauvaise chaine.
export async function updateLigneZoneChaineAction(ligneId: number, zone: string, chaine: string) {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "productionSuiviProductionConditionnement"))) {
    throw new Error("Cet utilisateur ne peut pas modifier cette ligne.");
  }

  if (!ligneId || !zone || !chaine) {
    throw new Error("Zone/chaine invalide.");
  }

  const { error } = await supabaseServer
    .from("programme_lignes")
    .update({ zone, chaine })
    .eq("id", ligneId);

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath("/production/suivi-production");
  revalidatePath(`/production/suivi-production/conditionnement/${ligneId}`);
  revalidatePath("/production/suivi/dashboard");
}

// Next.js remplace tout throw non attrape venant d'une Server Action par un
// message generique en production ("An error occurred in the Server
// Components render...") - meme regle que dispatchExistingProgrammeLigneGroupAction
// (app/programe-par-ligne/actions.ts). Cette action gardait pourtant des
// throw non-proteges (bug reel signale : "Entrer" sur Conditionnement/
// Emballage affichait la page d'erreur generique). Plutot que de changer le
// <form action={...}> natif (qui fonctionne bien avec redirect()), on
// attrape tout ici et on redirige avec le MEME parametre &erreur= deja
// affiche par la page pour l'erreur de validation existante - seule
// l'exception speciale de redirect() (digest NEXT_REDIRECT, les 2 redirect()
// normaux de cette fonction) doit continuer a passer telle quelle.
export async function saveConditionnementRapportAction(formData: FormData) {
  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const code = String(formData.get("code") || "").trim();
  // Choix sous le champ des cartons quand on change le nombre d'une fournee deja saisie : "modifier" = le total de CETTE fournee devient
  // le nombre tape (45 -> 92 ajoute seulement 47 cartons) ; autre chose / rien = comportement d'avant (le nombre tape s'ajoute).
  const modeModifierDemande = String(formData.get("mode_quantite") || "") === "modifier";
  // Pour qu'un refus renvoie sur la fiche avec le choix "Modifier" deja coche
  const suiteModifier = modeModifierDemande ? "&modifier=1" : "";

  try {
    const currentUser = await getCurrentStockUser();

    if (!(await canWritePageUser(currentUser, "productionSuiviProductionConditionnement"))) {
      throw new Error("Cet utilisateur ne peut pas enregistrer de rapport production.");
    }

    // Le code du lot precis en cours de saisie (ex: "AA4141V" sur une ligne
    // decoupee en 3) - vide seulement pour une vieille ligne jamais reouverte
    // depuis l'ajout du suivi par code (voir la page de saisie, qui retombe
    // alors sur l'ancien rapport partage "" pour prefill).
    // Present seulement quand le formulaire a ete pre-rempli depuis une
    // fournee existante (voir la page) - id de CETTE fournee, pour corriger
    // sa ligne au lieu d'en creer une nouvelle. Vide sur "Nouvelle fournee"
    // (lien explicite sur la page, formulaire remis a zero).
    const fourneeId = Number(String(formData.get("fournee_id") || "0")) || null;

    if (!ligneId) {
      throw new Error("Ligne invalide.");
    }

    // Chef de zone / chef de ligne : seulement des noms de la liste (Production > Noms Conditionnement), quand elle n'est pas vide
    await verifierNomsConditionnement(formData);

    // Blocages : refus comme avant ; un compte qui peut demander une autorisation passe si l'admin a dit oui (lib/autorisations.ts)
    const urlSaisie = `/production/suivi-production/conditionnement/${ligneId}?code=${encodeURIComponent(code)}${suiteModifier}`;
    const controle = controleSaisie(
      { utilisateur: currentUser, etape: "conditionnement", code, ligneId, titre: "Conditionnement", unite: "cartons", url: urlSaisie },
      (message) => redirect(`${urlSaisie}&erreur=${encodeURIComponent(message)}`)
    );
    for (const message of await lireBlocagesConditionnement(ligneId, code)) {
      controle.bloquer(typeBlocageConditionnement(message), message);
    }

    // Un code deja saisi en "Entree par ligne" ne peut plus recevoir d'Entree simple : les cartons
    // seraient comptes deux fois (voir lib/conditionnement-modes.ts).
    const [modesSaisie, infosArticle] = await Promise.all([
      fetchModesSaisieConditionnement(ligneId, code),
      fetchInfosArticleLigne(ligneId),
    ]);
    if (modesSaisie.parLigne) controle.bloquer("double_saisie", MESSAGE_DEJA_PAR_LIGNE);

    const qtFabriquer = parseOptionalNumber(formData, "qt_fabriquer");
  const dateFabricationConditionnement = parseOptionalText(formData, "date_fabrication_conditionnement");
  // Date de peremption AUTOMATIQUE (fabrication + 3 ou 5 ans, voir lib/date-peremption.ts) : jamais lue
  // dans le formulaire, personne ne peut la modifier.
  const datePeremption = dateFabricationConditionnement
    ? ajouterAnnees(dateFabricationConditionnement, infosArticle.dureeConservationAns) || null
    : null;

  // date_fabrication_conditionnement/date_peremption restent sur
  // production_rapports (proprietes du LOT/code, pas de la fournee physique
  // - la meme date vaut pour toutes les fournees d'un code, y compris celle
  // saisie depuis Fabrication - voir fabrication-form.tsx). Tout le reste
  // (chef/ravitailleur/dechets/arrets...) va desormais directement sur la
  // ligne production_carton_entries de CETTE fournee (voir plus bas) - bug
  // reel corrige : ces champs etaient avant ecrases a chaque nouvelle
  // fournee du meme code (cas reel AA4238V, 3 fournees sur 3 chaines,
  // seule la derniere survivait).
  //
  // NB: le
  // Conditionnement se saisit en realite comme un AJOUT (chaque fournee
  // produite depuis la derniere saisie), pas un total cumule - confirme par
  // le cas WA1219 (240 puis 42 etaient 2 vraies fournees distinctes, 282 au
  // total) apres qu'un remplacement automatique ait par erreur efface la
  // 2e. Seul un doublon EXACT (meme quantite que la toute derniere saisie -
  // rouvrir la fiche et re-Enregistrer sans rien changer) est ignore ;
  // toute quantite differente s'ajoute normalement.
  // Chaine/zone figees au moment de CETTE fournee (voir insert plus bas) -
  // bug reel corrige : avant lues depuis programme_lignes.chaine/zone (un
  // seul champ partage par ligne), le selecteur Zone/Chaine de la page
  // Conditionnement (updateLigneZoneChaineAction, modification immediate
  // independante du Save) repeignait alors RETROACTIVEMENT la chaine de
  // TOUTES les fournees deja saisies pour cette ligne des qu'on changeait la
  // chaine pour la fournee suivante (cas reel : chaine 7 -> 2 -> 3, les 3
  // fournees affichaient "chaine 3" a la fin).
  const [{ data: ligneChaineData }, dejaCompteIdentique, fourneeExistanteResult] = await Promise.all([
    supabaseServer.from("programme_lignes").select("chaine, zone").eq("id", ligneId).maybeSingle(),
    qtFabriquer && qtFabriquer > 0
      ? dernierEntreeQuantiteIdentique("production_carton_entries", ligneId, code, qtFabriquer)
      : Promise.resolve(false),
    fourneeId
      ? supabaseServer.from("production_carton_entries").select("qt_fabriquer").eq("id", fourneeId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  // Chaine AFFICHEE sur la fiche (champs caches zone / chaine) et non celle de la ligne au moment du Save : deux iPad sur 2 chaines pour
  // une meme ligne ne se melangent plus (voir lib/zone-chaine-fiche.ts). Repli : la chaine de la ligne, comme avant.
  const ligneChaine = await zoneChaineDeLaFiche(formData, ligneChaineData as { chaine: string | null; zone: string | null } | null);
  // Correction d'une fournee DEJA saisie (voir la page, hidden "fournee_id")
  // plutot qu'un ajout : seulement si la quantite n'a pas change, car
  // consommerCartonProportionnel a deja deduit la reservation MP pour cette
  // quantite exacte a la creation - la re-deduire ici ferait une 2e
  // deduction fictive pour la MEME production reelle (bug reel confirme,
  // code AA4252 : "Consommation production" x2 pour le meme lot). Si la
  // quantite a change, on retombe sur le comportement normal (nouvelle
  // ligne, nouvelle deduction proportionnelle a la difference reelle
  // produite) - une quantite differente est une vraie nouvelle information
  // de production, pas juste une correction de saisie.
  const fourneeExistante = fourneeExistanteResult.data as { qt_fabriquer: number | null } | null;
  const modeCorrection =
    fourneeId !== null && fourneeExistante !== null && Number(fourneeExistante.qt_fabriquer ?? 0) === Number(qtFabriquer ?? 0);
  // MODIFICATION d'une fournee deja saisie dont on change le nombre de cartons (choix "Modifier cette fournee") : la ligne est corrigee (elle
  // ne se duplique pas), son total devient le nombre tape, et seule la DIFFERENCE compte pour le vrac et la reservation MP (45 -> 92 = 47 en
  // plus, pas 92). Sans ce choix, le nombre tape s'ajoute comme avant (nouvelle fournee).
  const quantiteAvant = Number(fourneeExistante?.qt_fabriquer ?? 0);
  const modeModification =
    !modeCorrection && modeModifierDemande && fourneeId !== null && fourneeExistante !== null && qtFabriquer !== null && qtFabriquer > 0;
  const cartonsEnPlus = modeModification ? (qtFabriquer ?? 0) - quantiteAvant : (qtFabriquer ?? 0);

  // Alimente le journal carton (meme principe que le Dashboard) pour que le
  // "reste" par rapport a la quantite prevue se recalcule tout seul.
  // date_jour vient de la date saisie sur le rapport (Date fabrication) au
  // lieu de la date automatique (aujourd'hui, valeur par defaut) - c'est ce
  // qui alimente la colonne "Date conditionnement" de Suivi Production.
  // Toutes les infos de CETTE fournee (chef/ravitailleur/dechets/arrets...)
  // sont portees directement par cette ligne, plus jamais partagees avec
  // les autres fournees du meme code.
  const fourneeFields = {
    chef_zone: parseOptionalText(formData, "chef_zone"),
    chef_ligne: parseOptionalText(formData, "chef_ligne"),
    ravitailleur: parseOptionalText(formData, "ravitailleur"),
    tireur: parseOptionalText(formData, "tireur"),
    nb_journaliers_conditionnement: parseOptionalNumber(formData, "nb_journaliers_conditionnement"),
    cadence: parseOptionalNumber(formData, "cadence"),
    poids_reel: parseOptionalNumber(formData, "poids_reel"),
    dechet_sleeve: parseOptionalNumber(formData, "dechet_sleeve"),
    dechet_capsule: parseOptionalNumber(formData, "dechet_capsule"),
    dechet_pompe: parseOptionalNumber(formData, "dechet_pompe"),
    dechet_flacon: parseOptionalNumber(formData, "dechet_flacon"),
    dechet_pot: parseOptionalNumber(formData, "dechet_pot"),
    dechet_etiquette: parseOptionalNumber(formData, "dechet_etiquette"),
    dechet_etui: parseOptionalNumber(formData, "dechet_etui"),
    arret_depot: parseOptionalNumber(formData, "arret_depot"),
    arret_consommable_non_livre: parseOptionalNumber(formData, "arret_consommable_non_livre"),
    arret_manque_conditionnement: parseOptionalNumber(formData, "arret_manque_conditionnement"),
    arret_manque_vrac: parseOptionalNumber(formData, "arret_manque_vrac"),
    arret_technique: parseOptionalNumber(formData, "arret_technique"),
    arret_coupure_courant: parseOptionalNumber(formData, "arret_coupure_courant"),
    arret_raclage_vrac: parseOptionalNumber(formData, "arret_raclage_vrac"),
    arret_changement_lot: parseOptionalNumber(formData, "arret_changement_lot"),
    arret_flacons_nc: parseOptionalNumber(formData, "arret_flacons_nc"),
    arret_autre: parseOptionalNumber(formData, "arret_autre"),
    temps_demarage_lot: parseOptionalText(formData, "temps_demarage_lot"),
    temps_arret_batch: parseOptionalText(formData, "temps_arret_batch"),
  };

  // Vrac des codes choisis (Dashboard > Conditionnement) : les cartons ajoutes retirent leur vrac du code ; au-dela du vrac fabrique le surplus
  // est limite a 15 cartons, plus que ca la saisie est refusee (le vrac est insuffisant). Pas de controle pour un doublon ignore ni pour une
  // correction sans changement de quantite (rien n'est ajoute). Une MODIFICATION (45 -> 92) n'ajoute que la difference (47) : c'est elle qui
  // est comparee au vrac qui reste (les 45 deja saisis ont deja retire leur vrac).
  const controleVrac = modeModification ? cartonsEnPlus > 0 : !!qtFabriquer && qtFabriquer > 0 && !dejaCompteIdentique;
  if (!modeCorrection && controleVrac) {
    const erreurVrac = await messageSiVracInsuffisant(ligneId, code, cartonsEnPlus);
    if (erreurVrac) controle.bloquer("vrac", erreurVrac);
  }
  // Rien n'est ecrit avant ce point : une saisie refusee ne laisse rien derriere elle
  await controle.verifier(modeCorrection ? null : cartonsEnPlus);
  await upsertRapport(ligneId, code, {
    date_fabrication_conditionnement: dateFabricationConditionnement,
    date_peremption: datePeremption,
  });

  const cartonInsert =
    (modeCorrection || modeModification) && fourneeId
      ? await supabaseServer
          .from("production_carton_entries")
          .update({
            ...fourneeFields,
            quantite: qtFabriquer,
            qt_fabriquer: qtFabriquer,
            ...(dateFabricationConditionnement ? { date_jour: dateFabricationConditionnement } : {}),
            chaine: ligneChaine?.chaine ?? null,
            zone: ligneChaine?.zone ?? null,
            utilisateur_conditionnement: currentUser,
            date_saisie_conditionnement: new Date().toISOString(),
          })
          .eq("id", fourneeId)
      : qtFabriquer && qtFabriquer > 0 && !dejaCompteIdentique
        ? await supabaseServer.from("production_carton_entries").insert([
            {
              programme_ligne_id: ligneId,
              code,
              quantite: qtFabriquer,
              ...(dateFabricationConditionnement ? { date_jour: dateFabricationConditionnement } : {}),
              chaine: ligneChaine?.chaine ?? null,
              zone: ligneChaine?.zone ?? null,
              ...fourneeFields,
              qt_fabriquer: qtFabriquer,
              utilisateur_conditionnement: currentUser,
              date_saisie_conditionnement: new Date().toISOString(),
            },
          ])
        : { error: null };

    if (cartonInsert.error) {
      throw new Error(cartonInsert.error.message);
    }

    if (modeModification) {
      // Seuls les cartons EN PLUS retirent leur part de la reservation MP et rouvrent l'Emballage ; une baisse ne rend rien (une
      // reservation deja consommee ne revient pas toute seule).
      if (cartonsEnPlus > 0) {
        await consommerCartonProportionnel(ligneId, code, cartonsEnPlus, currentUser);
        await rouvrirEmballageSiTermine(ligneId, code, currentUser);
      }
      await logAudit({
        utilisateur: currentUser,
        module: "SuiviProduction",
        action: "modification",
        cible: code,
        resume: `Conditionnement modifie pour ${code} (ligne ${ligneId}) : ${quantiteAvant} -> ${qtFabriquer} cartons (${
          cartonsEnPlus >= 0 ? "+" : ""
        }${Math.round(cartonsEnPlus * 100) / 100})`,
        avant: { fournee_id: fourneeId, quantite: quantiteAvant },
        apres: { fournee_id: fourneeId, quantite: qtFabriquer },
      });
    } else if (!modeCorrection && qtFabriquer && qtFabriquer > 0 && !dejaCompteIdentique) {
      await consommerCartonProportionnel(ligneId, code, qtFabriquer, currentUser);
      await rouvrirEmballageSiTermine(ligneId, code, currentUser);
    }

    await controle.consommer();
    revalidateRapportPages();
    redirect("/production/suivi/dashboard");
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error && String(error.digest).startsWith("NEXT_REDIRECT")) {
      throw error;
    }
    const message = error instanceof Error ? error.message : "Erreur inconnue pendant l'enregistrement.";
    redirect(
      `/production/suivi-production/conditionnement/${ligneId}?code=${encodeURIComponent(code)}${suiteModifier}&erreur=${encodeURIComponent(message)}`
    );
  }
}

// ENTREE PAR LIGNE du Conditionnement : la ligne saisit elle-meme 10 releves de poids, 10 releves de
// cadence (toutes les 15 min - la moyenne est enregistree dans poids_reel / cadence, comme l'Entree
// simple) et coche chaque casier sorti (jusqu'a 250) avec le nb de pieces par casier : le nb de cartons
// est CALCULE ici (casiers x pieces / pieces par carton), jamais lu dans le navigateur. Chaque Enregistrer
// cree une NOUVELLE fournee (formulaire toujours vide au depart) - pas de "doublon ignore" comme l'Entree
// simple : deux fournees de meme quantite sont normales ici. Meme deduction proportionnelle de la
// reservation MP, meme blocages qualite/fabrication. Un code deja saisi en Entree simple est refuse.
export async function saveConditionnementParLigneAction(formData: FormData) {
  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const code = String(formData.get("code") || "").trim();
  const urlPage = `/production/suivi-production/conditionnement/${ligneId}/par-ligne?code=${encodeURIComponent(code)}`;

  try {
    const currentUser = await getCurrentStockUser();

    if (!(await canWritePageUser(currentUser, "productionSuiviProductionConditionnement"))) {
      throw new Error("Cet utilisateur ne peut pas enregistrer de rapport production.");
    }
    if (!ligneId) {
      throw new Error("Ligne invalide.");
    }

    // Chef de zone / chef de ligne : seulement des noms de la liste (Production > Noms Conditionnement), quand elle n'est pas vide
    await verifierNomsConditionnement(formData);

    const controle = controleSaisie(
      { utilisateur: currentUser, etape: "conditionnement", code, ligneId, titre: "Conditionnement (entree par ligne)", unite: "cartons", url: urlPage },
      (message) => redirect(`${urlPage}&erreur=${encodeURIComponent(message)}`)
    );
    for (const message of await lireBlocagesConditionnement(ligneId, code)) {
      controle.bloquer(typeBlocageConditionnement(message), message);
    }

    const [modesSaisie, infosArticle] = await Promise.all([
      fetchModesSaisieConditionnement(ligneId, code),
      fetchInfosArticleLigne(ligneId),
    ]);
    const { piecesParCarton } = infosArticle;
    if (modesSaisie.colonneAbsente) {
      throw new Error(
        "Entree par ligne pas encore activee : le SQL add_conditionnement_par_ligne.sql doit d'abord etre execute dans Supabase."
      );
    }
    if (modesSaisie.simple) controle.bloquer("double_saisie", MESSAGE_DEJA_SIMPLE);
    if (!piecesParCarton) {
      throw new Error(
        "Le nombre de pieces par carton de cet article est inconnu (fiche Article Produit Fini) - impossible de calculer les cartons."
      );
    }

    const casiersCoches = lireCasiersCoches(formData);
    const piecesParCasier = parseOptionalNumber(formData, "pieces_par_casier");
    if (casiersCoches.length === 0) {
      throw new Error("Coche au moins un casier sorti.");
    }
    if (!piecesParCasier || piecesParCasier <= 0) {
      throw new Error("Indique le nombre de pieces dans un casier.");
    }

    const { cartons: qtFabriquer } = calculerCartonsCasiers({
      nbCasiers: casiersCoches.length,
      piecesParCasier,
      piecesParCarton,
    });
    if (qtFabriquer <= 0) {
      throw new Error("Le nombre de cartons calcule est 0 - verifie les casiers et le nombre de pieces par casier.");
    }

    // Vrac des codes choisis : surplus limite a 15 cartons au-dela du vrac fabrique, sinon la saisie est refusee (voir l'Entree simple)
    const erreurVrac = await messageSiVracInsuffisant(ligneId, code, qtFabriquer);
    if (erreurVrac) controle.bloquer("vrac", erreurVrac);
    await controle.verifier(qtFabriquer);

    const dechetVrac = parseOptionalNumber(formData, "dechet_vrac");
    if (dechetVrac !== null && dechetVrac < 0) {
      throw new Error("Le dechet de vrac (kg) ne peut pas etre negatif.");
    }

    const relevesPoids = lireReleves(formData, "poids");
    const relevesCadence = lireReleves(formData, "cadence");
    const dateFabricationConditionnement = parseOptionalText(formData, "date_fabrication_conditionnement");
    // Date de peremption AUTOMATIQUE (fabrication + 3 ou 5 ans, voir lib/date-peremption.ts) : jamais lue
    // dans le formulaire, personne ne peut la modifier.
    const datePeremption = dateFabricationConditionnement
      ? ajouterAnnees(dateFabricationConditionnement, infosArticle.dureeConservationAns) || null
      : null;

    const [{ data: ligneChaineData }] = await Promise.all([
      supabaseServer.from("programme_lignes").select("chaine, zone").eq("id", ligneId).maybeSingle(),
      upsertRapport(ligneId, code, {
        date_fabrication_conditionnement: dateFabricationConditionnement,
        date_peremption: datePeremption,
      }),
    ]);
    // Chaine AFFICHEE sur la fiche (champs caches zone / chaine), repli : celle de la ligne (voir lib/zone-chaine-fiche.ts)
    const ligneChaine = await zoneChaineDeLaFiche(formData, ligneChaineData as { chaine: string | null; zone: string | null } | null);

    const { error: insertError } = await supabaseServer.from("production_carton_entries").insert([
      {
        programme_ligne_id: ligneId,
        code,
        quantite: qtFabriquer,
        qt_fabriquer: qtFabriquer,
        ...(dateFabricationConditionnement ? { date_jour: dateFabricationConditionnement } : {}),
        chaine: ligneChaine?.chaine ?? null,
        zone: ligneChaine?.zone ?? null,
        chef_zone: parseOptionalText(formData, "chef_zone"),
        chef_ligne: parseOptionalText(formData, "chef_ligne"),
        ravitailleur: parseOptionalText(formData, "ravitailleur"),
        tireur: parseOptionalText(formData, "tireur"),
        nb_journaliers_conditionnement: parseOptionalNumber(formData, "nb_journaliers_conditionnement"),
        cadence: moyenne(relevesCadence),
        poids_reel: moyenne(relevesPoids),
        dechet_sleeve: parseOptionalNumber(formData, "dechet_sleeve"),
        dechet_capsule: parseOptionalNumber(formData, "dechet_capsule"),
        dechet_pompe: parseOptionalNumber(formData, "dechet_pompe"),
        dechet_flacon: parseOptionalNumber(formData, "dechet_flacon"),
        dechet_pot: parseOptionalNumber(formData, "dechet_pot"),
        dechet_etiquette: parseOptionalNumber(formData, "dechet_etiquette"),
        dechet_etui: parseOptionalNumber(formData, "dechet_etui"),
        arret_depot: parseOptionalNumber(formData, "arret_depot"),
        arret_consommable_non_livre: parseOptionalNumber(formData, "arret_consommable_non_livre"),
        arret_manque_conditionnement: parseOptionalNumber(formData, "arret_manque_conditionnement"),
        arret_manque_vrac: parseOptionalNumber(formData, "arret_manque_vrac"),
        arret_technique: parseOptionalNumber(formData, "arret_technique"),
        arret_coupure_courant: parseOptionalNumber(formData, "arret_coupure_courant"),
        arret_raclage_vrac: parseOptionalNumber(formData, "arret_raclage_vrac"),
        arret_changement_lot: parseOptionalNumber(formData, "arret_changement_lot"),
        arret_flacons_nc: parseOptionalNumber(formData, "arret_flacons_nc"),
        arret_autre: parseOptionalNumber(formData, "arret_autre"),
        temps_demarage_lot: parseOptionalText(formData, "temps_demarage_lot"),
        temps_arret_batch: parseOptionalText(formData, "temps_arret_batch"),
        mode_saisie: MODE_PAR_LIGNE,
        releves_poids: relevesPoids,
        releves_cadence: relevesCadence,
        casiers_coches: casiersCoches,
        pieces_par_casier: piecesParCasier,
        // Vrac jete (kg) et code pays : ces champs n'existent dans le formulaire que si leurs colonnes existent (SQL lance)
        ...(formData.has("dechet_vrac") ? { dechet_vrac: dechetVrac } : {}),
        ...(formData.has("code_pays") ? { code_pays: parseOptionalText(formData, "code_pays") } : {}),
        utilisateur_conditionnement: currentUser,
        date_saisie_conditionnement: new Date().toISOString(),
      },
    ]);
    if (insertError) {
      throw new Error(insertError.message);
    }

    await consommerCartonProportionnel(ligneId, code, qtFabriquer, currentUser);
    await rouvrirEmballageSiTermine(ligneId, code, currentUser);

    await controle.consommer();
    revalidateRapportPages();
    redirect("/production/suivi/dashboard");
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error && String(error.digest).startsWith("NEXT_REDIRECT")) {
      throw error;
    }
    const message = error instanceof Error ? error.message : "Erreur inconnue pendant l'enregistrement.";
    redirect(`${urlPage}&erreur=${encodeURIComponent(message)}`);
  }
}

// Recalcule (efface + recree si un cout est trouve) l'ecriture comptable
// "fabrication_vrac" d'un code precis, a partir de l'etat ACTUELLEMENT
// enregistre (production_rapports.vrac_fabrique) - jamais depuis des
// valeurs de formulaire, pour pouvoir etre rappelee hors d'un Enregistrer
// (voir lib/ecriture-recompute.ts, quand le prix d'un lot MP deja utilise
// ici est corrige apres coup). Exportee pour ca ; appelee aussi directement
// par saveFabricationRapportAction juste apres avoir enregistre le rapport.
export async function recalculerEcritureFabricationVrac(
  ligneId: number,
  code: string,
  currentUser: string | null,
  options?: { requireTrace?: boolean }
): Promise<void> {
  const sourceId = `${ligneId}-${code}`;
  await supprimerEcriturePourSource("fabrication_vrac", sourceId);

  const { data: rapportData } = await supabaseServer
    .from("production_rapports")
    .select("vrac_fabrique, date_fabrication_conditionnement")
    .eq("programme_ligne_id", ligneId)
    .eq("code", code)
    .maybeSingle();
  const rapport = rapportData as
    | { vrac_fabrique: number | null; date_fabrication_conditionnement: string | null }
    | null;
  const vracFabrique = rapport?.vrac_fabrique ?? null;
  if (!vracFabrique || vracFabrique <= 0) return;

  const { data: ligneData } = await supabaseServer
    .from("programme_lignes")
    .select("article_id")
    .eq("id", ligneId)
    .maybeSingle();
  const articleId = (ligneData as { article_id: number | null } | null)?.article_id ?? null;
  const vracArticleId = articleId ? await resolveVracArticleId(articleId) : null;
  if (!vracArticleId) return;

  // Prefere le cout REEL des lots effectivement reserves/consommes pour ce
  // (ligneId, code) en salle de pesage (production_mp_reserve garde la trace
  // exacte, meme si ces lots sont aujourd'hui epuises) - ne se rabat sur une
  // estimation FEFO du stock actuel que si aucune reservation n'a jamais
  // existe pour cette production (systeme trop ancien).
  const { data: codeTermineData } = await supabaseServer
    .from("production_code_termine")
    .select("id")
    .eq("programme_ligne_id", ligneId)
    .eq("code", code)
    .eq("stage", "pesage")
    .maybeSingle();
  const codeTermine = codeTermineData as { id: number } | null;
  const coutReel = codeTermine ? await fetchCoutReelDepuisReservation(codeTermine.id) : null;

  let montant: number;
  let lotsAEnregistrer;
  if (coutReel && coutReel.lotsUtilises.length > 0) {
    montant = coutReel.coutFcfa;
    lotsAEnregistrer = coutReel.lotsUtilises;
  } else {
    // Aucune reservation tracee (systeme trop ancien) : le mode strict
    // (utilise par le rattrapage historique) refuse d'inventer un cout
    // approximatif plutot que d'estimer via FEFO sur le stock actuel.
    if (options?.requireTrace) return;
    const coutVrac = await fetchCoutVracParKg(vracArticleId, vracFabrique);
    if (coutVrac.coutParKg === null) return;
    montant = coutVrac.coutTotal;
    lotsAEnregistrer = coutVrac.lotsUtilises;
  }
  if (montant <= 0) return;

  const ecritureId = await creerEcriture({
    dateEcriture: rapport?.date_fabrication_conditionnement || new Date().toISOString().slice(0, 10),
    pieceReference: code,
    libelle: `Fabrication - ${code}`,
    sourceType: "fabrication_vrac",
    sourceId,
    createdBy: currentUser,
    lignes: [
      { compteCode: COMPTE_EN_COURS_PRODUCTION, debit: montant, credit: 0 },
      { compteCode: COMPTE_STOCK_MP, debit: 0, credit: montant },
    ],
  });
  await enregistrerLotsUtilisesPourEcriture(ecritureId, lotsAEnregistrer);
}

// Mots-cles fixes utilises pour identifier/remplacer les mouvements Depot B
// crees par CETTE ligne+code (mis de cote et recuperation) sur une
// re-saisie - lots_stock n'a pas de FK vers production_rapports, ce marqueur
// texte joue ce role, meme principe que le "source_import" utilise ailleurs.
function noteVracMisDeCote(ligneId: number, code: string) {
  return `Fabrication vrac mis de cote - ligne ${ligneId} code ${code}`;
}
function noteVracRecuperation(ligneId: number, code: string) {
  return `Recuperation vrac - ligne ${ligneId} code ${code}`;
}

function arrondi3(valeur: number): number {
  return Math.round(valeur * 1000) / 1000;
}

function formaterKg(valeur: number): string {
  return valeur.toLocaleString("fr-FR", { maximumFractionDigits: 3 });
}

// Vrac que cette fiche (ligne + code) a MIS EN RECUPERATION : lignes de stock du Depot B creees a son Enregistrer (voir
// noteVracEnRecuperationFabrication), regroupees par lot, avec le stock actuel du lot (toutes entrees - toutes sorties) pour savoir ce qui
// a deja ete repris ailleurs. C'est la seule source de verite : la colonne qt_a_recuperer date de l'ancien "mis de cote" (dont le stock a
// ete retire de la base) et ne sert pas ici.
type MiseEnRecuperation = { articleId: number; depotId: number | null; numeroLot: string; total: number; solde: number };

async function lireMisesEnRecuperation(ligneId: number, code: string): Promise<MiseEnRecuperation[]> {
  const { data, error } = await supabaseServer
    .from("lots_stock")
    .select("article_id, depot_id, numero_lot, qte_entree")
    .eq("note", noteVracEnRecuperationFabrication(ligneId, code))
    .gt("qte_entree", 0);
  if (error) throw new Error(error.message);

  const groupes = new Map<string, MiseEnRecuperation>();
  for (const ligne of (data ?? []) as {
    article_id: number;
    depot_id: number | null;
    numero_lot: string | null;
    qte_entree: number | null;
  }[]) {
    const numeroLot = ligne.numero_lot ?? "";
    const cle = `${ligne.article_id}|${ligne.depot_id ?? ""}|${numeroLot}`;
    const groupe = groupes.get(cle) ?? { articleId: ligne.article_id, depotId: ligne.depot_id, numeroLot, total: 0, solde: 0 };
    groupe.total = arrondi3(groupe.total + Number(ligne.qte_entree ?? 0));
    groupes.set(cle, groupe);
  }

  for (const groupe of groupes.values()) {
    let requete = supabaseServer
      .from("lots_stock")
      .select("qte_entree, qte_sortie")
      .eq("article_id", groupe.articleId)
      .eq("numero_lot", groupe.numeroLot);
    requete = groupe.depotId === null ? requete.is("depot_id", null) : requete.eq("depot_id", groupe.depotId);
    const { data: mouvements, error: mouvementsError } = await requete;
    if (mouvementsError) throw new Error(mouvementsError.message);
    groupe.solde = arrondi3(
      ((mouvements ?? []) as { qte_entree: number | null; qte_sortie: number | null }[]).reduce(
        (somme, ligne) => somme + Number(ligne.qte_entree ?? 0) - Number(ligne.qte_sortie ?? 0),
        0
      )
    );
  }
  return [...groupes.values()];
}

// Ce qui a deja ete repris ailleurs sur ce vrac mis en recuperation (0 = intact).
function quantiteDejaReprise(mise: MiseEnRecuperation): number {
  return Math.max(0, arrondi3(mise.total - mise.solde));
}

// Message si la fiche (ligne + code) ne peut pas etre supprimee parce que son vrac mis en recuperation a deja ete repris ailleurs : le
// retirer du Depot B passerait le stock de ce code en negatif. null = on peut supprimer.
async function messageSiVracEnRecuperationDejaRepris(ligneId: number, code: string): Promise<string | null> {
  for (const mise of await lireMisesEnRecuperation(ligneId, code)) {
    const reprise = quantiteDejaReprise(mise);
    if (reprise > 1e-6) {
      return `Impossible de supprimer ${code} : du vrac qu'il a mis en recuperation (${mise.numeroLot}) a deja ete repris ailleurs (${formaterKg(reprise)} kg sur ${formaterKg(mise.total)} kg). Corrige d'abord ces recuperations.`;
    }
  }
  return null;
}

export async function saveFabricationRapportAction(formData: FormData) {
  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  // Comme Conditionnement/Emballage, la Fabrication se saisit desormais par
  // code precis (ex: "AA4141V" parmi les 3 codes d'une ligne decoupee en
  // plusieurs lots) - vide seulement pour une vieille ligne jamais reouverte
  // depuis l'ajout du suivi par code.
  const code = String(formData.get("code") || "").trim();

  // Meme raison que saveConditionnementRapportAction : Next.js remplace tout
  // throw non attrape par la page d'erreur generique - la validation "Qt a
  // recuperer"/"stock insuffisant pour recuperer" ci-dessous doit pouvoir
  // remonter un vrai message a l'utilisateur.
  try {
    const currentUser = await getCurrentStockUser();

    if (!(await canWritePageUser(currentUser, "productionSuiviProductionFabrication"))) {
      throw new Error("Cet utilisateur ne peut pas enregistrer de rapport production.");
    }

    if (!ligneId) {
      throw new Error("Ligne invalide.");
    }

    const urlSaisie = `/production/suivi-production/fabrication/${ligneId}?code=${encodeURIComponent(code)}`;
    const controle = controleSaisie(
      { utilisateur: currentUser, etape: "fabrication", code, ligneId, titre: "Fabrication", unite: "kg", url: urlSaisie },
      (message) => redirect(`${urlSaisie}&erreur=${encodeURIComponent(message)}`)
    );
    const erreurTestLabo = await messageSiTestLaboInvalide(ligneId, code);
    if (erreurTestLabo) controle.bloquer("test_labo", erreurTestLabo);

    const vracFabrique = parseOptionalNumber(formData, "vrac_fabrique");
    const dateFabricationConditionnement = parseOptionalText(formData, "date_fabrication_conditionnement");
    const { data: rapportExistantData } = await supabaseServer
      .from("production_rapports")
      .select("qt_a_recuperer, qt_vrac_recupere, code_vrac_recupere")
      .eq("programme_ligne_id", ligneId)
      .eq("code", code)
      .maybeSingle();
    const rapportExistant = rapportExistantData as {
      qt_a_recuperer: number | null;
      qt_vrac_recupere: number | null;
      code_vrac_recupere: string | null;
    } | null;
    // Le vrac "mis de cote" (qt_a_recuperer : retire du vrac envoye au Conditionnement et credite au Depot B) n'existe plus : le
    // Depot B ne contient que le vrac du module "Vrac a recuperer". Le champ "Qt a recuperer" du formulaire est la quantite
    // RECUPEREE dans ce vrac (qt_vrac_recupere) : elle s'AJOUTE au vrac et est retiree du stock du lot choisi. Un ancien mouvement
    // "mis de cote" de cette fiche est supprime a l'enregistrement (voir plus bas).
    const qtARecupererExistante = Number(rapportExistant?.qt_a_recuperer ?? 0);

    // Vrac MIS EN RECUPERATION par cette fiche (champ "Qt mise en recuperation") : la quantite fabriquee mais pas utilisee pour ce code
    // entre dans le module "Vrac a recuperer" (Depot B) sous le code de la fiche et n'est PAS envoyee au Conditionnement. Un formulaire
    // sans ce champ ne change pas ce qui est deja en recuperation. Lu depuis le stock (voir lireMisesEnRecuperation), pas depuis
    // qt_a_recuperer.
    const noteMiseEnRecuperation = noteVracEnRecuperationFabrication(ligneId, code);
    const misesEnRecuperationExistantes = await lireMisesEnRecuperation(ligneId, code);
    const qtMiseEnRecuperationExistante = arrondi3(
      misesEnRecuperationExistantes.reduce((somme, mise) => somme + mise.total, 0)
    );
    const brutMiseEnRecuperation = formData.has("qt_mise_en_recuperation")
      ? String(formData.get("qt_mise_en_recuperation") ?? "").trim().replace(",", ".")
      : null;
    const qtMiseEnRecuperationSaisie =
      brutMiseEnRecuperation === null ? null : brutMiseEnRecuperation === "" ? 0 : Number(brutMiseEnRecuperation);
    if (qtMiseEnRecuperationSaisie !== null && (!Number.isFinite(qtMiseEnRecuperationSaisie) || qtMiseEnRecuperationSaisie < 0)) {
      throw new Error("Qt mise en recuperation invalide.");
    }
    const qtMiseEnRecuperation = arrondi3(qtMiseEnRecuperationSaisie ?? qtMiseEnRecuperationExistante);
    if (qtMiseEnRecuperation > arrondi3(Math.max(0, vracFabrique ?? 0)) + 1e-6) {
      throw new Error(
        `La quantite mise en recuperation (${formaterKg(qtMiseEnRecuperation)} kg) ne peut pas depasser le vrac fabrique (${formaterKg(Math.max(0, vracFabrique ?? 0))} kg).`
      );
    }
    if (qtMiseEnRecuperation > 0 && !code) {
      throw new Error("Cette fiche n'a pas de code : impossible de mettre du vrac en recuperation.");
    }

    // Une fiche peut recuperer le vrac de PLUSIEURS codes (voir lib/vrac-recuperations.ts) : ce qu'elle avait deja pris, puis ce que
    // le formulaire demande maintenant. Un formulaire qui n'envoie pas ces champs ne change pas les recuperations existantes.
    const recuperationsExistantes = fusionnerRecuperations(
      lireRecuperations(rapportExistant?.code_vrac_recupere, rapportExistant?.qt_vrac_recupere)
    );
    const dejaPrisParCode = new Map(recuperationsExistantes.map((element) => [element.code.trim().toLowerCase(), element.quantite]));
    const qtVracRecupereExistante = recuperationsExistantes.reduce((somme, element) => somme + element.quantite, 0);
    const saisies = formData.has("qt_vrac_recupere") ? lireRecuperationsFormulaire(formData) : recuperationsExistantes;
    for (const saisie of saisies) {
      if (!Number.isFinite(saisie.quantite) || saisie.quantite < 0) {
        throw new Error("Qt a recuperer invalide.");
      }
      if (saisie.quantite > 0 && !saisie.code) {
        throw new Error("Choisis le Code vrac recupere (liste du module Vrac a recuperer) pour la Qt a recuperer.");
      }
    }
    const demandees = fusionnerRecuperations(saisies);
    if (qtMiseEnRecuperation > 0 && demandees.some((demande) => demande.code.trim().toLowerCase() === code.toLowerCase())) {
      throw new Error(
        `Le code ${code} est celui de cette fiche : tu ne peux pas le mettre en recuperation ET le recuperer sur la meme fiche.`
      );
    }

    // Lots du Depot B portant chaque code, du plus gros solde au plus petit : le stock debite est celui du lot CHOISI, pas
    // forcement celui de l'article de cette ligne (le vrac recupere peut venir d'un autre produit).
    const lotsDepotB = demandees.length > 0 ? await fetchVracDepotBParArticle({ inclureStockNul: true }) : [];
    const lotSourceParCode = new Map<string, (typeof lotsDepotB)[number] | null>();
    for (const demande of demandees) {
      const cle = demande.code.toLowerCase();
      const candidats = lotsDepotB
        .filter((lot) => lot.numeroLot.trim().toLowerCase() === cle)
        .sort((a, b) => b.solde - a.solde);
      const lotSource = candidats[0] ?? null;
      lotSourceParCode.set(cle, lotSource);

      // Le code deja enregistre sur cette fiche reste accepte ; un NOUVEAU code doit avoir du stock : un lot a 0 n'est ni visible
      // ni choisissable
      const dejaPris = dejaPrisParCode.get(cle) ?? 0;
      const codeChange = !dejaPrisParCode.has(cle);
      if (codeChange && !candidats.some((lot) => lot.solde > 1e-9)) {
        throw new Error(
          `Code vrac recupere "${demande.code}" introuvable dans le module Vrac a recuperer ou son stock est a 0 : choisis un code de la liste.`
        );
      }
      // La quantite recuperee ne peut pas depasser le stock du lot (en plus de ce que cette fiche en avait deja pris : son ancien
      // mouvement est remplace a l'enregistrement). Verifie AVANT toute ecriture.
      if (!lotSource) {
        // Ancien code hors module deja enregistre sur cette fiche : on ne peut pas en recuperer davantage
        if (codeChange || demande.quantite > dejaPris + 1e-6) {
          throw new Error(
            `Code vrac recupere "${demande.code}" introuvable dans le module Vrac a recuperer : choisis un code de la liste.`
          );
        }
      } else {
        const disponible = Math.round((lotSource.solde + dejaPris) * 1000) / 1000;
        if (demande.quantite > disponible + 1e-6) {
          controle.bloquer(
            "stock_vrac_recupere",
            `Stock insuffisant pour le lot ${lotSource.numeroLot} : disponible ${disponible} kg, demande ${demande.quantite} kg.`
          );
        }
      }
    }

    // Rien n'est ecrit avant ce point
    await controle.verifier(arrondi3((vracFabrique ?? 0) + demandees.reduce((somme, demande) => somme + demande.quantite, 0)));

    // Article vrac de cette ligne + Depot B - necessaires des que du vrac
    // est mis de cote (qt_a_recuperer) ou recupere (qt_vrac_recupere), pour
    // vraiment crediter/debiter du stock (voir plus bas) plutot que de
    // laisser cette quantite invisible nulle part (c'etait le cas avant :
    // ces 2 champs ne faisaient que deplacer un cout comptable, jamais de
    // vrai mouvement de stock).
    let vracArticleId: number | null = null;
    let depotBId: number | null = null;
    // Ecriture exacte du code de cette fiche dans le Depot B (le stock d'un code reste regroupe sous une seule ecriture, comme dans le
    // module Vrac a recuperer) : celle qui existe deja pour cet article, sinon le code tel que saisi
    let numeroLotMiseEnRecuperation = code;
    let lignesDepotBRemplacees: Record<string, unknown>[] = [];
    if (
      qtARecupererExistante > 0 ||
      qtVracRecupereExistante > 0 ||
      demandees.length > 0 ||
      qtMiseEnRecuperation > 0 ||
      misesEnRecuperationExistantes.length > 0
    ) {
      [vracArticleId, depotBId] = await Promise.all([resolveVracArticleIdForLigne(ligneId), fetchDepotBId()]);
      if (!vracArticleId || !depotBId) {
        throw new Error(
          "Impossible de mettre de cote/recuperer du vrac : article vrac ou Depot B introuvable pour cette ligne."
        );
      }

      if (qtMiseEnRecuperation > 0) {
        const { data: ecritureExistante, error: ecritureError } = await supabaseServer
          .from("lots_stock")
          .select("numero_lot")
          .eq("depot_id", depotBId)
          .eq("article_id", vracArticleId)
          .eq("code_normalise", code.toUpperCase())
          .not("numero_lot", "is", null)
          .limit(1);
        if (ecritureError) throw new Error(ecritureError.message);
        const ecriture = ((ecritureExistante ?? []) as { numero_lot: string | null }[])[0]?.numero_lot;
        if (ecriture) numeroLotMiseEnRecuperation = ecriture;
      }

      // La mise en recuperation de CETTE fiche est REMPLACEE (jamais cumulee) : si une partie a deja ete reprise sur une autre fiche, on
      // ne peut pas descendre en dessous de ce qui est parti (le stock du code passerait en negatif). Verifie AVANT toute ecriture.
      for (const mise of misesEnRecuperationExistantes) {
        const reprise = quantiteDejaReprise(mise);
        const resteSurCeLot =
          mise.articleId === vracArticleId && mise.depotId === depotBId && mise.numeroLot === numeroLotMiseEnRecuperation
            ? qtMiseEnRecuperation
            : 0;
        if (reprise > resteSurCeLot + 1e-6) {
          throw new Error(
            `Du vrac mis en recuperation par cette fiche a deja ete repris ailleurs (${formaterKg(reprise)} kg sur ${formaterKg(mise.total)} kg) : tu ne peux pas en mettre moins de ${formaterKg(reprise)} kg en recuperation.`
          );
        }
      }

      // Remplace (jamais n'accumule) les mouvements Depot B de la
      // precedente saisie de CE ligne+code AVANT de valider le solde
      // disponible ci-dessous - sinon une correction (meme quantite
      // recuperee re-enregistree) se heurterait a tort a son propre
      // mouvement precedent.
      // Les lignes qui vont etre remplacees sont gardees pour etre REMISES si l'ecriture des nouvelles echoue (voir plus bas) : sans
      // ca, une panne a cet instant ferait disparaitre du Depot B le vrac mis en recuperation / les sorties de la saisie precedente
      // alors que la fiche reste inchangee. Ces lignes n'ont que les colonnes ecrites par cette action.
      const notesRemplacees = [noteVracMisDeCote(ligneId, code), noteVracRecuperation(ligneId, code), noteMiseEnRecuperation];
      const { data: anciennesLignes, error: anciennesLignesError } = await supabaseServer
        .from("lots_stock")
        .select("article_id, depot_id, date_jour, numero_lot, code_normalise, date_fabrication, qte_entree, qte_sortie, source_import, note, utilisateur")
        .in("note", notesRemplacees);
      if (anciennesLignesError) {
        throw new Error(anciennesLignesError.message);
      }
      lignesDepotBRemplacees = (anciennesLignes ?? []) as Record<string, unknown>[];

      const { error: cleanupError } = await supabaseServer.from("lots_stock").delete().in("note", notesRemplacees);
      if (cleanupError) {
        throw new Error(cleanupError.message);
      }
    }

    const dateJourDepotB = dateFabricationConditionnement || new Date().toISOString().slice(0, 10);
    // Une sortie du Depot B par code recupere (article et code EXACT du lot dont on retire la quantite). Aucun lot du module trouve
    // (ancien code hors module deja enregistre) : pas de mouvement de stock.
    const depotBInserts: Record<string, unknown>[] = [];
    for (const demande of demandees) {
      const lotSource = lotSourceParCode.get(demande.code.toLowerCase()) ?? null;
      if (!lotSource || !depotBId) continue;

      // lots_stock.date_fabrication est NOT NULL (confirme en base) - une
      // sortie de recuperation doit donc en porter une elle aussi, meme si
      // elle ne "fabrique" rien : reprend celle du lot source (la vraie date
      // de fabrication du vrac qu'on preleve), avec repli sur la date de
      // cette fabrication si jamais introuvable.
      const { data: soldeRows, error: soldeError } = await supabaseServer
        .from("lots_stock")
        .select("qte_entree, qte_sortie, date_fabrication")
        .eq("article_id", lotSource.articleId)
        .eq("depot_id", depotBId)
        .eq("numero_lot", lotSource.numeroLot);
      if (soldeError) {
        throw new Error(soldeError.message);
      }
      // Pas de blocage si le stock du lot source est insuffisant/pas encore
      // saisi - demande explicite de l'utilisateur : la recuperation physique
      // peut avoir eu lieu avant que l'entree stock correspondante soit
      // enregistree, il faut pouvoir saisir qt_vrac_recupere quand meme
      // (le solde du lot source peut alors apparaitre negatif, assume).
      const sourceDate = (soldeRows ?? []).find(
        (row) => Number(row.qte_entree ?? 0) > 0 && row.date_fabrication
      )?.date_fabrication as string | undefined;

      depotBInserts.push({
        article_id: lotSource.articleId,
        depot_id: depotBId,
        date_jour: dateJourDepotB,
        numero_lot: lotSource.numeroLot,
        code_normalise: lotSource.numeroLot.toUpperCase(),
        date_fabrication: sourceDate || dateJourDepotB,
        qte_entree: 0,
        qte_sortie: demande.quantite,
        source_import: "web:fabrication-recuperation",
        note: noteVracRecuperation(ligneId, code),
        utilisateur: currentUser,
      });
    }
    // Le vrac mis en recuperation ENTRE dans le Depot B comme une ligne du module "Vrac a recuperer" (meme source_import) : article vrac
    // de la ligne, code de la fiche. Il est donc liste dans le module et propose ensuite dans "Code vrac recupere".
    if (qtMiseEnRecuperation > 1e-9 && vracArticleId && depotBId) {
      depotBInserts.push({
        article_id: vracArticleId,
        depot_id: depotBId,
        date_jour: dateJourDepotB,
        numero_lot: numeroLotMiseEnRecuperation,
        code_normalise: numeroLotMiseEnRecuperation.toUpperCase(),
        date_fabrication: dateJourDepotB,
        qte_entree: qtMiseEnRecuperation,
        qte_sortie: 0,
        source_import: SOURCE_VRAC_A_RECUPERER,
        note: noteMiseEnRecuperation,
        utilisateur: currentUser,
      });
    }
    if (depotBInserts.length > 0) {
      const { error: depotBInsertError } = await supabaseServer.from("lots_stock").insert(depotBInserts);
      if (depotBInsertError) {
        // L'insertion est un seul bloc (tout ou rien) : rien de nouveau n'est ecrit, on remet ce que le nettoyage venait de retirer
        if (lignesDepotBRemplacees.length > 0) {
          const { error: restaurationError } = await supabaseServer.from("lots_stock").insert(lignesDepotBRemplacees);
          if (restaurationError) console.error("Depot B : remise des lignes remplacees impossible apres un echec :", restaurationError.message);
        }
        throw new Error(depotBInsertError.message);
      }
    }

    // Ce qu'on enregistre sur la fiche : un seul code = comme avant ; plusieurs = "CODE1 (qt) + CODE2 (qt)" et le total
    const recuperationsEnregistrees = encoderRecuperations(
      demandees.map((demande) => ({
        code: lotSourceParCode.get(demande.code.toLowerCase())?.numeroLot ?? demande.code,
        quantite: demande.quantite,
      }))
    );

    // Ce qui part reellement au Conditionnement pour CE code : le vrac
    // fabrique moins ce qui est mis de cote (reste en Depot B), plus ce qui
    // est recupere d'un autre code - jamais le vrac_fabrique brut. Le champ
    // "Vrac fabrique (auto)" du formulaire, lui, continue de refleter tout
    // ce qui a ete physiquement fabrique (utilise tel quel par l'ecriture
    // comptable plus bas : la MP a ete consommee pour TOUT le vrac,
    // mis de cote ou non).
    const vracEnvoyeConditionnement =
      Math.max(0, arrondi3((vracFabrique ?? 0) - qtMiseEnRecuperation)) + recuperationsEnregistrees.total;

    // upsertRapport (production_rapports) et la suppression de l'ancienne
    // entree vrac ne dependent pas l'une de l'autre - lancees en parallele.
    const [, vracDelete] = await Promise.all([
      upsertRapport(ligneId, code, {
        machine: parseOptionalText(formData, "machine"),
        type_fabrication: parseOptionalText(formData, "type_fabrication"),
        preparateur: parseOptionalText(formData, "preparateur"),
        cuve_1_numero: parseOptionalText(formData, "cuve_1_numero"),
        cuve_1_poids: parseOptionalNumber(formData, "cuve_1_poids"),
        cuve_2_numero: parseOptionalText(formData, "cuve_2_numero"),
        cuve_2_poids: parseOptionalNumber(formData, "cuve_2_poids"),
        cuve_3_numero: parseOptionalText(formData, "cuve_3_numero"),
        cuve_3_poids: parseOptionalNumber(formData, "cuve_3_poids"),
        cuve_4_numero: parseOptionalText(formData, "cuve_4_numero"),
        cuve_4_poids: parseOptionalNumber(formData, "cuve_4_poids"),
        nb_journaliers_fabrication: parseOptionalNumber(formData, "nb_journaliers_fabrication"),
        temps_debut_preparation: parseOptionalText(formData, "temps_debut_preparation"),
        temps_envoi_echantillon_labo: parseOptionalText(formData, "temps_envoi_echantillon_labo"),
        temps_fin_test: parseOptionalText(formData, "temps_fin_test"),
        temps_vidange: parseOptionalText(formData, "temps_vidange"),
        vrac_fabrique: vracFabrique,
        qt_a_recuperer: null,
        qt_vrac_recupere: recuperationsEnregistrees.total,
        code_vrac_recupere: recuperationsEnregistrees.code,
        fabrication_arret_absence_air: parseOptionalNumber(formData, "fabrication_arret_absence_air"),
        fabrication_arret_absence_vapeur: parseOptionalNumber(formData, "fabrication_arret_absence_vapeur"),
        fabrication_arret_attente_aspiration_aqueuse: parseOptionalNumber(
          formData,
          "fabrication_arret_attente_aspiration_aqueuse"
        ),
        fabrication_arret_attente_cuves_mobiles: parseOptionalNumber(
          formData,
          "fabrication_arret_attente_cuves_mobiles"
        ),
        fabrication_arret_attente_eau_osmosee: parseOptionalNumber(formData, "fabrication_arret_attente_eau_osmosee"),
        fabrication_arret_coupure_electrique: parseOptionalNumber(formData, "fabrication_arret_coupure_electrique"),
        fabrication_arret_maintenance_plateforme: parseOptionalNumber(
          formData,
          "fabrication_arret_maintenance_plateforme"
        ),
        fabrication_arret_manque_cuves_mobiles: parseOptionalNumber(formData, "fabrication_arret_manque_cuves_mobiles"),
        fabrication_arret_probleme_pompe: parseOptionalNumber(formData, "fabrication_arret_probleme_pompe"),
        fabrication_arret_probleme_ph: parseOptionalNumber(formData, "fabrication_arret_probleme_ph"),
        fabrication_arret_probleme_technique: parseOptionalNumber(formData, "fabrication_arret_probleme_technique"),
        date_fabrication_conditionnement: dateFabricationConditionnement,
        utilisateur_fabrication: currentUser,
        date_saisie_fabrication: new Date().toISOString(),
      }),
      // La Fabrication d'un code est un seul evenement (une seule "cuvee"),
      // pas une accumulation au fil des saisies comme Conditionnement/
      // Emballage - retire toujours l'ancienne entree avant d'inserer la
      // nouvelle (voir plus bas) pour qu'une correction (ex: cuve 2 remplie
      // apres coup, ou qt_a_recuperer ajuste) REMPLACE l'ancien total au
      // lieu de s'y ajouter.
      supabaseServer.from("production_vrac_entries").delete().eq("programme_ligne_id", ligneId).eq("code", code),
    ]);

    if (vracDelete.error) {
      throw new Error(vracDelete.error.message);
    }

    // Alimente le journal vrac (meme principe que le Dashboard) pour que le
    // "reste" par rapport a la quantite prevue se recalcule tout seul.
    // date_jour vient de la date saisie sur le rapport (Date fabrication) au
    // lieu de la date automatique (aujourd'hui, valeur par defaut) - c'est ce
    // qui alimente la colonne "Date fabrication" de Suivi Production.
    const vracInsert =
      vracEnvoyeConditionnement > 0
        ? await supabaseServer.from("production_vrac_entries").insert([
            {
              programme_ligne_id: ligneId,
              code,
              quantite: vracEnvoyeConditionnement,
              ...(dateFabricationConditionnement ? { date_jour: dateFabricationConditionnement } : {}),
            },
          ])
        : { error: null };

    if (vracInsert.error) {
      throw new Error(vracInsert.error.message);
    }

    // Ecriture comptable automatique (En-cours de production/Stock MP) -
    // basee sur vrac_fabrique (tout ce qui a ete physiquement fabrique, mis
    // de cote ou non - la MP a ete consommee pour l'ensemble). Meme
    // remplacement que production_vrac_entries (une Fabrication = un seul
    // evenement, jamais un ajout). Try/catch qui n'interrompt pas
    // l'enregistrement du rapport si la comptabilite echoue.
    if (vracFabrique && vracFabrique > 0) {
      try {
        await recalculerEcritureFabricationVrac(ligneId, code, currentUser);
      } catch (comptaError) {
        console.error("Ecriture comptable fabrication echouee:", comptaError);
      }
    }

    // Trace de la mise en recuperation (creation / changement / retrait), comme le module Vrac a recuperer
    if (Math.abs(qtMiseEnRecuperation - qtMiseEnRecuperationExistante) > 1e-6) {
      await logAudit({
        utilisateur: currentUser,
        module: "Stock",
        // Jamais "suppression" : la page Historique proposerait un bouton Restaurer sans sens pour cette ligne ; un retrait est une
        // modification (X kg -> 0)
        action: qtMiseEnRecuperationExistante > 0 ? "modification" : "creation",
        cible: code,
        resume: `Fabrication ${code} (ligne ${ligneId}) : vrac mis en recuperation (Depot B) ${formaterKg(qtMiseEnRecuperationExistante)} kg -> ${formaterKg(qtMiseEnRecuperation)} kg`,
        avant: { qt_mise_en_recuperation: qtMiseEnRecuperationExistante },
        apres: { qt_mise_en_recuperation: qtMiseEnRecuperation, code: numeroLotMiseEnRecuperation },
      });
      revalidatePath("/production/vrac-a-recuperer");
      revalidatePath("/depots");
    }

    await controle.consommer();
    revalidateRapportPages();
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error && String(error.digest).startsWith("NEXT_REDIRECT")) {
      throw error;
    }
    const message = error instanceof Error ? error.message : "Erreur inconnue pendant l'enregistrement.";
    redirect(
      `/production/suivi-production/fabrication/${ligneId}?code=${encodeURIComponent(code)}&erreur=${encodeURIComponent(message)}`
    );
  }

  redirect("/production/suivi/dashboard");
}

export async function saveTestLaboAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "productionSuiviProductionTestLabo"))) {
    throw new Error("Cet utilisateur ne peut pas enregistrer de test labo.");
  }

  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const code = String(formData.get("code") || "").trim();

  if (!ligneId) {
    throw new Error("Ligne invalide.");
  }

  const ph = parseOptionalNumber(formData, "ph");
  const densite = parseOptionalNumber(formData, "densite");
  const viscosite = parseOptionalNumber(formData, "viscosite");
  const degreAlcool = parseOptionalNumber(formData, "degre_alcool");
  const stabilite = parseOptionalText(formData, "stabilite");
  const couleur = parseOptionalText(formData, "couleur");
  const odeur = parseOptionalText(formData, "odeur");
  const tauxHumidite = parseOptionalNumber(formData, "taux_humidite");
  const pressionAtmospherique = parseOptionalNumber(formData, "pression_atmospherique");
  const texture = parseOptionalText(formData, "texture");
  const temperatureTest = parseOptionalNumber(formData, "temperature_test");
  const sousDerogation = formData.get("sous_derogation") === "on";
  const motifDerogation = parseOptionalText(formData, "motif_derogation");

  // Recalcule le hors-spec cote serveur (meme logique que le formulaire) -
  // jamais confiance au seul calcul client pour bloquer l'enregistrement.
  // Odeur "Non OK" compte aussi comme hors-spec meme si elle n'a pas de
  // borne min/max dans articles_specs_qualite.
  const erreurHorsSpec = await messageSiHorsSpecSansDerogation(ligneId, {
    ph,
    densite,
    viscosite,
    degreAlcool,
    stabilite,
    couleur,
    odeur,
    tauxHumidite,
    pressionAtmospherique,
    texture,
    temperatureTest,
    sousDerogation,
  });
  if (erreurHorsSpec) {
    redirect(
      `/production/suivi-production/fabrication/${ligneId}/test-labo?code=${encodeURIComponent(code)}&erreur=${encodeURIComponent(erreurHorsSpec)}`
    );
  }

  // "Valide par" : liste fermee VALIDEURS_TEST_LABO (vide = personne). Champ absent du formulaire = valeur actuelle conservee.
  const valideParChoisi = String(formData.get("valide_par_test_labo") ?? "").trim();
  if (valideParChoisi !== "" && !estValideurTestLabo(valideParChoisi)) {
    redirect(
      `/production/suivi-production/fabrication/${ligneId}/test-labo?code=${encodeURIComponent(code)}&erreur=${encodeURIComponent("Valide par : choisis un nom de la liste.")}`
    );
  }

  const testLaboFields = {
    ...(formData.has("valide_par_test_labo") ? { valide_par_test_labo: valideParChoisi || null } : {}),
    ph,
    densite,
    viscosite,
    degre_alcool: degreAlcool,
    stabilite,
    couleur,
    temperature_test: temperatureTest,
    odeur,
    taux_humidite: tauxHumidite,
    pression_atmospherique: pressionAtmospherique,
    texture,
    remarque: parseOptionalText(formData, "remarque"),
    disposition_qualite: parseOptionalText(formData, "disposition_qualite"),
    sous_derogation: sousDerogation,
    motif_derogation: motifDerogation,
    date_prise_echantillon: parseOptionalText(formData, "date_prise_echantillon"),
    heure_prise_echantillon: parseOptionalText(formData, "heure_prise_echantillon"),
    heure_debut_analyse: parseOptionalText(formData, "heure_debut_analyse"),
    heure_fin_analyse: parseOptionalText(formData, "heure_fin_analyse"),
    // Jamais tape a la main, meme principe que utilisateur_test_labo -
    // constant tant qu'il n'existe qu'un seul labo.
    nom_labo: "Laboratoire Rodis",
    utilisateur_test_labo: currentUser,
    date_saisie_test_labo: new Date().toISOString(),
  };

  await upsertRapport(ligneId, code, testLaboFields);

  // Un meme numero de lot (code) peut se retrouver sur PLUSIEURS machines/
  // chaines (donc plusieurs programme_ligne_id), typiquement apres un
  // redispatch - demande explicite : "si sa trouve sur des autre machine il
  // faut que sa prend automatique le meme que sa que je deja remplire". Un
  // meme lot physique n'a jamais subi qu'un seul vrai test labo, donc les
  // memes valeurs s'appliquent partout ou ce code apparait. UPDATE (jamais
  // upsert) : ne touche que des lignes production_rapports DEJA existantes
  // pour ce code sur une autre ligne - ne cree jamais de ligne fantome sans
  // fabrication reelle derriere.
  if (code) {
    const { error: propagationError } = await supabaseServer
      .from("production_rapports")
      .update(testLaboFields)
      .eq("code", code)
      .neq("programme_ligne_id", ligneId);

    if (propagationError) {
      throw new Error(propagationError.message);
    }
  }

  revalidateRapportPages();
  revalidatePath(`/production/suivi-production/fabrication/${ligneId}/test-labo`);
  redirect("/production/suivi/dashboard");
}

// Ajout ponctuel de matiere premiere pour corriger un parametre non
// conforme constate au Test labo (ex: ajuster le pH) - action separee du
// Save du test (pas un champ a re-upserter a l'identique a chaque
// correction de couleur/remarque) : chaque clic est une VRAIE sortie de
// stock physique, jamais reversible/idempotente comme le reste du rapport.
export async function ajouterAjustementMpTestLaboAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "productionSuiviProductionTestLabo"))) {
    throw new Error("Cet utilisateur ne peut pas enregistrer d'ajustement.");
  }

  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const code = String(formData.get("code") || "").trim();
  const articleId = Number(String(formData.get("article_id") || "0"));
  const numeroLot = parseOptionalText(formData, "numero_lot");
  const quantite = parseOptionalNumber(formData, "quantite");
  const note = parseOptionalText(formData, "note");

  if (!ligneId || !articleId || !numeroLot || !quantite || quantite <= 0) {
    throw new Error("Ajustement matiere premiere invalide.");
  }

  const depotId = await fetchDepotBId();

  // Vraie sortie de stock du Depot B : refusee si le lot y deviendrait
  // negatif (la matiere doit d'abord etre en stock). Redirige avec le
  // message (un throw serait efface en production), avant toute ecriture.
  const messageStockNegatif = await trouverMessageStockNegatif([
    { articleType: "MP", articleId, numeroLot, quantite, depotId },
  ]);
  const urlTestLabo = `/production/suivi-production/fabrication/${ligneId}/test-labo?code=${encodeURIComponent(code)}`;
  const controle = controleSaisie(
    {
      utilisateur: currentUser,
      etape: "ajustement_mp",
      code,
      ligneId,
      precision: `${articleId}|${numeroLot.toUpperCase()}`,
      titre: `Ajustement matiere premiere (Test labo, lot ${numeroLot})`,
      url: urlTestLabo,
    },
    (message) => redirect(`${urlTestLabo}&erreur=${encodeURIComponent(message)}`)
  );
  if (messageStockNegatif) controle.bloquer("stock_mp", messageStockNegatif);
  await controle.verifier(quantite);

  const { error } = await supabaseServer.from("lots_stock_matiere_premiere").insert({
    article_id: articleId,
    numero_lot: numeroLot,
    code_normalise: numeroLot.toUpperCase(),
    qte_entree: 0,
    qte_sortie: quantite,
    depot_id: depotId,
    date_jour: new Date().toISOString().slice(0, 10),
    utilisateur: currentUser,
    note: note ? `Ajustement qualite fabrication - ${note}` : "Ajustement qualite fabrication",
  });

  if (error) {
    throw new Error(error.message);
  }

  await controle.consommer();
  revalidatePath(`/production/suivi-production/fabrication/${ligneId}/test-labo`);
  revalidatePath("/stock/matiere-premiere/stock-actuel");
  revalidatePath("/produit");
  redirect(`/production/suivi-production/fabrication/${ligneId}/test-labo?code=${encodeURIComponent(code)}&ajuste=1`);
}

// Meme correctif que saveConditionnementRapportAction juste au-dessus (voir
// son commentaire) : plus de throw non-protege, une vraie erreur redirige
// desormais vers la page Emballage avec &erreur= (nouveau parametre - voir
// emballage/[ligneId]/page.tsx, meme mecanisme d'affichage que Conditionnement).
export async function saveEmballageRapportAction(formData: FormData) {
  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const code = String(formData.get("code") || "").trim();

  try {
    const currentUser = await getCurrentStockUser();

    if (!(await canWritePageUser(currentUser, "productionSuiviProductionEmballage"))) {
      throw new Error("Cet utilisateur ne peut pas enregistrer de rapport production.");
    }

    if (!ligneId) {
      throw new Error("Ligne invalide.");
    }

    // Present seulement quand le formulaire a ete pre-rempli depuis une
    // fournee existante (voir la page) - meme convention que Conditionnement.
    // Vide sur "Nouvelle fournee" (lien explicite, formulaire remis a zero).
    const fourneeId = Number(String(formData.get("fournee_id") || "0")) || null;
    const quantite = parseOptionalNumber(formData, "quantite");
    const dateEmballage = parseOptionalText(formData, "date_emballage");

    // Correction d'une fournee DEJA saisie (meme regle que Conditionnement,
    // voir plus haut) : seulement si la quantite n'a pas change - une
    // quantite differente reste un vrai 2e lot (voir le commentaire plus bas
    // sur le cas reel KI0298), jamais fondue dans la ligne existante.
    const fourneeExistante = fourneeId
      ? (
          await supabaseServer
            .from("production_emballage_entries")
            .select("quantite")
            .eq("id", fourneeId)
            .maybeSingle()
        ).data as { quantite: number | null } | null
      : null;
    const modeCorrection =
      fourneeId !== null && fourneeExistante !== null && Number(fourneeExistante.quantite ?? 0) === Number(quantite ?? 0);

    // On n'emballe pas plus de cartons que le Conditionnement (le tirage) n'en a fabriques, a 5 cartons pres (lib/emballage-vs-conditionnement.ts) :
    // refus AVANT d'ecrire quoi que ce soit. Une simple correction (meme nombre de cartons) n'ajoute rien, donc pas de controle.
    const controle = controleSaisie(
      {
        utilisateur: currentUser,
        etape: "emballage",
        code,
        ligneId,
        titre: "Emballage",
        unite: "cartons",
        url: `/production/suivi-production/emballage/${ligneId}?code=${encodeURIComponent(code)}`,
      },
      (message) => {
        throw new Error(message);
      }
    );
    if (!modeCorrection && quantite && quantite > 0) {
      const refusEmballage = await messageSiEmballageDepasseConditionnement({ ligneId, code, articleId: null, cartonsAjoutes: quantite });
      if (refusEmballage) controle.bloquer("emballage", refusEmballage);
    }
    await controle.verifier(quantite);

    // date_emballage/date_peremption restent sur production_rapports
    // (proprietes du lot/code) - tout le reste (chef/machine/operateur/
    // scotcheuse/arrets/temps...) va desormais directement sur la ligne
    // production_emballage_entries de CETTE fournee (meme correctif que
    // Conditionnement juste au-dessus - bug reel d'ecrasement entre plusieurs
    // fournees du meme code).
    //
    // En mode correction, ne JAMAIS ecraser date_emballage - demande
    // explicite : corriger un champ (chef de zone, machine...) sur une
    // fournee deja saisie ne doit jamais faire bouger sa date, meme si le
    // champ Date du formulaire affichait autre chose que la valeur d'origine
    // de CETTE fournee (le champ Date est partage par tout le CODE sur
    // production_rapports, pas par fournee individuelle - un code avec
    // plusieurs fournees sur des jours differents pouvait donc voir la date
    // d'une fournee ecraser celle d'une autre au moindre "Corriger").
    const fields: Record<string, unknown> = {};
    if (!modeCorrection) {
      fields.date_emballage = dateEmballage;
    }

    // date_peremption vient normalement du rapport Conditionnement DEJA saisi
    // pour ce meme (ligne, code) - meme ligne de production_rapports, colonne
    // partagee entre les etapes (voir upsertRapport). Le formulaire "Entrer"
    // normal ne renvoie donc jamais ce champ (affiche en lecture seule) : ne
    // l'ecrase que si la page l'a explicitement envoye (le cas de la fiche
    // "nouveau", ou aucun Conditionnement n'existe pour fournir la date).
    if (formData.get("date_peremption") !== null) {
      fields.date_peremption = parseOptionalText(formData, "date_peremption");
    }

    await upsertRapport(ligneId, code, fields);

    // Alimente le journal emballage (meme principe que carton/vrac) pour que
    // le "reste" par rapport a ce qui a deja ete conditionne se recalcule
    // tout seul. date_jour vient de la date saisie sur le rapport (Date
    // emballage) au lieu de la date automatique (aujourd'hui, valeur par
    // defaut) - c'est ce qui alimente la colonne "Date emballage" de Suivi
    // Production. Toutes les infos de CETTE fournee sont portees directement
    // par cette ligne, plus jamais partagees avec les autres fournees du
    // meme code.
    //
    // modeCorrection (voir plus haut, meme regle que Conditionnement) :
    // "quantite" est desormais pre-remplie avec celle de la derniere fournee
    // (voir la page) au lieu d'un "0" fixe - laisser cette valeur telle
    // quelle et changer juste un autre champ (chef de zone, machine...) met
    // a jour CETTE ligne au lieu d'en creer une en double (bug reel corrige :
    // Save creait toujours une nouvelle ligne, meme pour une simple
    // correction, laissant l'ancienne intacte a cote). Une quantite
    // DIFFERENTE reste un vrai 2e lot, jamais fondue dans la ligne existante
    // (cas reel KI0298 : 2 fournees de 39 cartons chacune, la 2e ne doit
    // jamais etre silencieusement ignoree/ecrasee - c'est pour ca que
    // modeCorrection exige la MEME quantite, jamais juste "un fournee_id
    // present").
    if (modeCorrection && fourneeId) {
      // date_jour/utilisateur_emballage/date_saisie_emballage volontairement
      // ABSENTS ici (contrairement a la branche insert plus bas) - demande
      // explicite : une correction (chef de zone, machine...) ne doit jamais
      // faire bouger ni la date, ni "derniere saisie par/le" de la fournee
      // d'origine.
      const { error: emballageError } = await supabaseServer
        .from("production_emballage_entries")
        .update({
          quantite,
          emballage_chef_zone: parseOptionalText(formData, "emballage_chef_zone"),
          emballage_machine: parseOptionalText(formData, "emballage_machine"),
          emballage_operateur: parseOptionalText(formData, "emballage_operateur"),
          emballage_scotcheuse: parseOptionalText(formData, "emballage_scotcheuse"),
          nb_journaliers_emballage: parseOptionalNumber(formData, "nb_journaliers_emballage"),
          emballage_temps_demarrer: parseOptionalText(formData, "emballage_temps_demarrer"),
          emballage_temps_arret: parseOptionalText(formData, "emballage_temps_arret"),
          emballage_arret_changement_bobine: parseOptionalNumber(formData, "emballage_arret_changement_bobine"),
          emballage_arret_technique: parseOptionalNumber(formData, "emballage_arret_technique"),
          emballage_arret_reglage: parseOptionalNumber(formData, "emballage_arret_reglage"),
          emballage_arret_coupure: parseOptionalNumber(formData, "emballage_arret_coupure"),
          emballage_arret_autre: parseOptionalNumber(formData, "emballage_arret_autre"),
        })
        .eq("id", fourneeId);

      if (emballageError) {
        throw new Error(emballageError.message);
      }
    } else if (quantite && quantite > 0) {
      const { error: emballageError } = await supabaseServer.from("production_emballage_entries").insert([
        {
          programme_ligne_id: ligneId,
          code,
          quantite,
          ...(dateEmballage ? { date_jour: dateEmballage } : {}),
          emballage_chef_zone: parseOptionalText(formData, "emballage_chef_zone"),
          emballage_machine: parseOptionalText(formData, "emballage_machine"),
          emballage_operateur: parseOptionalText(formData, "emballage_operateur"),
          emballage_scotcheuse: parseOptionalText(formData, "emballage_scotcheuse"),
          nb_journaliers_emballage: parseOptionalNumber(formData, "nb_journaliers_emballage"),
          emballage_temps_demarrer: parseOptionalText(formData, "emballage_temps_demarrer"),
          emballage_temps_arret: parseOptionalText(formData, "emballage_temps_arret"),
          emballage_arret_changement_bobine: parseOptionalNumber(formData, "emballage_arret_changement_bobine"),
          emballage_arret_technique: parseOptionalNumber(formData, "emballage_arret_technique"),
          emballage_arret_reglage: parseOptionalNumber(formData, "emballage_arret_reglage"),
          emballage_arret_coupure: parseOptionalNumber(formData, "emballage_arret_coupure"),
          emballage_arret_autre: parseOptionalNumber(formData, "emballage_arret_autre"),
          utilisateur_emballage: currentUser,
          date_saisie_emballage: new Date().toISOString(),
        },
      ]);

      if (emballageError) {
        throw new Error(emballageError.message);
      }
    }

    await controle.consommer();
    revalidateRapportPages();
    redirect("/production/suivi/dashboard");
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error && String(error.digest).startsWith("NEXT_REDIRECT")) {
      throw error;
    }
    const message = error instanceof Error ? error.message : "Erreur inconnue pendant l'enregistrement.";
    redirect(
      `/production/suivi-production/emballage/${ligneId}?code=${encodeURIComponent(code)}&erreur=${encodeURIComponent(message)}`
    );
  }
}

// Bouton "Supprimer" sur la colonne Emballage du Dashboard : efface SEULEMENT les quantites saisies pour CE code precis (cartons
// produits en Conditionnement ET quantites emballees), pour qu'il revienne dans la colonne Conditionnement au lieu de rester bloque cote
// Emballage. La fiche du code (production_rapports : Test labo, detail de la Fabrication, dates) n'est JAMAIS touchee : avant, elle etait
// supprimee avec le reste, ce qui effacait le Test labo et la Fabrication (cas reel AA9705 : le vrac restait mais sans Test labo, donc
// impossible a choisir comme code vrac). Un code n'a que ce qu'il a lui meme reellement produit (journal carton/emballage scope par
// code) - supprimer un code n'affecte jamais les 2 autres. La suppression est ecrite dans le journal (qui, quand, quelles quantites) ;
// les cartons se restaurent depuis Admin > Historique (meme module que la suppression d'une entree carton).
// Poubelle d'un code dans la colonne Emballage du Dashboard (la seule de cette colonne) : le code revient au Conditionnement. Seuls les cartons
// PAS ENCORE emballes sont retires de leur saisie de Conditionnement ; les cartons deja emballes (peut-etre deja entres en stock produit fini),
// la Fabrication et le Test labo ne sont jamais touches. La Fin programme du Conditionnement (et de l'Emballage) du code est annulee, sinon il
// resterait cache. Tout ce qui est efface ou modifie est garde dans le journal.
export async function deleteCodeProgressAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  // Reserve aux comptes admin (ayoub, mayoub) : effacer les quantites d'un code a fait perdre du travail par erreur (cas AA9705).
  if (!isAdminUser(currentUser) || !(await canWritePageUser(currentUser, "productionSuiviProductionEmballage"))) {
    throw new Error("Seuls les comptes admin (ayoub, mayoub) peuvent effacer les quantites d'un code.");
  }

  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const code = String(formData.get("code") || "").trim();

  if (!ligneId || !code) {
    throw new Error("Ligne ou code invalide.");
  }

  // Tout est lu AVANT de toucher a quoi que ce soit.
  const [ligneResult, cartonsResult, emballagesResult, finsResult] = await Promise.all([
    supabaseServer.from("programme_lignes").select("id, numero_lot, qt_carton, vrac_a_fabriquer, carton_termine, emballage_termine").eq("id", ligneId).maybeSingle(),
    supabaseServer.from("production_carton_entries").select("*").eq("programme_ligne_id", ligneId),
    supabaseServer.from("production_emballage_entries").select("*").eq("programme_ligne_id", ligneId),
    supabaseServer.from("production_code_termine").select("*").eq("programme_ligne_id", ligneId).eq("code", code).in("stage", ["carton", "emballage"]),
  ]);
  const lectureEchouee = [ligneResult, cartonsResult, emballagesResult, finsResult].find((result) => result.error);
  if (lectureEchouee?.error) {
    throw new Error(lectureEchouee.error.message);
  }
  const ligne = ligneResult.data as {
    numero_lot: string | null;
    qt_carton: number | null;
    vrac_a_fabriquer: number | null;
    carton_termine: boolean | null;
    emballage_termine: boolean | null;
  } | null;
  if (!ligne) {
    redirect(`/production/suivi/dashboard?avertissement=${encodeURIComponent("Cette ligne n'existe plus : recharge la page.")}`);
  }
  const codesLigne = String(ligne.numero_lot || "").split(",").map((c) => c.trim()).filter(Boolean);

  // Les saisies de CE code, comptees comme le Dashboard : une vieille ligne dont aucune saisie ne porte de code n'a qu'un code possible
  type Saisie = Record<string, unknown> & { id: number; code: string | null; quantite: number | string | null };
  const duCode = (saisies: Saisie[]) =>
    codesLigne.length <= 1 && !saisies.some((s) => s.code) ? saisies : saisies.filter((s) => s.code === code);
  const cartons = duCode((cartonsResult.data ?? []) as Saisie[]);
  const emballe = duCode((emballagesResult.data ?? []) as Saisie[]).reduce((total, s) => total + Number(s.quantite ?? 0), 0);

  const plan = planifierRetourConditionnement(cartons, emballe);
  if (plan.retournes <= 0) {
    redirect(`/production/suivi/dashboard?avertissement=${encodeURIComponent(`Rien a renvoyer au Conditionnement pour ${code} : recharge la page.`)}`);
  }

  if (plan.aSupprimer.length > 0) {
    const { error } = await supabaseServer.from("production_carton_entries").delete().in("id", plan.aSupprimer).eq("programme_ligne_id", ligneId);
    if (error) throw new Error(error.message);
  }
  if (plan.aReduire) {
    const { error } = await supabaseServer
      .from("production_carton_entries")
      .update({ quantite: plan.aReduire.quantite, qt_fabriquer: plan.aReduire.quantite })
      .eq("id", plan.aReduire.id)
      .eq("programme_ligne_id", ligneId);
    if (error) throw new Error(error.message);
  }

  // Fiche creee avec "+" (aucune quantite prevue, aucune Fabrication) : le Dashboard ne la montre qu'en Emballage. Pour qu'elle revienne au
  // Conditionnement, ses cartons conditionnes deviennent sa quantite prevue (vrac prevu a 0 : elle ne va pas en Fabrication).
  let ficheAvant: { qt_carton: number | null; vrac_a_fabriquer: number | null } | null = null;
  if (codesLigne.length <= 1 && ligne.qt_carton === null && ligne.vrac_a_fabriquer === null) {
    const { data: vracs, error: erreurVrac } = await supabaseServer.from("production_vrac_entries").select("code").eq("programme_ligne_id", ligneId);
    if (erreurVrac) throw new Error(erreurVrac.message);
    if (!(vracs ?? []).some((v) => (v as { code: string | null }).code === code)) {
      const prevu = Math.round(cartons.reduce((total, s) => total + Number(s.quantite ?? 0), 0));
      const { error } = await supabaseServer.from("programme_lignes").update({ qt_carton: prevu, vrac_a_fabriquer: 0 }).eq("id", ligneId);
      if (error) throw new Error(error.message);
      ficheAvant = { qt_carton: ligne.qt_carton, vrac_a_fabriquer: ligne.vrac_a_fabriquer };
    }
  }

  const fins = (finsResult.data ?? []) as Record<string, unknown>[];
  if (fins.length > 0) {
    const { error } = await supabaseServer
      .from("production_code_termine")
      .delete()
      .eq("programme_ligne_id", ligneId)
      .eq("code", code)
      .in("stage", ["carton", "emballage"]);
    if (error) throw new Error(error.message);
  }
  // Ancien marquage "termine" porte par la ligne entiere (lignes a un seul code)
  if (codesLigne.length <= 1 && (ligne.carton_termine || ligne.emballage_termine)) {
    const { error } = await supabaseServer.from("programme_lignes").update({ carton_termine: false, emballage_termine: false }).eq("id", ligneId);
    if (error) throw new Error(error.message);
  }

  const touchees = cartons.filter((s) => plan.aSupprimer.includes(s.id) || plan.aReduire?.id === s.id);
  const arrondi = (valeur: number) => Math.round(valeur * 100) / 100;
  const effaceEnEntier = !plan.aReduire && emballe <= 0;
  await logAudit({
    utilisateur: currentUser,
    // Saisies effacees en entier (rien d'emballe) : "suppression", le bouton Restaurer de Admin > Historique remet les cartons. Retour partiel :
    // "modification" (restaurer ajouterait les cartons une 2e fois a cote de la saisie reduite).
    module: "ProductionCartonEntries",
    action: effaceEnEntier ? "suppression" : "modification",
    cible: code,
    resume:
      `Dashboard, colonne Emballage : ${code} (ligne ${ligneId}) revient au Conditionnement - ${arrondi(plan.retournes)} cartons pas encore emballes retires ` +
      `(${plan.aSupprimer.length} saisie(s) effacee(s)${plan.aReduire ? `, 1 saisie ramenee a ${plan.aReduire.quantite}` : ""}) ; ` +
      `${arrondi(emballe)} cartons deja emballes gardes${fins.length > 0 ? " ; Fin programme annulee" : ""} ; Test labo et Fabrication non touches`,
    avant: { entries: touchees, finProgramme: fins, ...(ficheAvant ? { ligne: ficheAvant } : {}) },
    apres: plan.aReduire ? { saisieReduite: plan.aReduire } : undefined,
  });

  revalidateRapportPages();
}


// Fiche Conditionnement/Emballage "nouveau" (bouton "+" sur le Dashboard) :
// cree une ligne minimale (pas de quantite prevue, cette fiche n'est pas
// suivie en "reste a faire" - une fois saisie elle disparait simplement,
// comme deja terminee) pour un lot qui ne vient pas d'un programme deja
// dispatche, avec Zone/Chaine/Produit/N de lot choisis a la main, puis
// delegue TOUT le reste (arrets, dechets, dates, quantite...) au meme
// traitement que le Save normal de "Entrer", pour ne jamais dupliquer cette
// logique.
async function createManualEntryLigne(
  formData: FormData,
  permissionKey:
    | "productionSuiviProductionConditionnement"
    | "productionSuiviProductionEmballage"
    | "productionSuiviProductionFabrication",
  dateFieldName: string
): Promise<{ id: number; numeroLot: string }> {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, permissionKey))) {
    throw new Error("Cet utilisateur ne peut pas creer de fiche.");
  }

  const zoneChaine = String(formData.get("zone_chaine") || "").trim();
  const [zone, chaine] = zoneChaine.split("::");
  const articleId = Number(formData.get("article_id") || "0") || null;
  const produit = parseOptionalText(formData, "produit");
  const numeroLot = String(formData.get("numero_lot") || "").trim();
  const dateJour = String(formData.get(dateFieldName) || "").trim();

  if (!zone || !chaine || !numeroLot || !dateJour) {
    throw new Error("Zone, chaine, N de lot et date sont obligatoires.");
  }

  // Si ce code existe DEJA quelque part dans le suivi (une autre fiche "+"
  // deja saisie pour ce meme code, ou un programme dispatche), reutilise
  // CETTE ligne au lieu d'en creer une nouvelle - demande explicite : "si le
  // code se trouve deja dans le suivi il faut ajouter sur le meme code qui
  // existe, pas creer une nouvelle ligne separee". Un code qui se
  // retrouverait sur 2 programme_lignes differentes casse les rapports qui
  // comptent "par code" (meme probleme deja rencontre sur Test Labo/PD27
  // cette session) - jamais souhaitable, y compris pour une fiche manuelle.
  // Prend la plus recente si plusieurs existent deja (rare, redispatch).
  const { data: existingLigneRaw } = await supabaseServer
    .from("programme_lignes")
    .select("id, article_id, produit")
    .eq("numero_lot", numeroLot)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const existingLigne = existingLigneRaw as { id: number; article_id: number | null; produit: string | null } | null;

  if (existingLigne) {
    // La ligne existante appartient a un AUTRE article que celui choisi ici
    // (bug reel signale : saisie "Gel Douche LUXURY COCOA", le suivi
    // affichait "Gel Douche LUXURY AVOCADO" - le code tape correspondait en
    // realite deja a une ligne AVOCADO, et l'ancienne version reutilisait
    // cette ligne en silence sans jamais le signaler, gardant l'ancien
    // produit affiche malgre la nouvelle saisie). Un premier correctif
    // bloquait ce cas - demande explicite ensuite : ne plus bloquer, mais
    // creer une ligne SEPAREE pour ce nouvel article plutot que d'ecraser en
    // silence celle qui existe deja (les 2 produits gardent chacun leur
    // propre ligne, meme code). Meme article -> reutilise normalement.
    const articleMismatch =
      (articleId !== null && existingLigne.article_id !== null && articleId !== existingLigne.article_id) ||
      (articleId === null &&
        existingLigne.article_id === null &&
        produit &&
        existingLigne.produit &&
        produit.trim().toLowerCase() !== existingLigne.produit.trim().toLowerCase());

    if (!articleMismatch) {
      return { id: existingLigne.id, numeroLot };
    }
  }

  const { data, error } = await supabaseServer
    .from("programme_lignes")
    .insert([
      {
        zone,
        chaine,
        article_id: articleId,
        produit,
        numero_lot: numeroLot,
        date_jour: dateJour,
        confirme_production: true,
        cree_par: currentUser,
      },
    ])
    .select("id")
    .single();

  if (error || !data) {
    throw new Error(error?.message || "Erreur pendant la creation de la ligne.");
  }

  return { id: data.id, numeroLot };
}

// Meme regle que partout ailleurs dans ce fichier : <form action={...}>
// natif, jamais de catch cote client possible - un throw non protege ici
// (ex: code deja utilise pour un autre article, voir createManualEntryLigne)
// plantait sur la page d'erreur generique de Next.js au lieu du message
// clair ecrit pour l'utilisateur (bug reel confirme : "Nouvelle fiche
// Emballage/Conditionnement" n'avait jamais ce filet contrairement au Save
// normal de "Entrer"). Redirige vers la MEME page "nouveau" avec &erreur=,
// lue et affichee par cette page.
export async function createManualConditionnementEntryAction(formData: FormData) {
  let controle: ControleSaisie | null = null;
  try {
    // Controles AVANT la creation de la ligne (sinon une ligne vide resterait apres le refus).
    // Le N de lot doit etre un lot qui a du stock de vrac au Depot B pour ce produit (pour tout le monde, admins compris).
    const articleId = Number(formData.get("article_id") || "0") || null;
    const lot = String(formData.get("numero_lot") || "").trim();
    controle = await controleFichePlus("Conditionnement", lot);
    const refusLot = await messageSiLotPasAuDepotB(articleId, lot);
    if (refusLot) {
      // Produit ou lot pas rempli : c'est un oubli, pas un blocage a autoriser
      if (!articleId || !lot) throw new Error(refusLot);
      controle.bloquer("lot_depot_b", refusLot);
    }
    const refusLimite = await messageLimiteFichePlus(formData, "Conditionnement", "qt_fabriquer");
    if (refusLimite) controle.bloquer("vrac", refusLimite);
    await controle.verifier(nombreSaisi(formData, "qt_fabriquer"));
    await verifierNomsConditionnement(formData);
    const { id, numeroLot } = await createManualEntryLigne(
      formData,
      "productionSuiviProductionConditionnement",
      "date_fabrication_conditionnement"
    );
    formData.set("ligne_id", String(id));
    formData.set("code", numeroLot);
    return await saveConditionnementRapportAction(formData);
  } catch (error) {
    if (estRedirectionNext(error)) {
      if (!error.digest.includes("erreur=")) await controle?.consommer();
      await noterFichePlus(formData, "Conditionnement", "qt_fabriquer", error);
      throw error;
    }
    const message = error instanceof Error ? error.message : "Erreur inconnue pendant la creation.";
    redirect(`/production/suivi-production/conditionnement/nouveau?erreur=${encodeURIComponent(message)}`);
  }
}

export async function createManualEmballageEntryAction(formData: FormData) {
  let controle: ControleSaisie | null = null;
  try {
    // Controle AVANT la creation de la ligne (sinon une ligne vide resterait apres le refus).
    controle = await controleFichePlus("Emballage", String(formData.get("numero_lot") || "").trim());
    const refusLimite = await messageLimiteFichePlus(formData, "Emballage", "quantite");
    if (refusLimite) controle.bloquer("limite_fiche", refusLimite);
    // Emballage <= Conditionnement + 5 cartons : controle ici aussi, AVANT la creation de la ligne (sinon une ligne vide resterait apres le refus)
    const refusEmballage = await messageSiEmballageDepasseConditionnement({
      ligneId: null,
      code: String(formData.get("numero_lot") || "").trim(),
      articleId: Number(formData.get("article_id") || "0") || null,
      cartonsAjoutes: nombreSaisi(formData, "quantite"),
    });
    if (refusEmballage) controle.bloquer("emballage", refusEmballage);
    await controle.verifier(nombreSaisi(formData, "quantite"));
    const { id, numeroLot } = await createManualEntryLigne(
      formData,
      "productionSuiviProductionEmballage",
      "date_emballage"
    );
    formData.set("ligne_id", String(id));
    formData.set("code", numeroLot);
    return await saveEmballageRapportAction(formData);
  } catch (error) {
    if (estRedirectionNext(error)) {
      if (!error.digest.includes("erreur=")) await controle?.consommer();
      await noterFichePlus(formData, "Emballage", "quantite", error);
      throw error;
    }
    const message = error instanceof Error ? error.message : "Erreur inconnue pendant la creation.";
    redirect(`/production/suivi-production/emballage/nouveau?erreur=${encodeURIComponent(message)}`);
  }
}

type EtapeFichePlus = "Emballage" | "Conditionnement";

function estRedirectionNext(error: unknown): error is { digest: string } {
  return (
    !!error &&
    typeof error === "object" &&
    "digest" in error &&
    String((error as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")
  );
}

function nombreSaisi(formData: FormData, champ: string) {
  return Number(String(formData.get(champ) || "0").replace(",", "."));
}

async function controleFichePlus(etape: EtapeFichePlus, code: string) {
  return controleSaisie(
    {
      utilisateur: await getCurrentStockUser(),
      etape: etape.toLowerCase(),
      code,
      titre: `${etape} (fiche +)`,
      unite: "cartons",
      url: `/production/suivi-production/${etape.toLowerCase()}/nouveau`,
    },
    (message) => {
      throw new Error(message);
    }
  );
}

// "+" Conditionnement / Emballage : au plus MAX_CARTONS_FICHE_PLUS cartons par fiche et MAX_FICHES_PLUS_PAR_CODE fiches "+" pour un
// meme code (comptees dans le journal d'audit, module "Fiche + <etape>" - voir noterFichePlus). Seul un admin peut depasser.
async function messageLimiteFichePlus(formData: FormData, etape: EtapeFichePlus, champCartons: string): Promise<string | null> {
  const utilisateur = await getCurrentStockUser();
  if (isAdminUser(utilisateur)) return null;

  const cartons = nombreSaisi(formData, champCartons);

  // Utilisateur sans maximum (lib/limites-saisie-production.ts) : ni limite de cartons ni limite de fiches, mais au Conditionnement le vrac du
  // code doit pouvoir faire les cartons saisis, sinon la saisie est refusee.
  if (sansLimiteFichePlus(utilisateur)) {
    if (etape !== "Conditionnement") return null;
    return messageSiVracInsuffisantFichePlus(
      Number(formData.get("article_id") || "0") || null,
      String(formData.get("numero_lot") || "").trim(),
      cartons
    );
  }

  if (cartons > MAX_CARTONS_FICHE_PLUS) {
    return `Maximum ${MAX_CARTONS_FICHE_PLUS} cartons par fiche ${etape} avec le bouton + (tu as saisi ${cartons}). Au-dela, seul Mayoub peut enregistrer.`;
  }

  const code = String(formData.get("numero_lot") || "").trim();
  if (!code) return null;
  const { count } = await supabaseServer
    .from("audit_log")
    .select("id", { count: "exact", head: true })
    .eq("module", `Fiche + ${etape}`)
    .eq("action", "creation")
    .eq("cible", code);
  if ((count ?? 0) >= MAX_FICHES_PLUS_PAR_CODE) {
    return (
      `Le code ${code} a deja ${count} fiches ${etape} faites avec le bouton + : maximum ${MAX_FICHES_PLUS_PAR_CODE} fois pour un meme code. ` +
      "Au-dela, seul Mayoub peut en ajouter."
    );
  }
  return null;
}

// Enregistre l'usage du "+" (pour le comptage par code) une fois la fiche reellement enregistree : la Server Action se termine
// par une redirection - vers le dashboard si tout s'est bien passe, vers la page avec "erreur=" sinon (rien n'est alors enregistre).
async function noterFichePlus(formData: FormData, etape: EtapeFichePlus, champCartons: string, redirection: { digest: string }) {
  if (redirection.digest.includes("erreur=")) return;
  const cartons = nombreSaisi(formData, champCartons);
  const code = String(formData.get("code") || formData.get("numero_lot") || "").trim();
  if (!code || !(cartons > 0)) return;
  await logAudit({
    utilisateur: await getCurrentStockUser(),
    module: `Fiche + ${etape}`,
    action: "creation",
    cible: code,
    resume: `Nouvelle fiche + ${etape} - code ${code} - ${cartons} cartons`,
    apres: { code, cartons, ligne_id: formData.get("ligne_id") },
  });
}

export async function createManualFabricationEntryAction(formData: FormData) {
  try {
    const { id, numeroLot } = await createManualEntryLigne(
      formData,
      "productionSuiviProductionFabrication",
      "date_fabrication_conditionnement"
    );
    formData.set("ligne_id", String(id));
    formData.set("code", numeroLot);
    return await saveFabricationRapportAction(formData);
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error && String(error.digest).startsWith("NEXT_REDIRECT")) {
      throw error;
    }
    const message = error instanceof Error ? error.message : "Erreur inconnue pendant la creation.";
    redirect(`/production/suivi-production/fabrication/nouveau?erreur=${encodeURIComponent(message)}`);
  }
}
