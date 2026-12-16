"use server";

// Emballage : enregistrement d'une fournee.

import { getCurrentStockUser, canWritePageUser } from "@/lib/stock-auth";
import { parseOptionalNumber, parseOptionalText } from "@/lib/lire-formulaire";
import { supabaseServer } from "@/lib/supabase-server";
import { controleSaisie } from "@/lib/autorisations";
import { messageSiEmballageDepasse, messageSiEmballageDepasseConditionnement } from "@/lib/emballage-vs-conditionnement";
import { cleChoix } from "@/lib/conditionnement-codes-vrac";
import { lireRepartitionsEmballage } from "@/lib/emballage-par-code-vrac-lecture";
import { upsertRapport, revalidateRapportPages } from "./commun";
import { redirect } from "next/navigation";

// Meme correctif que saveConditionnementRapportAction juste au-dessus (voir
// son commentaire) : plus de throw non-protege, une vraie erreur redirige
// desormais vers la page Emballage avec &erreur= (nouveau parametre - voir
// emballage/[ligneId]/page.tsx, meme mecanisme d'affichage que Conditionnement).
export async function saveEmballageRapportAction(formData: FormData) {
  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const code = String(formData.get("code") || "").trim();
  // Fiche ouverte depuis la ligne d'UN code vrac (le code programme en a plusieurs) : la saisie garde ce code
  const choixVracId = Number(String(formData.get("choix_vrac_id") || "0")) || null;
  const lienFiche = `/production/suivi-production/emballage/${ligneId}?code=${encodeURIComponent(code)}${choixVracId ? `&choix=${choixVracId}` : ""}`;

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
        url: lienFiche,
      },
      (message) => {
        throw new Error(message);
      }
    );
    if (!modeCorrection && quantite && quantite > 0) {
      const refusEmballage = await messageSiEmballageDepasseConditionnement({ ligneId, code, articleId: null, cartonsAjoutes: quantite });
      if (refusEmballage) controle.bloquer("emballage", refusEmballage);
    }

    // Meme regle pour le code vrac de la fiche : pas plus d'emballes que ses cartons a lui (a quelques cartons pres)
    let choixAEnregistrer: number | null = null;
    if (choixVracId) {
      const part = (await lireRepartitionsEmballage([{ ligneId, code }]))
        .get(cleChoix(ligneId, code))
        ?.parts.find((p) => p.choixId === choixVracId);
      if (!part) {
        throw new Error("Le code vrac de cette fiche n'existe plus : reviens au Dashboard et reclique sur Entrer.");
      }
      choixAEnregistrer = part.choixId;
      if (!modeCorrection && quantite && quantite > 0) {
        const refusCodeVrac = messageSiEmballageDepasse(part.codeVrac, { conditionne: part.cartons, emballe: part.emballe }, quantite);
        if (refusCodeVrac) controle.bloquer("emballage", refusCodeVrac);
      }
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
          ...(choixAEnregistrer ? { choix_vrac_id: choixAEnregistrer } : {}),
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
    redirect(`${lienFiche}&erreur=${encodeURIComponent(message)}`);
  }
}
