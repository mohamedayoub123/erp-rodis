"use server";

// Fabrication (vrac) : enregistrement du rapport.

import { getCurrentStockUser, canWritePageUser } from "@/lib/stock-auth";
import { controleSaisie } from "@/lib/autorisations";
import { redirect } from "next/navigation";
import { messageSiTestLaboInvalide } from "./controles";
import { parseOptionalNumber, parseOptionalText } from "@/lib/lire-formulaire";
import { supabaseServer } from "@/lib/supabase-server";
import { noteVracEnRecuperationFabrication, SOURCE_VRAC_A_RECUPERER } from "@/lib/vrac-a-recuperer";
import { lireMisesEnRecuperation, quantiteDejaReprise, noteVracMisDeCote, noteVracRecuperation } from "./vrac-recuperation";
import { arrondi3 } from "@/lib/arrondi";
import { formaterQuantite } from "@/lib/formats";
import { fusionnerRecuperations, lireRecuperations, lireRecuperationsFormulaire, encoderRecuperations } from "@/lib/vrac-recuperations";
import { fetchVracDepotBParArticle } from "@/lib/vrac-depot-b";
import { resolveVracArticleIdForLigne } from "@/lib/vrac-article";
import { fetchDepotBId, upsertRapport, revalidateRapportPages } from "./commun";
import { recalculerEcritureFabricationVrac } from "@/lib/ecriture-fabrication-vrac";
import { logAudit } from "@/lib/audit-log";
import { revalidatePath } from "next/cache";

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
        `La quantite mise en recuperation (${formaterQuantite(qtMiseEnRecuperation)} kg) ne peut pas depasser le vrac fabrique (${formaterQuantite(Math.max(0, vracFabrique ?? 0))} kg).`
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
            `Du vrac mis en recuperation par cette fiche a deja ete repris ailleurs (${formaterQuantite(reprise)} kg sur ${formaterQuantite(mise.total)} kg) : tu ne peux pas en mettre moins de ${formaterQuantite(reprise)} kg en recuperation.`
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
        resume: `Fabrication ${code} (ligne ${ligneId}) : vrac mis en recuperation (Depot B) ${formaterQuantite(qtMiseEnRecuperationExistante)} kg -> ${formaterQuantite(qtMiseEnRecuperation)} kg`,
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
