"use server";

// Poubelles de production (reservees aux administrateurs).

import { getCurrentStockUser, canDeletePageUser, isAdminUser, canWritePageUser } from "@/lib/stock-auth";
import { messageSiVracEnRecuperationDejaRepris, noteVracMisDeCote, noteVracRecuperation } from "./vrac-recuperation";
import { supabaseServer } from "@/lib/supabase-server";
import { noteVracEnRecuperationFabrication } from "@/lib/vrac-a-recuperer";
import { supprimerEcriturePourSource } from "@/lib/comptabilite";
import { deleteCodeTermineEtReserves } from "./supprimer-traces";
import { revalidatePath } from "next/cache";
import { planifierSynchroVrac } from "@/lib/vrac-stock-depot-b";
import { redirect } from "next/navigation";
import { planifierRetourConditionnement } from "@/lib/retour-conditionnement";
import { logAudit } from "@/lib/audit-log";
import { revalidateRapportPages } from "./commun";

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
  // Fin programme / reserves MP (production_code_termine.stage) a effacer. Absent = toutes les etapes du code. Rempli quand une partie des
  // saisies de ce code est affichee sur une autre ligne (code vrac donne different) et reste.
  marqueurs?: string[];
}) {
  const currentUser = await getCurrentStockUser();

  if (!(await canDeletePageUser(currentUser, "productionSuiviProductionListe"))) {
    throw new Error("Cet utilisateur ne peut pas supprimer cette ligne.");
  }

  const { fabricationId, conditionnementId, emballageId, rapportId, ligneId, code, marqueurs } = targets;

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
    // Meme sourceId que celui qui la cree (voir saveFabricationRapportAction).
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
    deletions.push(deleteCodeTermineEtReserves(ligneId, code, currentUser, marqueurs));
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
