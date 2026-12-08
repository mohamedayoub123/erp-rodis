"use server";

// Test labo : resultat et ajustement en matiere premiere.

import { getCurrentStockUser, canWritePageUser } from "@/lib/stock-auth";
import { parseOptionalNumber, parseOptionalText } from "@/lib/lire-formulaire";
import { messageSiHorsSpecSansDerogation } from "./controles";
import { redirect } from "next/navigation";
import { estValideurTestLabo } from "@/lib/valideurs-test-labo";
import { upsertRapport, revalidateRapportPages, fetchDepotBId } from "./commun";
import { supabaseServer } from "@/lib/supabase-server";
import { revalidatePath } from "next/cache";
import { trouverMessageStockNegatif } from "@/lib/controle-stock-negatif";
import { controleSaisie } from "@/lib/autorisations";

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
