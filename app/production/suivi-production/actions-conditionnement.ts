"use server";

// Conditionnement : enregistrement d'une fournee (simple ou par ligne), zone et chaine.

import { getCurrentStockUser, canWritePageUser, isAdminUser } from "@/lib/stock-auth";
import { supabaseServer } from "@/lib/supabase-server";
import { revalidatePath } from "next/cache";
import { verifierNomsConditionnement } from "@/lib/noms-conditionnement";
import { chercherAutorisation, consommerAutorisations, controleSaisie } from "@/lib/autorisations";
import { redirect } from "next/navigation";
import {
  lireBlocagesConditionnement,
  MESSAGE_DEJA_PAR_LIGNE,
  dernierEntreeQuantiteIdentique,
  MESSAGE_DEJA_SIMPLE,
} from "./controles";
import { AIDE_AUTORISATION, ETAPE_CHANGER_CHAINE, peutDemanderPour, typeBlocageConditionnement } from "@/lib/autorisations-regles";
import { fetchModesSaisieConditionnement, fetchInfosArticleLigne, ligneADesReleves, MODE_PAR_LIGNE } from "@/lib/conditionnement-modes";
import { parseOptionalNumber, parseOptionalText } from "@/lib/lire-formulaire";
import { ajouterAnnees } from "@/lib/date-peremption";
import { zoneChaineDeLaFiche } from "@/lib/zone-chaine-fiche";
import { messageSiVracInsuffisant } from "@/lib/conditionnement-codes-vrac";
import { upsertRapport, revalidateRapportPages } from "./commun";
import { consommerCartonProportionnel, rouvrirEmballageSiTermine } from "./effets-conditionnement";
import { logAudit } from "@/lib/audit-log";
import { lireCasiersCoches, calculerCartonsCasiers, lireReleves, moyenne } from "@/lib/conditionnement-par-ligne";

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

// La zone/chaine appartient a la ligne de programme (programme_lignes), pas
// au rapport (production_rapports) - modification immediate independante du
// Save du rapport, pour corriger une ligne saisie sur la mauvaise chaine.
//
// Entree par ligne : des que des releves sont saisis sur la ligne, seuls les admins changent la chaine. Un chef de ligne (ou Aziz)
// demande l'autorisation d'un admin (panneau des autorisations), puis refait le changement. Renvoie {ok, message} : Next.js efface
// le message d'une Error jetee depuis une Server Action en production.
export async function updateLigneZoneChaineAction(
  ligneId: number,
  zone: string,
  chaine: string
): Promise<{ ok: boolean; message: string }> {
  try {
    const currentUser = await getCurrentStockUser();

    if (!(await canWritePageUser(currentUser, "productionSuiviProductionConditionnement"))) {
      return { ok: false, message: "Cet utilisateur ne peut pas modifier cette ligne." };
    }

    if (!Number.isInteger(ligneId) || ligneId <= 0 || !zone || !chaine) {
      return { ok: false, message: "Zone/chaine invalide." };
    }

    const { data: actuelleData, error: lectureErreur } = await supabaseServer
      .from("programme_lignes")
      .select("zone, chaine, numero_lot")
      .eq("id", ligneId)
      .maybeSingle();
    if (lectureErreur) return { ok: false, message: lectureErreur.message };
    const actuelle = actuelleData as { zone: string; chaine: string; numero_lot: string | null } | null;
    if (!actuelle) return { ok: false, message: "Cette ligne n'existe plus. Recharge la page." };
    if (actuelle.zone === zone && actuelle.chaine === chaine) return { ok: true, message: "Deja sur cette chaine." };

    let autorisationId: number | null = null;
    let autorisePar: string | null = null;
    if (!isAdminUser(currentUser) && (await ligneADesReleves(ligneId))) {
      const message =
        "Des releves sont deja saisis sur cette ligne (Entree par ligne) : la chaine ne peut plus etre changee, sauf par un admin.";
      if (!peutDemanderPour(ETAPE_CHANGER_CHAINE, currentUser)) return { ok: false, message };
      const premierCode = (actuelle.numero_lot || "").split(",")[0]?.trim() ?? "";
      const reponse = await chercherAutorisation(
        {
          utilisateur: currentUser,
          etape: ETAPE_CHANGER_CHAINE,
          code: "",
          ligneId,
          precision: `${zone}/${chaine}`,
          titre: `Changer la chaine de ${actuelle.zone} / ${actuelle.chaine} vers ${zone} / ${chaine} (Entree par ligne)`,
          url: `/production/suivi-production/conditionnement/${ligneId}/par-ligne${premierCode ? `?code=${encodeURIComponent(premierCode)}` : ""}`,
        },
        [{ type: ETAPE_CHANGER_CHAINE, message }],
        null
      );
      if (!reponse.autorise) return { ok: false, message: reponse.enregistre ? `${message}${AIDE_AUTORISATION}` : message };
      autorisationId = reponse.id;
      autorisePar = reponse.decidePar;
    }

    const { error } = await supabaseServer.from("programme_lignes").update({ zone, chaine }).eq("id", ligneId);
    if (error) return { ok: false, message: error.message };
    if (autorisationId) await consommerAutorisations([autorisationId]);

    await logAudit({
      utilisateur: currentUser,
      module: "Conditionnement",
      action: "modification",
      cible: `Ligne ${ligneId}`,
      resume: `Ligne ${ligneId} : chaine changee de ${actuelle.zone} / ${actuelle.chaine} a ${zone} / ${chaine}${autorisePar ? ` (avec l'autorisation de ${autorisePar})` : ""}`,
      avant: { zone: actuelle.zone, chaine: actuelle.chaine },
      apres: { zone, chaine },
    });

    revalidatePath("/production/suivi-production");
    revalidatePath(`/production/suivi-production/conditionnement/${ligneId}`);
    revalidatePath("/production/suivi/dashboard");
    return { ok: true, message: "Modifie." };
  } catch (erreur) {
    return { ok: false, message: erreur instanceof Error ? erreur.message : "Erreur pendant la modification." };
  }
}
