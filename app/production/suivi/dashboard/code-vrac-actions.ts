"use server";

import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase-server";
import { canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { logAudit } from "@/lib/audit-log";
import { chercherAutorisation, consommerAutorisations } from "@/lib/autorisations";
import { AIDE_AUTORISATION, peutDemanderAutorisation } from "@/lib/autorisations-regles";
import { planifierSynchroVrac } from "@/lib/vrac-stock-depot-b";
import {
  QUANTITE_VRAC_IGNOREE,
  lireChoixAvecKgSurs,
  lireCodesVracPrets,
  type CodeVracDisponible,
} from "@/lib/conditionnement-codes-vrac";
import { emballageParCodeVracDisponible } from "@/lib/emballage-par-code-vrac-lecture";
import { formaterQuantite } from "@/lib/formats";

// Dashboard > Conditionnement > colonne N Lot : choix du ou des codes vrac. Chaque action renvoie {ok, message} : Next.js efface le message
// d'une Error jetee depuis une Server Action en production.
type Reponse = { ok: true; message: string } | { ok: false; message: string };

const PAGE_CONDITIONNEMENT = "productionSuiviProductionConditionnement";

// Code autorise par l'admin alors qu'il n'est pas dans la liste : aucun vrac connu pour lui
const CODE_HORS_LISTE: CodeVracDisponible = {
  code: "",
  disponible: 0,
  fabrique: 0,
  derniereDate: null,
  clos: false,
  perteLe: null,
  testLaboFait: false,
  recupereKg: 0,
};

export type ListeCodesVrac =
  | { ok: true; codes: CodeVracDisponible[]; vracNom: string | null; kgParCarton: number }
  | { ok: false; message: string };

// Liste proposee dans le menu (chargee a l'ouverture du choix, pas dans la page : une liste par ligne alourdirait le Dashboard).
export async function listerCodesVracPretsAction(ligneId: number): Promise<ListeCodesVrac> {
  try {
    const utilisateur = await getCurrentStockUser();
    if (!(await canWritePageUser(utilisateur, PAGE_CONDITIONNEMENT))) {
      return { ok: false, message: "Cet utilisateur ne peut pas choisir de code vrac." };
    }
    if (!Number.isInteger(ligneId) || ligneId <= 0) return { ok: false, message: "Ligne invalide." };
    return await lireCodesVracPrets(ligneId);
  } catch (erreur) {
    return { ok: false, message: erreur instanceof Error ? erreur.message : "Lecture impossible." };
  }
}

// Choix d'un code vrac pour une ligne : SEULEMENT le code (plus de quantite de vrac a taper). Le vrac consomme se calcule ensuite avec les cartons
// produits (cartons x contenance x pieces par carton), il se decompte tout seul du code et ne depasse jamais le vrac fabrique (voir
// lib/vrac-consommation.ts). La table impose quantite_vrac > 0 : on y ecrit QUANTITE_VRAC_IGNOREE, jamais lue.
export async function ajouterCodeVracConditionnementAction(ligneId: number, code: string, codeVrac: string): Promise<Reponse> {
  try {
    const utilisateur = await getCurrentStockUser();
    if (!(await canWritePageUser(utilisateur, PAGE_CONDITIONNEMENT))) {
      return { ok: false, message: "Cet utilisateur ne peut pas choisir de code vrac." };
    }
    if (!Number.isInteger(ligneId) || ligneId <= 0) return { ok: false, message: "Ligne invalide." };
    const codeLigne = String(code ?? "").trim();
    const codeSaisi = String(codeVrac ?? "").trim();
    if (!codeLigne) return { ok: false, message: "Ligne invalide (code manquant)." };
    if (!codeSaisi) return { ok: false, message: "Choisis un code vrac." };

    const { data: ligneData, error: ligneErreur } = await supabaseServer
      .from("programme_lignes")
      .select("id, numero_lot")
      .eq("id", ligneId)
      .maybeSingle();
    if (ligneErreur) return { ok: false, message: ligneErreur.message };
    const ligne = ligneData as { id: number; numero_lot: string | null } | null;
    if (!ligne) return { ok: false, message: "Cette ligne n'existe plus. Recharge la page." };
    const codesDeLaLigne = (ligne.numero_lot || "").split(",").map((c) => c.trim()).filter(Boolean);
    const codeValide = codesDeLaLigne.includes(codeLigne) || (codesDeLaLigne.length === 0 && codeLigne === "-");
    if (!codeValide) return { ok: false, message: "Ce lot n'existe plus sur cette ligne. Recharge la page." };

    const prets = await lireCodesVracPrets(ligneId);
    if (!prets.ok) return { ok: false, message: prets.message };

    // Le code doit EXISTER parmi les codes prets : un code tape a la main qui n'existe pas (ou pas encore pret) est refuse
    let candidat = prets.codes.find((c) => c.code.toLowerCase() === codeSaisi.toLowerCase());
    // Code hors liste : refuse, sauf autorisation de l'admin (comptes qui peuvent la demander, lib/autorisations.ts)
    let autorisationId: number | null = null;
    if (!candidat) {
      const message = `Le code ${codeSaisi} n'est pas dans la liste des codes prets${prets.vracNom ? ` de ${prets.vracNom}` : ""} (du vrac encore disponible au Depot B, pas "A detruire"). Choisis un code de la liste.`;
      if (!peutDemanderAutorisation(utilisateur)) return { ok: false, message };
      const codeDemande = codeSaisi.toUpperCase();
      const reponse = await chercherAutorisation(
        {
          utilisateur,
          etape: "choix_code_vrac",
          code: codeLigne,
          ligneId,
          precision: `${ligneId}|${codeDemande}`,
          titre: `Choisir le code vrac ${codeDemande} (hors liste)`,
          url: "/production/suivi/dashboard",
        },
        [{ type: "code_hors_liste", message }],
        null
      );
      if (!reponse.autorise) return { ok: false, message: reponse.enregistre ? `${message}${AIDE_AUTORISATION}` : message };
      autorisationId = reponse.id;
      candidat = { ...CODE_HORS_LISTE, code: codeDemande };
    }

    const { data: existant, error: existantErreur } = await supabaseServer
      .from("conditionnement_codes_vrac")
      .select("id")
      .eq("programme_ligne_id", ligneId)
      .eq("code", codeLigne)
      .eq("code_vrac", candidat.code)
      .maybeSingle();
    if (existantErreur) return { ok: false, message: existantErreur.message };
    if (existant) return { ok: true, message: `${candidat.code} est deja choisi sur cette ligne.` };

    const { error: insertionErreur } = await supabaseServer.from("conditionnement_codes_vrac").insert({
      programme_ligne_id: ligneId,
      code: codeLigne,
      code_vrac: candidat.code,
      quantite_vrac: QUANTITE_VRAC_IGNOREE,
      created_by: utilisateur,
    });
    if (insertionErreur) return { ok: false, message: insertionErreur.message };
    if (autorisationId) await consommerAutorisations([autorisationId]);

    await logAudit({
      utilisateur,
      module: "ConditionnementCodeVrac",
      action: "creation",
      cible: candidat.code,
      resume: `Conditionnement ligne ${ligneId} (lot ${codeLigne}) : code vrac ${candidat.code} choisi (${formaterQuantite(candidat.disponible)} kg disponibles, le vrac se decompte avec les cartons)`,
      apres: { ligneId, code: codeLigne, codeVrac: candidat.code, disponible: candidat.disponible },
    });

    revalidatePath("/production/suivi/dashboard");
    planifierSynchroVrac();
    return {
      ok: true,
      message: `${candidat.code} choisi (${formaterQuantite(candidat.disponible)} kg disponibles : le vrac se decompte tout seul avec les cartons).`,
    };
  } catch (erreur) {
    return { ok: false, message: erreur instanceof Error ? erreur.message : "Enregistrement impossible." };
  }
}

// Retire un choix (le vrac redevient disponible). Quand des cartons sont deja saisis sur cette ligne, seul un code qui n'a PAS servi peut
// partir (0 kg consomme, aucun emballage note dessus) et il doit en rester un autre : le numero de lot des cartons deja conditionnes ne
// doit pas changer apres coup.
export async function retirerCodeVracConditionnementAction(choixId: number): Promise<Reponse> {
  try {
    const utilisateur = await getCurrentStockUser();
    if (!(await canWritePageUser(utilisateur, PAGE_CONDITIONNEMENT))) {
      return { ok: false, message: "Cet utilisateur ne peut pas modifier le code vrac." };
    }
    if (!Number.isInteger(choixId) || choixId <= 0) return { ok: false, message: "Choix invalide." };

    const { data, error } = await supabaseServer
      .from("conditionnement_codes_vrac")
      .select("id, programme_ligne_id, code, code_vrac, quantite_vrac")
      .eq("id", choixId)
      .maybeSingle();
    if (error) return { ok: false, message: error.message };
    const choix = data as { id: number; programme_ligne_id: number; code: string; code_vrac: string; quantite_vrac: number } | null;
    if (!choix) return { ok: false, message: "Ce choix n'existe plus. Recharge la page." };

    const { data: cartons, error: cartonsErreur } = await supabaseServer
      .from("production_carton_entries")
      .select("id")
      .eq("programme_ligne_id", choix.programme_ligne_id)
      .eq("code", choix.code)
      .limit(1);
    if (cartonsErreur) return { ok: false, message: cartonsErreur.message };
    if ((cartons ?? []).length > 0) {
      const surLaLigne = await lireChoixAvecKgSurs(choix.programme_ligne_id, choix.code);
      if (surLaLigne.length < 2) {
        return { ok: false, message: "Des cartons sont deja saisis sur cette ligne : son seul code vrac ne peut pas etre retire." };
      }
      const cible = surLaLigne.find((c) => c.id === choix.id);
      // Meme seuil que la mention "kg utilises" de la colonne N Lot
      if (!cible || cible.quantite > 0.0015) {
        return { ok: false, message: `${choix.code_vrac} a deja servi pour des cartons de cette ligne : il ne peut plus etre retire.` };
      }
      if (await emballageParCodeVracDisponible()) {
        const { data: emballes, error: emballesErreur } = await supabaseServer
          .from("production_emballage_entries")
          .select("id")
          .eq("choix_vrac_id", choix.id)
          .limit(1);
        if (emballesErreur) return { ok: false, message: emballesErreur.message };
        if ((emballes ?? []).length > 0) {
          return { ok: false, message: `Un emballage est saisi sous le code ${choix.code_vrac} : il ne peut plus etre retire.` };
        }
      }
    }

    const { error: suppressionErreur } = await supabaseServer.from("conditionnement_codes_vrac").delete().eq("id", choixId);
    if (suppressionErreur) return { ok: false, message: suppressionErreur.message };

    await logAudit({
      utilisateur,
      module: "ConditionnementCodeVrac",
      action: "modification",
      cible: choix.code_vrac,
      resume: `Conditionnement ligne ${choix.programme_ligne_id} (lot ${choix.code}) : code vrac ${choix.code_vrac} retire (${formaterQuantite(Number(choix.quantite_vrac))} kg redeviennent disponibles)`,
      avant: choix,
    });

    revalidatePath("/production/suivi/dashboard");
    planifierSynchroVrac();
    return { ok: true, message: `${choix.code_vrac} retire.` };
  } catch (erreur) {
    return { ok: false, message: erreur instanceof Error ? erreur.message : "Suppression impossible." };
  }
}
