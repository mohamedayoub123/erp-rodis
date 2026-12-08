"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase-server";
import { controleSaisie } from "@/lib/autorisations";
import { canDeletePageUser, canWritePageUser, getCurrentStockUser, getDashboardProductionUser, isAdminUser } from "@/lib/stock-auth";
import { fetchLotsInDepot } from "@/app/depots/transfer-order/stock-lots";
import { logAudit } from "@/lib/audit-log";
import { planifierSynchroVrac } from "@/lib/vrac-stock-depot-b";
import {
  codesDuTexte,
  decrireLigne,
  lignesAvecLeCode,
  renommerCodeSurUneLigne,
  TABLES_SAISIES_DU_CODE,
  type ResultatRenommage,
} from "@/lib/renommer-code-ligne";
import { preparerRenommageDUneLigne, preparerSuppression, regrouperApresEcriture } from "@/lib/regrouper-codes";
import { supprimerToutesTracesProductionPourLigne } from "../suivi-production/actions";
import { lireQuantitesParCode, SEUIL_FIN_PROGRAMME_CARTONS, type LigneQuantites } from "./dashboard/quantites-fin-programme";

function revalidateSuiviPages() {
  revalidatePath("/production/suivi");
  revalidatePath("/production/suivi/dashboard");
  revalidatePath("/production/suivi/calendrier");
  revalidatePath("/production/suivi/en-cours");
  revalidatePath("/production/suivi-production");
  revalidatePath("/production/rapport/ecarts");
  // Cartons ajoutes / supprimes, ligne supprimee, code renomme : le stock de vrac du Depot B se recalcule apres la reponse
  planifierSynchroVrac();
}

type DetailLot = { code: string; qt_vrac: number | null; qt_carton: number | null };

// Codes d'une ligne : numero_lot_detail s'il existe, sinon numero_lot separe par des virgules
function codesDeLaLigne(ligne: Record<string, unknown>): string[] {
  const detail = Array.isArray(ligne.numero_lot_detail) ? (ligne.numero_lot_detail as DetailLot[]) : [];
  const depuisDetail = detail.map((entree) => String(entree?.code ?? "").trim()).filter(Boolean);
  if (depuisDetail.length > 0) return depuisDetail;
  return String(ligne.numero_lot ?? "")
    .split(",")
    .map((code) => code.trim())
    .filter(Boolean);
}

// Efface UN code d'une ligne qui en porte plusieurs : ses saisies (Fabrication, Conditionnement, Emballage, fiche, Fin programme, choix du
// code vrac) et son nom dans la ligne ; les autres codes de la ligne et leurs saisies ne bougent pas. Tout ce qui est efface est lu d'abord
// et gardé dans le journal (module ProgrammeLignes, action "modification", avec la ligne et toutes les saisies) pour pouvoir le ramener.
async function supprimerUnCodeDeLaLigne(
  ligneAvant: Record<string, unknown>,
  code: string,
  currentUser: string | null
): Promise<{ ok: boolean; message?: string }> {
  const ligneId = Number(ligneAvant.id);

  const saisies: Record<string, Record<string, unknown>[]> = {};
  for (const table of TABLES_SAISIES_DU_CODE) {
    const { data, error } = await supabaseServer.from(table).select("*").eq("programme_ligne_id", ligneId).eq("code", code);
    if (error) return { ok: false, message: error.message };
    saisies[table] = (data ?? []) as Record<string, unknown>[];
  }

  // code regroupe : le vrac des autres lignes du code est ajuste apres la suppression (lu avant, tant que tout est la)
  const ajusterRegroupement = await preparerSuppression({ id: ligneId, groupe_id: Number(ligneAvant.groupe_id) || null }, [code], currentUser);
  const { error: cleanupError } = await supprimerToutesTracesProductionPourLigne(ligneId, currentUser, code);
  if (cleanupError) return { ok: false, message: cleanupError };
  const { error: codeVracError } = await supabaseServer
    .from("conditionnement_codes_vrac")
    .delete()
    .eq("programme_ligne_id", ligneId)
    .eq("code", code);
  if (codeVracError) return { ok: false, message: codeVracError.message };

  // La ligne ne porte plus ce code ; ses totaux (cartons et vrac prevus) sont recalcules sur les codes restants quand le detail est connu
  const codesRestants = codesDeLaLigne(ligneAvant).filter((autre) => autre !== code);
  const detail = Array.isArray(ligneAvant.numero_lot_detail) ? (ligneAvant.numero_lot_detail as DetailLot[]) : [];
  const detailRestant = detail.filter((entree) => String(entree?.code ?? "").trim() !== code);
  const modifications: Record<string, unknown> = { numero_lot: codesRestants.join(", ") };
  if (detail.length > 0) {
    modifications.numero_lot_detail = detailRestant;
    const somme = (champ: "qt_carton" | "qt_vrac") =>
      detailRestant.every((entree) => entree[champ] !== null && entree[champ] !== undefined && Number.isFinite(Number(entree[champ])))
        ? detailRestant.reduce((total, entree) => total + Number(entree[champ]), 0)
        : null;
    const cartons = somme("qt_carton");
    const vrac = somme("qt_vrac");
    if (cartons !== null) modifications.qt_carton = cartons;
    if (vrac !== null) modifications.vrac_a_fabriquer = vrac;
  }

  const nombre = (table: (typeof TABLES_SAISIES_DU_CODE)[number]) => saisies[table].length;
  await logAudit({
    utilisateur: currentUser,
    module: "ProgrammeLignes",
    action: "modification",
    cible: `${String(ligneAvant.produit ?? `#${ligneId}`)} - ${code}`,
    resume:
      `Code ${code} supprime de la ligne ${ligneId} (${String(ligneAvant.produit ?? "")}) depuis le Dashboard : ` +
      `${nombre("production_vrac_entries")} saisie(s) Fabrication, ${nombre("production_carton_entries")} Conditionnement, ` +
      `${nombre("production_emballage_entries")} Emballage, ${nombre("production_rapports")} fiche(s), ${nombre("production_code_termine")} Fin programme, ` +
      `${nombre("conditionnement_codes_vrac")} choix de code vrac effacee(s) ; les autres codes de la ligne (${codesRestants.join(", ")}) ne sont pas touches`,
    avant: { ligne: ligneAvant, code, saisies },
    apres: { ligneId, ...modifications },
  });

  const { error: ligneError } = await supabaseServer.from("programme_lignes").update(modifications).eq("id", ligneId);
  if (ligneError) return { ok: false, message: ligneError.message };
  await ajusterRegroupement();

  revalidateSuiviPages();
  return { ok: true };
}

// Supprime TOUT le programme (la ligne entiere - tous ses codes, toutes
// les etapes deja saisies : Fabrication, Conditionnement, Emballage,
// Rapports, marqueurs Besoin valide, et leurs ecritures comptables)
// directement depuis le Dashboard, pour corriger une erreur de saisie sans
// devoir aller nettoyer chaque etape a la main depuis Suivi Production
// d'abord - demande explicite : une seule suppression doit tout effacer
// d'un coup. Meme suppression que deleteProgrammeLigneRapportAction
// (Rapport Ecarts), gardee separee pour sa propre permission
// (productionSuiviDashboard) plutot que d'emprunter celle d'un autre
// rapport. Retourne { ok:false, message } au lieu de "throw" - Next reduit
// le message d'un throw depuis une Server Action au texte generique en
// production, meme attrape cote client.
export async function deleteProgrammeLigneDashboardAction(
  formData: FormData
): Promise<{ ok: boolean; message?: string }> {
  const currentUser = await getCurrentStockUser();

  if (!(await canDeletePageUser(currentUser, "productionSuiviDashboard"))) {
    return { ok: false, message: "Cet utilisateur ne peut pas supprimer ce programme." };
  }

  const ligneId = Number(String(formData.get("ligne_id") || "0"));

  if (!ligneId) {
    return { ok: false, message: "Ligne invalide." };
  }

  const { data: ligneAvant, error: fetchError } = await supabaseServer
    .from("programme_lignes")
    .select("*")
    .eq("id", ligneId)
    .maybeSingle();

  if (fetchError) {
    return { ok: false, message: fetchError.message };
  }

  // Une ligne qui porte plusieurs codes : on n'efface QUE le code de la ligne cliquee et ses saisies, jamais les autres codes de la ligne
  // (cas reel du 25-11 : la corbeille d'AB1209V a fait disparaitre AB1208V, qui etait sur la meme ligne). Un seul code : la ligne entiere
  // part, comme avant.
  const codeClique = String(formData.get("code") || "").trim();
  if (codeClique && ligneAvant) {
    const ligneBrute = ligneAvant as Record<string, unknown>;
    const codesLigne = codesDeLaLigne(ligneBrute);
    // Page pas a jour : le code clique n'est plus sur la ligne -> on ne supprime RIEN (surtout pas toute la ligne par defaut)
    if (codesLigne.length > 0 && !codesLigne.includes(codeClique)) {
      return {
        ok: false,
        message: `Le code ${codeClique} n'est plus sur cette ligne (la page n'est peut-etre pas a jour) : rien n'a ete supprime. Recharge la page.`,
      };
    }
    if (codesLigne.length > 1) {
      return supprimerUnCodeDeLaLigne(ligneBrute, codeClique, currentUser);
    }
  }

  const ajusterRegroupement = ligneAvant
    ? await preparerSuppression(
        { id: ligneId, groupe_id: (ligneAvant as { groupe_id: number | null }).groupe_id },
        codesDeLaLigne(ligneAvant as Record<string, unknown>),
        currentUser
      )
    : null;

  const { error: cleanupError } = await supprimerToutesTracesProductionPourLigne(ligneId, currentUser);
  if (cleanupError) {
    return { ok: false, message: cleanupError };
  }

  const { error } = await supabaseServer.from("programme_lignes").delete().eq("id", ligneId);

  if (error) {
    return { ok: false, message: error.message };
  }
  await ajusterRegroupement?.();

  if (ligneAvant) {
    await logAudit({
      utilisateur: currentUser,
      module: "ProgrammeLignes",
      action: "suppression",
      cible: (ligneAvant as { produit?: string }).produit || `#${ligneId}`,
      resume: `Ligne ${(ligneAvant as { produit?: string }).produit || `#${ligneId}`} supprimee depuis le Dashboard`,
      avant: { lignes: [ligneAvant] },
    });
  }

  revalidateSuiviPages();
  return { ok: true };
}

type CodeTermineStage = "vrac" | "carton" | "emballage" | "pesage" | "salle_conditionnement";

// Insere le code precis dans production_code_termine plutot que de mettre a
// jour un flag ligne entiere - une ligne decoupee en plusieurs codes (voir
// numero_lot_detail) doit pouvoir terminer UN SEUL de ses codes sans cacher
// les autres du Dashboard (bug corrige : Terminer un code y cachait avant
// tous les codes freres, puisque le flag etait au niveau de la ligne).
// Retourne l'id de la ligne production_code_termine (utilise par
// validerBatchAction pour y rattacher les reservations MP).
async function markCodeTermine(formData: FormData, stage: CodeTermineStage): Promise<number> {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "productionSuiviDashboard"))) {
    throw new Error("Cet utilisateur ne peut pas modifier le suivi production.");
  }
  // Case "Boutons Fin programme" de Admin > permissions de l'utilisateur (Dashboard Production > ce que la personne voit)
  if (!(await getDashboardProductionUser(currentUser)).finProgramme) {
    throw new Error("Cet utilisateur ne peut pas faire de Fin programme.");
  }

  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const code = String(formData.get("code") || "").trim();
  const numeroLot = String(formData.get("numero_lot") || "").trim() || null;

  if (!ligneId || !code) {
    throw new Error("Ligne ou code invalide.");
  }

  const { data, error } = await supabaseServer
    .from("production_code_termine")
    .upsert(
      [{ programme_ligne_id: ligneId, code, stage, numero_lot: numeroLot, utilisateur: currentUser }],
      { onConflict: "programme_ligne_id,code,stage" }
    )
    .select("id")
    .single();

  if (error) {
    throw new Error(error.message);
  }

  revalidateSuiviPages();
  return (data as { id: number }).id;
}

// "Fin programme" declare qu'aucune autre production ne viendra pour ce
// code sur cette etape - la part de reservation MP encore marquee
// "reservee" a ce moment-la (ex: production arretee a 2950 sur 3000
// prevus, ou tout simplement rien n'a decremente la reservation au fil
// des saisies) doit etre reellement deduite du stock (consommerRemainingMpReserve),
// que ce soit la Salle de pesage (matiere premiere Fabrication) OU la
// Salle de conditionnement (carton/sleeve...) : dans les 2 cas, une fois
// prelevee de l'entrepot elle ne revient jamais au stock, meme si la
// quantite finalement produite differe de ce qui etait prevu - bug reel
// corrige : la Salle de conditionnement faisait juste disparaitre la
// reservation SANS creer de sortie de stock reelle, laissant le stock MP
// inchange malgre une vraie production (cas confirme AA4263V, 313 cartons
// produits, stock MP jamais sorti).
async function fetchReservesRestantes(ligneId: number, code: string, stage: "pesage" | "salle_conditionnement") {
  const { data: codeTermineData } = await supabaseServer
    .from("production_code_termine")
    .select("id, numero_lot")
    .eq("programme_ligne_id", ligneId)
    .eq("code", code)
    .eq("stage", stage)
    .maybeSingle();
  const codeTermine = codeTermineData as { id: number; numero_lot: string | null } | null;
  if (!codeTermine) return null;

  const { data: reserveData } = await supabaseServer
    .from("production_mp_reserve")
    .select("id, article_mp_id, depot_id, quantite, numero_lot")
    .eq("production_code_termine_id", codeTermine.id)
    .gt("quantite", 0);
  const reserves = (reserveData ?? []) as {
    id: number;
    article_mp_id: number;
    depot_id: number;
    quantite: number;
    numero_lot: string | null;
  }[];

  return { codeTermine, reserves };
}

async function consommerRemainingMpReserve(
  ligneId: number,
  code: string,
  currentUser: string | null,
  stage: "pesage" | "salle_conditionnement"
) {
  const found = await fetchReservesRestantes(ligneId, code, stage);
  if (!found || found.reserves.length === 0) return;

  const dateJour = new Date().toISOString().slice(0, 10);

  for (const reserve of found.reserves) {
    const { error: insertError } = await supabaseServer.from("lots_stock_matiere_premiere").insert({
      article_id: reserve.article_mp_id,
      numero_lot: reserve.numero_lot || found.codeTermine.numero_lot,
      qte_entree: 0,
      qte_sortie: reserve.quantite,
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
      .update({ quantite: 0 })
      .eq("id", reserve.id);
    if (updateError) {
      throw new Error(updateError.message);
    }
  }
}

// A la difference de consommerRemainingMpReserve (sortie de stock reelle),
// celle-ci libere simplement la reservation SANS toucher au stock reel -
// n'est plus appelee au "Fin Programme" normal de la Salle de conditionnement
// (voir markCartonTermineAction) car ca faisait disparaitre le reste AVANT
// que /production/retours-conditionnement ait pu le proposer au retour (bug
// reel confirme : reserve remise a 0 des le clic, page Retours toujours
// vide). Ne reste ici que comme filet de securite dans markEmballageTermineAction,
// pour le cas ou "Fin Programme" Conditionnement a ete saute completement
// (sinon la reservation resterait bloquee pour toujours, jamais retournee
// ni reutilisable) - ce reste-la n'a jamais ete physiquement pris, il
// redevient simplement disponible au Depot B au lieu d'etre sorti du stock
// pour rien.
async function releaseRemainingMpReserve(ligneId: number, code: string, stage: "pesage" | "salle_conditionnement") {
  const found = await fetchReservesRestantes(ligneId, code, stage);
  if (!found || found.reserves.length === 0) return;

  const { error } = await supabaseServer
    .from("production_mp_reserve")
    .update({ quantite: 0 })
    .in(
      "id",
      found.reserves.map((r) => r.id)
    );
  if (error) {
    throw new Error(error.message);
  }
}

// Meme regle que partout ailleurs (formulaire natif <form action>, jamais
// de catch cote client possible) : un throw depuis une Server Action voit
// son message efface en production par Next.js (page d'erreur generique
// "Une erreur s'est produite", digest illisible) - bug reel confirme : un
// "Fin programme" qui echoue (ex: permission manquante sur cet utilisateur
// precis) plantait sans aucune explication, laissant croire au clic que le
// code redevenait "pas termine" ("je fais terminer mais ca revient") alors
// qu'il n'avait en fait jamais ete enregistre. Capture ici et redirige
// avec le vrai message en avertissement plutot que de laisser planter.
async function withAvertissementRedirect(action: () => Promise<void>) {
  try {
    await action();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erreur pendant l'operation.";
    redirect(`/production/suivi/dashboard?avertissement=${encodeURIComponent(message)}`);
  }
}

export async function markVracTermineAction(formData: FormData) {
  await withAvertissementRedirect(async () => {
    const currentUser = await getCurrentStockUser();
    const ligneId = Number(String(formData.get("ligne_id") || "0"));
    const code = String(formData.get("code") || "").trim();

    await markCodeTermine(formData, "vrac");

    if (ligneId && code) {
      await consommerRemainingMpReserve(ligneId, code, currentUser, "pesage");
    }
  });
}

// Fin programme independante par colonne du Dashboard : fermer Fabrication
// ne ferme plus Conditionnement/Emballage (et inversement) - chaque etape a
// son propre flag "termine". Ne touche plus la reservation MP restante ici
// (voir commentaire sur releaseRemainingMpReserve) : elle reste visible sur
// /production/retours-conditionnement jusqu'a ce que l'utilisateur y cree
// le retour, qui la remet a 0 a ce moment-la seulement.
// Plus de SEUIL_FIN_PROGRAMME_CARTONS cartons d'ecart entre le prevu et le fait : seul un admin peut terminer le code a la main
// (ecart inconnu = prevu non renseigne : pas de blocage, rien a comparer). Un compte qui peut demander une autorisation passe si
// l'admin a dit oui ; renvoie alors le controle a "consommer" apres l'enregistrement.
async function verifierEcartFinProgrammeCartons(formData: FormData) {
  const currentUser = await getCurrentStockUser();
  if (isAdminUser(currentUser)) return null;
  // Case "Fin programme SANS limite" cochee pour cette personne dans Admin > permissions
  if ((await getDashboardProductionUser(currentUser)).finProgrammeSansLimite) return null;

  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const code = String(formData.get("code") || "").trim();
  if (!ligneId || !code) return null;

  const { data } = await supabaseServer
    .from("programme_lignes")
    .select("id, numero_lot, numero_lot_detail, vrac_a_fabriquer, qt_carton")
    .eq("id", ligneId)
    .maybeSingle();
  if (!data) return null;

  const quantite = (await lireQuantitesParCode("carton", [data as LigneQuantites])).get(`${ligneId}::${code}`);
  if (!quantite || quantite.prevu === null) return null;

  const ecart = quantite.prevu - quantite.fait;
  if (Math.abs(ecart) <= SEUIL_FIN_PROGRAMME_CARTONS) return null;

  const arrondi = (valeur: number) => Math.round(valeur * 100) / 100;
  const controle = controleSaisie(
    {
      utilisateur: currentUser,
      etape: "fin_programme",
      code,
      ligneId,
      precision: String(ligneId),
      titre: "Fin programme Conditionnement",
      url: "/production/suivi/dashboard",
    },
    (message) => {
      throw new Error(message);
    }
  );
  controle.bloquer(
    "fin_programme",
    `Fin programme impossible pour ${code} : ecart de ${arrondi(Math.abs(ecart))} cartons (prevu ${arrondi(quantite.prevu)}, fait ${arrondi(quantite.fait)}), ` +
      `plus de ${SEUIL_FIN_PROGRAMME_CARTONS} cartons. Seul Mayoub peut terminer ce code a la main.`
  );
  await controle.verifier(null);
  return controle;
}

export async function markCartonTermineAction(formData: FormData) {
  await withAvertissementRedirect(async () => {
    const controle = await verifierEcartFinProgrammeCartons(formData);
    await markCodeTermine(formData, "carton");
    await controle?.consommer();
  });
}

// Annule un "Fin programme" Conditionnement clique par erreur - supprime
// juste la ligne production_code_termine (stage "carton") pour ce code, ce
// qui le fait immediatement reapparaitre dans la colonne Conditionnement du
// Dashboard (isCodeTerminated ne le trouve plus). Ne touche pas aux
// reservations MP (consommerRemainingMpReserve porte sur le stage separe
// "salle_conditionnement", jamais "carton", et a deja cree la sortie de
// stock reelle - annuler "carton" ne l'annule pas).
export async function unmarkCartonTermineAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "productionSuiviDashboard"))) {
    throw new Error("Cet utilisateur ne peut pas modifier le suivi production.");
  }

  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const code = String(formData.get("code") || "").trim();

  if (!ligneId || !code) {
    throw new Error("Ligne ou code invalide.");
  }

  const { error } = await supabaseServer
    .from("production_code_termine")
    .delete()
    .eq("programme_ligne_id", ligneId)
    .eq("code", code)
    .eq("stage", "carton");

  if (error) {
    throw new Error(error.message);
  }

  revalidateSuiviPages();
}

// Meme principe qu'unmarkCartonTermineAction ci-dessus, pour la colonne
// Fabrication (stage "vrac").
export async function unmarkVracTermineAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "productionSuiviDashboard"))) {
    throw new Error("Cet utilisateur ne peut pas modifier le suivi production.");
  }

  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const code = String(formData.get("code") || "").trim();

  if (!ligneId || !code) {
    throw new Error("Ligne ou code invalide.");
  }

  const { error } = await supabaseServer
    .from("production_code_termine")
    .delete()
    .eq("programme_ligne_id", ligneId)
    .eq("code", code)
    .eq("stage", "vrac");

  if (error) {
    throw new Error(error.message);
  }

  revalidateSuiviPages();
}

// Meme principe qu'unmarkCartonTermineAction ci-dessus, pour la colonne
// Emballage (stage "emballage").
export async function unmarkEmballageTermineAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "productionSuiviDashboard"))) {
    throw new Error("Cet utilisateur ne peut pas modifier le suivi production.");
  }

  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const code = String(formData.get("code") || "").trim();

  if (!ligneId || !code) {
    throw new Error("Ligne ou code invalide.");
  }

  const { error } = await supabaseServer
    .from("production_code_termine")
    .delete()
    .eq("programme_ligne_id", ligneId)
    .eq("code", code)
    .eq("stage", "emballage");

  if (error) {
    throw new Error(error.message);
  }

  revalidateSuiviPages();
}

// Lots reellement disponibles pour une MP dans un depot, pour la Salle de
// pesage/conditionnement - solde net des Transfer Orders en cours (deja
// fait par fetchLotsInDepot) ET des reservations Salle de pesage/
// conditionnement (production_mp_reserve) deja posees sur CE MEME lot
// precis. Partagee entre fetchBesoinArticleInfoAction (affichage) et
// validerBatchAction (re-verification serveur) pour que les 2 restent
// TOUJOURS coherents - avant, le disponible etait calcule sur le TOTAL de
// l'article (tous lots confondus, fetchTotalStockInDepot) alors que la
// validation ne consomme qu'UN SEUL lot choisi dans le select : un besoin
// de 200kg pouvait etre valide en choisissant un lot qui n'en a que 100,
// simplement parce qu'un AUTRE lot du meme article avait les 100 restants
// (bug confirme, cas reel LANETTE SX 100kg + 100kg pour un besoin de 200kg).
export type LotDisponible = { numeroLot: string; solde: number };

async function fetchLotsDisponiblesPourBesoin(articleMpId: number, depotId: number): Promise<LotDisponible[]> {
  const [lots, { data: reserveData }] = await Promise.all([
    fetchLotsInDepot("MP", articleMpId, depotId),
    supabaseServer
      .from("production_mp_reserve")
      .select("quantite, numero_lot")
      .eq("depot_id", depotId)
      .eq("article_mp_id", articleMpId),
  ]);

  const reserveParLot = new Map<string, number>();
  for (const r of (reserveData ?? []) as { quantite: number; numero_lot: string | null }[]) {
    const key = r.numero_lot || "";
    reserveParLot.set(key, (reserveParLot.get(key) ?? 0) + Number(r.quantite ?? 0));
  }

  return lots
    .map((l) => ({ numeroLot: l.numeroLot, solde: l.solde - (reserveParLot.get(l.numeroLot) ?? 0) }))
    .filter((l) => l.solde > 1e-6);
}

// Utilise par la page "Besoin" quand l'utilisateur choisit/change un
// article MP sur une ligne (ligne auto-calculee depuis la recette ou
// ligne ajoutee a la main) - renvoie l'unite, le disponible reel (stock -
// deja reserve ailleurs, meme calcul que le chargement initial de la
// page) et les lots existants au Depot B pour peupler le select.
export async function fetchBesoinArticleInfoAction(articleMpId: number, depotId: number) {
  if (!articleMpId || !depotId) {
    return { unite: "-", disponible: 0, lots: [] as LotDisponible[] };
  }

  const [{ data: articleData }, lots] = await Promise.all([
    supabaseServer.from("articles_matiere_premiere").select("unite").eq("id", articleMpId).maybeSingle(),
    fetchLotsDisponiblesPourBesoin(articleMpId, depotId),
  ]);

  return {
    unite: (articleData as { unite: string | null } | null)?.unite ?? "-",
    disponible: lots.reduce((sum, l) => sum + l.solde, 0),
    lots,
  };
}

// Utilise depuis la page "Besoin" (Salle de pesage/conditionnement,
// accessible depuis le Dashboard) - suivi INDEPENDANT de Fabrication/
// Conditionnement (stage "pesage"/"salle_conditionnement", jamais "vrac"/
// "carton" - sinon Valider ici faisait aussi disparaitre la ligne des
// colonnes Fabrication/Conditionnement, qui partagent leur propre suivi
// via Fin programme). Reserve aussi chaque MP besoin (article_mp_id[]/
// besoin[] - meme convention getAll() indexee que partout ailleurs) dans
// Depot B, pour qu'un AUTRE batch ayant besoin de la meme MP ne la voit
// plus comme disponible, meme si le stock reel n'a pas encore bouge.
// Redirige vers le Dashboard apres coup pour que la ligne validee
// disparaisse immediatement.
export async function validerBatchAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();
  const besoinStage = String(formData.get("stage") || "") === "carton" ? "carton" : "vrac";
  const storedStage: CodeTermineStage = besoinStage === "carton" ? "salle_conditionnement" : "pesage";

  // Admin, ou case "Salle de pesage" / "Salle de conditionnement" cochee dans Admin > permissions de l'utilisateur
  const droitsDashboard = await getDashboardProductionUser(currentUser);
  if (!isAdminUser(currentUser) && !(besoinStage === "carton" ? droitsDashboard.salleConditionnement : droitsDashboard.sallePesage)) {
    throw new Error("Cet utilisateur ne peut pas valider dans cette salle.");
  }

  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const code = String(formData.get("code") || "").trim();
  const qt = String(formData.get("qt") || "");
  const numeroLot = String(formData.get("numero_lot") || "").trim();

  // Ce numero de lot alimente ensuite lots_stock.numero_lot (NOT NULL) au
  // credit Fabrication et a la consommation Conditionnement - le laisser
  // vide ici faisait planter ces sauvegardes bien plus tard avec une
  // erreur Postgres illisible au lieu d'etre bloque des la validation.
  if (!numeroLot) {
    redirect(
      `/production/suivi/dashboard/besoin/${ligneId}?code=${encodeURIComponent(code)}&stage=${besoinStage}&qt=${encodeURIComponent(qt)}&erreur=${encodeURIComponent(
        "Le numero de lot est obligatoire pour valider."
      )}`
    );
  }

  const articleMpIds = formData.getAll("article_mp_id");
  const besoins = formData.getAll("besoin");
  const numeroLotsMp = formData.getAll("numero_lot_mp");
  const reservations = articleMpIds
    .map((raw, index) => ({
      articleMpId: Number(raw || "0"),
      quantite: Number(String(besoins[index] || "0").replace(",", ".")),
      numeroLot: String(numeroLotsMp[index] || "").trim(),
    }))
    .filter((r) => r.articleMpId > 0 && r.quantite > 0);

  // Chaque MP reservee doit avoir SON PROPRE numero de lot, distinct du
  // numero de lot du produit fini (code/batch) saisi plus haut - sinon
  // consommerReservationMp (Fabrication/Conditionnement) enregistrait a
  // tort la meme sortie de stock MP pour toutes les MP d'un code, alors
  // qu'elles proviennent chacune d'un lot physique different.
  if (reservations.some((r) => !r.numeroLot)) {
    redirect(
      `/production/suivi/dashboard/besoin/${ligneId}?code=${encodeURIComponent(code)}&stage=${besoinStage}&qt=${encodeURIComponent(qt)}&erreur=${encodeURIComponent(
        "Le numero de lot est obligatoire pour chaque matiere premiere."
      )}`
    );
  }

  let depotBId: number | null = null;

  if (reservations.length > 0) {
    const { data: depotBData } = await supabaseServer
      .from("depots")
      .select("id")
      .ilike("nom", "Depot B")
      .maybeSingle();
    depotBId = (depotBData as { id: number } | null)?.id ?? null;

    // Recalcule le meme disponible PAR LOT que la page Besoin affiche deja
    // (voir fetchLotsDisponiblesPourBesoin) - jamais confiance aux champs
    // caches du formulaire seuls, sinon la validation reste possible meme
    // si le stock a bouge entre l'affichage et le clic. La verification
    // porte sur le LOT precis choisi, jamais sur le total de l'article :
    // un besoin de 200kg couvert par 2 lots de 100kg doit forcement se
    // traduire par 2 lignes de reservation (voir Dispatch auto cote
    // client), jamais une seule ligne de 200kg sur un lot qui n'en a que
    // 100 (bug confirme, cas reel LANETTE SX). Bloque AVANT tout ecriture
    // (markCodeTermine inclus) des qu'un seul lot est en rupture.
    if (depotBId) {
      // Cumule d'abord la demande par (article, lot) - plusieurs lignes du
      // MEME formulaire (Dispatch auto ou ajout manuel) peuvent viser le
      // meme lot, la verification doit porter sur leur somme.
      const demandeParLot = new Map<string, number>();
      for (const r of reservations) {
        const key = `${r.articleMpId}|${r.numeroLot}`;
        demandeParLot.set(key, (demandeParLot.get(key) ?? 0) + r.quantite);
      }

      const articleMpIdsUniques = [...new Set(reservations.map((r) => r.articleMpId))];
      const disponibleParLotParArticle = new Map<number, Map<string, number>>();
      for (const articleMpId of articleMpIdsUniques) {
        const lots = await fetchLotsDisponiblesPourBesoin(articleMpId, depotBId);
        disponibleParLotParArticle.set(articleMpId, new Map(lots.map((l) => [l.numeroLot, l.solde])));
      }

      for (const r of reservations) {
        const key = `${r.articleMpId}|${r.numeroLot}`;
        const demandeTotale = demandeParLot.get(key) ?? 0;
        const disponible = disponibleParLotParArticle.get(r.articleMpId)?.get(r.numeroLot) ?? 0;

        if (demandeTotale > disponible + 1e-6) {
          redirect(
            `/production/suivi/dashboard/besoin/${ligneId}?code=${encodeURIComponent(code)}&stage=${besoinStage}&qt=${encodeURIComponent(qt)}&erreur=${encodeURIComponent(
              `Stock Depot B insuffisant sur le lot "${r.numeroLot}" - utilise Dispatch auto pour repartir sur plusieurs lots.`
            )}`
          );
        }
      }
    }
  }

  const codeTermineId = await markCodeTermine(formData, storedStage);

  if (reservations.length > 0 && depotBId) {
    // Salle de pesage : une fois pesee, la MP est physiquement sortie de
    // l'entrepot tout de suite (emmenee vers la cuve) - pas seulement
    // "reservee" jusqu'a un eventuel Fin Programme plus tard, qui peut ne
    // jamais arriver. quantite est donc ecrite a 0 des l'insertion (deja
    // sortie reellement, voir l'insert lots_stock_matiere_premiere
    // ci-dessous) ; quantite_initiale garde la trace de ce qui a ete pese.
    // Salle de conditionnement reste purement une reservation ici (voir
    // consommerRemainingMpReserve/releaseRemainingMpReserve a Fin
    // Programme) : la MP n'est physiquement consommee que si elle sert
    // vraiment, sinon elle redevient disponible.
    const quantiteReservee = storedStage === "pesage" ? 0 : undefined;

    const { error: reserveError } = await supabaseServer.from("production_mp_reserve").insert(
      reservations.map((r) => ({
        production_code_termine_id: codeTermineId,
        article_mp_id: r.articleMpId,
        depot_id: depotBId,
        quantite: quantiteReservee ?? r.quantite,
        quantite_initiale: r.quantite,
        numero_lot: r.numeroLot,
      }))
    );
    if (reserveError) {
      throw new Error(reserveError.message);
    }

    if (storedStage === "pesage") {
      const dateJour = new Date().toISOString().slice(0, 10);
      const { error: sortieError } = await supabaseServer.from("lots_stock_matiere_premiere").insert(
        reservations.map((r) => ({
          article_id: r.articleMpId,
          numero_lot: r.numeroLot,
          qte_entree: 0,
          qte_sortie: r.quantite,
          depot_id: depotBId,
          date_jour: dateJour,
          utilisateur: currentUser,
          note: "Consommation production (pesage)",
        }))
      );
      if (sortieError) {
        throw new Error(sortieError.message);
      }
    }
  }

  redirect("/production/suivi/dashboard");
}

// Filet de securite : si "Fin programme" Conditionnement n'a jamais ete
// clique pour ce code (ex: on enchaine directement sur Emballage), sa
// reservation MP "salle_conditionnement" resterait sinon indefiniment
// bloquee sans jamais sortir du stock reel - consommerRemainingMpReserve
// ne fait rien si elle a deja ete traitee (quantite deja a 0).
export async function markEmballageTermineAction(formData: FormData) {
  await withAvertissementRedirect(async () => {
    const ligneId = Number(String(formData.get("ligne_id") || "0"));
    const code = String(formData.get("code") || "").trim();

    await markCodeTermine(formData, "emballage");

    if (ligneId && code) {
      await releaseRemainingMpReserve(ligneId, code, "salle_conditionnement");
    }
  });
}

export async function addCartonEntryAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "productionSuiviDashboard"))) {
    throw new Error("Cet utilisateur ne peut pas modifier le suivi production.");
  }

  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const quantite = Number(String(formData.get("quantite") || "0").replace(",", "."));
  const dateJour = String(formData.get("date_jour") || "").trim() || new Date().toISOString().slice(0, 10);

  if (!ligneId || !quantite || quantite <= 0) {
    throw new Error("Quantite invalide.");
  }

  const { error } = await supabaseServer.from("production_carton_entries").insert([
    {
      programme_ligne_id: ligneId,
      quantite,
      date_jour: dateJour,
    },
  ]);

  if (error) {
    throw new Error(error.message);
  }

  revalidateSuiviPages();
}

export async function addEmballageEntryAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "productionSuiviDashboard"))) {
    throw new Error("Cet utilisateur ne peut pas modifier le suivi production.");
  }

  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const quantite = Number(String(formData.get("quantite") || "0").replace(",", "."));

  if (!ligneId || !quantite || quantite <= 0) {
    throw new Error("Quantite invalide.");
  }

  const { error } = await supabaseServer.from("production_emballage_entries").insert([
    { programme_ligne_id: ligneId, quantite },
  ]);

  if (error) {
    throw new Error(error.message);
  }

  revalidateSuiviPages();
}

export async function deleteCartonEntryAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "productionSuiviDashboard"))) {
    throw new Error("Cet utilisateur ne peut pas modifier le suivi production.");
  }

  const entryId = Number(String(formData.get("entry_id") || "0"));

  if (!entryId) {
    throw new Error("Entree invalide.");
  }

  const { data: entryAvant, error: fetchError } = await supabaseServer
    .from("production_carton_entries")
    .select("*")
    .eq("id", entryId)
    .maybeSingle();

  if (fetchError) {
    throw new Error(fetchError.message);
  }

  const { error } = await supabaseServer.from("production_carton_entries").delete().eq("id", entryId);

  if (error) {
    throw new Error(error.message);
  }

  if (entryAvant) {
    await logAudit({
      utilisateur: currentUser,
      module: "ProductionCartonEntries",
      action: "suppression",
      cible: (entryAvant as { code?: string }).code || `#${entryId}`,
      resume: `Entree carton ${(entryAvant as { code?: string }).code || `#${entryId}`} supprimee (Suivi production)`,
      avant: { entries: [entryAvant] },
    });
  }

  revalidateSuiviPages();
}

// Renomme un code en cascade PARTOUT ou il est deja rattache - sur TOUTES
// les programme_lignes qui le portent (pas seulement une, voir plus bas),
// et sur les saisies deja enregistrees (vrac/carton/emballage, Fin
// programme, rapports/tests labo, historique Dispatcher). Reutilisee par
// renameLotCodeAction (Dashboard) et par createEntreeProductionBatchAction
// (Entree Production - quand le code est corrige juste avant de valider le
// mouvement de stock, demande explicite : "si le code change dans Entree
// Production il faut que ca change automatique dans Suivi Production").
//
// Un meme code peut legitimement exister sur PLUSIEURS programme_lignes en
// meme temps (ex: vrac combine de 2 chaines pour le meme article reparti en
// un 3e lot partage - voir fix_programme_dispatcher_code_unique_allow_shared.sql,
// cas reel confirme sur JBM0443 : le meme code sur 2-3 chaines differentes).
// Ne renommer QUE la ligne d'origine laissait les autres avec l'ancien code
// - bug reel trouve en creusant ce signalement. Renomme donc TOUTES les
// lignes qui portent ce code. Seul le bouton OK du Dashboard permet aussi de
// ne changer qu'une ligne, quand la personne le choisit
// (lib/renommer-code-ligne.ts).
export async function cascadeRenameProductionCode(
  oldCode: string,
  newCode: string
): Promise<{ renamed: boolean }> {
  if (!oldCode || !newCode || oldCode === newCode) return { renamed: false };

  const { data: lignesData, error: lignesError } = await supabaseServer
    .from("programme_lignes")
    .select("id, numero_lot, numero_lot_detail, groupe_id, article_id")
    .ilike("numero_lot", `%${oldCode}%`);

  if (lignesError) {
    throw new Error(lignesError.message);
  }

  type LigneForRename = {
    id: number;
    numero_lot: string | null;
    numero_lot_detail: { code: string; qt_vrac: number | null; qt_carton: number | null }[] | null;
    groupe_id: number | null;
    article_id: number | null;
  };

  // Le filtre SQL ci-dessus n'est qu'un prefiltre texte (LIKE) - verifie ici
  // que oldCode correspond bien a UN des codes exacts de la liste separee
  // par virgules, pas juste une sous-chaine d'un autre code (ex: "AA10"
  // dans "AA100").
  const matchingLignes = ((lignesData ?? []) as LigneForRename[]).filter((ligne) => {
    const codes = (ligne.numero_lot || "").split(",").map((c) => c.trim());
    return codes.includes(oldCode);
  });

  if (matchingLignes.length === 0) return { renamed: false };

  for (const ligne of matchingLignes) {
    const codes = (ligne.numero_lot || "").split(",").map((c) => c.trim()).filter(Boolean);
    const newNumeroLot = codes.map((c) => (c === oldCode ? newCode : c)).join(", ");
    const newDetail = Array.isArray(ligne.numero_lot_detail)
      ? ligne.numero_lot_detail.map((entry) => (entry.code === oldCode ? { ...entry, code: newCode } : entry))
      : ligne.numero_lot_detail;

    const { error: updateLigneError } = await supabaseServer
      .from("programme_lignes")
      .update({ numero_lot: newNumeroLot, numero_lot_detail: newDetail })
      .eq("id", ligne.id);
    if (updateLigneError) {
      throw new Error(updateLigneError.message);
    }
  }

  const ligneIds = matchingLignes.map((ligne) => ligne.id);
  const groupeIds = [...new Set(matchingLignes.map((ligne) => ligne.groupe_id).filter((id): id is number => id !== null))];
  const articleIds = [...new Set(matchingLignes.map((ligne) => ligne.article_id).filter((id): id is number => id !== null))];

  await Promise.all([
    supabaseServer.from("production_carton_entries").update({ code: newCode }).in("programme_ligne_id", ligneIds).eq("code", oldCode),
    supabaseServer.from("production_vrac_entries").update({ code: newCode }).in("programme_ligne_id", ligneIds).eq("code", oldCode),
    supabaseServer.from("production_emballage_entries").update({ code: newCode }).in("programme_ligne_id", ligneIds).eq("code", oldCode),
    supabaseServer.from("production_code_termine").update({ code: newCode }).in("programme_ligne_id", ligneIds).eq("code", oldCode),
    supabaseServer.from("production_rapports").update({ code: newCode }).in("programme_ligne_id", ligneIds).eq("code", oldCode),
    // Codes vrac choisis au Conditionnement (Dashboard) : le code de la ligne ET le code vrac choisi suivent le renommage
    supabaseServer.from("conditionnement_codes_vrac").update({ code: newCode }).in("programme_ligne_id", ligneIds).eq("code", oldCode),
    supabaseServer.from("conditionnement_codes_vrac").update({ code_vrac: newCode }).eq("code_vrac", oldCode),
    // Sans ca, le PD (PD1, PD2...) associe a ce code disparaissait apres un
    // renommage - buildPdLabelByCode (suivi/data.ts) retrouve le PD via
    // programme_dispatcher_history.code, jamais mise a jour ici avant (bug
    // remonte par l'utilisateur : "si je change le code il faut pas que tu
    // enleve le PD").
    // Le PD retrouve son programme par source_groupe_id (son groupe_id est le numero du PD, pas celui du programme : avec lui, rien n'etait
    // jamais renomme) ; les anciens PD sans programme d'origine sont retrouves par article
    groupeIds.length > 0
      ? supabaseServer.from("programme_dispatcher_history").update({ code: newCode }).in("source_groupe_id", groupeIds).eq("code", oldCode)
      : Promise.resolve({ error: null }),
    articleIds.length > 0
      ? supabaseServer
          .from("programme_dispatcher_history")
          .update({ code: newCode })
          .is("source_groupe_id", null)
          .in("article_id", articleIds)
          .eq("code", oldCode)
      : Promise.resolve({ error: null }),
  ]);

  await regrouperApresEcriture(groupeIds);

  revalidateSuiviPages();
  return { renamed: true };
}

// Correction manuelle du numero de lot d'un code deja dispatche (ex: typo
// venu du Dispatcher) - reservee aux comptes admin (isAdminUser), pas au
// simple droit d'ecriture du Dashboard deja accorde a plusieurs employes
// pour la saisie de production. Code present sur d'autres lignes : rien n'est
// change tant que la personne n'a pas choisi "portee" (cette ligne seulement
// ou toutes les lignes). Les refus sont renvoyes (un throw n'affiche qu'un
// texte generique en production).
export async function renameLotCodeAction(formData: FormData): Promise<ResultatRenommage> {
  const currentUser = await getCurrentStockUser();
  if (!isAdminUser(currentUser)) {
    return { erreur: "Seul un compte administrateur peut modifier le numero de lot." };
  }

  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const oldCode = String(formData.get("old_code") || "").trim();
  const newCode = String(formData.get("new_code") || "").trim();
  const portee = String(formData.get("portee") || "");

  if (!ligneId || !oldCode || !newCode || oldCode === newCode) return null;

  const { lignes, erreur } = await lignesAvecLeCode(oldCode);
  if (erreur) return { erreur };
  const ligne = lignes.find((autre) => autre.id === ligneId);
  if (!ligne) {
    return { erreur: "Ce code n'existe plus sur cette ligne (page pas a jour, recharge-la)." };
  }
  if (codesDuTexte(ligne.numero_lot).includes(newCode)) {
    return { erreur: "Ce numero de lot est deja utilise sur cette meme ligne." };
  }

  const autres = lignes.filter((autre) => autre.id !== ligneId);
  if (autres.length > 0 && portee !== "ligne" && portee !== "toutes") {
    return { choix: { nouveau: newCode, autres: autres.map(decrireLigne) } };
  }

  const uneSeuleLigne = autres.length > 0 && portee === "ligne";
  const avertissements: string[] = [];
  // code regroupe : les lignes que celle-ci fabrique changent de code avec elle
  let suiveuses: typeof lignes = [];
  if (uneSeuleLigne) {
    const regroupement = await preparerRenommageDUneLigne(ligne, oldCode);
    if (regroupement.erreur) return { erreur: regroupement.erreur };
    // relues : une ligne qui sort d'un regroupement vient de reprendre son propre vrac
    const relecture = await lignesAvecLeCode(oldCode);
    if (relecture.erreur) return { erreur: relecture.erreur };
    const aJour = relecture.lignes.find((autre) => autre.id === ligneId);
    if (!aJour) return { erreur: "La ligne a change entre-temps. Recharge la page." };
    suiveuses = relecture.lignes.filter((autre) => regroupement.suiveuses.includes(autre.id));
    const gardent = relecture.lignes.filter((autre) => autre.id !== ligneId && !regroupement.suiveuses.includes(autre.id));
    const aRenommer = [aJour, ...suiveuses];
    for (const [rang, cible] of aRenommer.entries()) {
      const resultat = await renommerCodeSurUneLigne(cible, oldCode, newCode, [...aRenommer.slice(rang + 1), ...gardent]);
      if (resultat.erreur) {
        if (rang === 0) {
          // rien n'a ete renomme : une ligne sortie du regroupement juste avant le rejoint
          await regrouperApresEcriture([ligne.groupe_id], currentUser);
          return { erreur: resultat.erreur };
        }
        avertissements.push(`${decrireLigne(cible)} garde ${oldCode} : ${resultat.erreur}`);
        continue;
      }
      avertissements.push(...resultat.avertissements);
    }
    await regrouperApresEcriture([ligne.groupe_id], currentUser);
  } else {
    await cascadeRenameProductionCode(oldCode, newCode);
  }

  const changees = uneSeuleLigne ? [ligne, ...suiveuses] : lignes;
  await logAudit({
    utilisateur: currentUser,
    module: "ProgrammeLignes",
    action: "modification",
    cible: `${oldCode} -> ${newCode}`,
    resume:
      `Code ${oldCode} renomme en ${newCode} depuis le Dashboard : ` +
      (uneSeuleLigne
        ? `la ligne ${decrireLigne(ligne)} seulement${
            suiveuses.length > 0 ? ` et ${suiveuses.length} ligne(s) qu'elle fabrique` : ""
          } ; ${autres.length - suiveuses.length} autre(s) ligne(s) gardent ${oldCode}`
        : `${lignes.length} ligne(s)`) +
      (avertissements.length > 0 ? ` ; ${avertissements.join(" ; ")}` : ""),
    avant: { code: oldCode, lignes: changees.map((autre) => autre.id) },
    apres: { code: newCode, lignes: changees.map((autre) => autre.id) },
  });
  revalidateSuiviPages();

  return avertissements.length > 0 ? { avertissement: `Code change, mais : ${avertissements.join(" ; ")}.` } : null;
}

