"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase-server";
import { canDeletePageUser, canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { fetchConditionnementZoneChaineOptions } from "@/lib/machines-conditionnement";
import { logAudit } from "@/lib/audit-log";
import { supprimerToutesTracesProductionPourLigne } from "@/app/production/suivi-production/supprimer-traces";
import { degrouperProgramme } from "@/lib/regrouper-codes";
import type { PendingProgrammeRow } from "./types-dispatch";
import { validateMachineTypeCompatibility } from "./controle-machines";
import { performProgrammeLigneSave } from "./enregistrer-programme";
import { assignDispatcherCodesAndInsert } from "./dispatcher";
import { dateSaisieValide, messageDateSaisie } from "@/lib/date-saisie";

// Next.js remplace tout throw non attrape venant d'une Server Action par un
// message generique en production ("An error occurred in the Server
// Components render...", sans le vrai message) - pour que l'utilisateur (et
// nous, en cas de rapport de bug) voit la vraie raison de l'echec, cette
// action attrape tout elle-meme et renvoie l'erreur comme donnee normale
// (ok:false + message) plutot que de la laisser remonter comme exception.
export async function saveProgrammeLigneBatchAction(
  formData: FormData
): Promise<
  { ok: true; code: string; groupe_id: number; warnings: string[] } | { ok: false; message: string }
> {
  try {
    const currentUser = await getCurrentStockUser();

    if (!(await canWritePageUser(currentUser, "programeParLigne"))) {
      return { ok: false, message: "Cet utilisateur ne peut pas enregistrer de programme." };
    }

    const rawPayload = String(formData.get("payload") || "").trim();
    const dateJour = String(formData.get("date_jour") || "").trim();
    const remarque = String(formData.get("remarque") || "").trim() || null;
    const withDispatch = String(formData.get("with_dispatch") || "") === "1";

    if (!rawPayload) {
      return { ok: false, message: "Aucune ligne remplie a enregistrer." };
    }

    if (!dateJour) {
      return { ok: false, message: "Choisis la date du programme avant d'enregistrer." };
    }

    if (!dateSaisieValide(dateJour)) {
      return { ok: false, message: messageDateSaisie() };
    }

    let rows: PendingProgrammeRow[] = [];

    try {
      rows = JSON.parse(rawPayload) as PendingProgrammeRow[];
    } catch {
      return { ok: false, message: "Le contenu du programme est invalide." };
    }

    const filledRows = rows.filter((row) => row.article_id);

    if (filledRows.length === 0) {
      return { ok: false, message: "Choisis au moins un produit avant d'enregistrer." };
    }

    const incompatibilite = await validateMachineTypeCompatibility(filledRows);
    if (incompatibilite) {
      return { ok: false, message: incompatibilite };
    }

    // Remplace le contenu courant de chaque (zone, chaine) presente dans ce
    // Save - meme les chaines laissees vides (sans produit) sont effacees du
    // Dispatcher, pas seulement remplacees quand elles ont un produit. Ca
    // evite qu'une ancienne ligne reste affichee alors qu'elle n'est plus
    // remplie sur cette chaine.
    const affectedZoneChaineMap = new Map<string, { zone: string; chaine: string }>();
    for (const row of rows) {
      affectedZoneChaineMap.set(`${row.zone}::${row.chaine}`, { zone: row.zone, chaine: row.chaine });
    }
    const affectedZoneChaine = [...affectedZoneChaineMap.values()];

    return await performProgrammeLigneSave(
      filledRows,
      affectedZoneChaine,
      dateJour,
      currentUser,
      remarque,
      withDispatch
    );
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Erreur inconnue pendant l'enregistrement.",
    };
  }
}

// Dispatche un groupe DEJA enregistre (voir Historique programme, bouton
// "Dispatch") vers Programme Dispatcher/Ravitailleur, sans creer de nouveau
// groupe ni dupliquer ses lignes programme_lignes (contrairement a l'ancien
// "Relancer", qui rejouait tout un nouveau Save) - utile pour un programme
// d'abord pose via Save (sans Dispatch) puis engage en fabrication plus
// tard, depuis sa propre page d'historique.
// Next.js remplace tout throw non attrape venant d'une Server Action par un
// message generique en production ("An error occurred in the Server
// Components render...", sans le vrai message) - meme regle que
// saveProgrammeLigneBatchAction/deleteProgrammeLigneGroupAction : cette
// action attrape tout elle-meme et renvoie l'erreur comme donnee normale
// (ok:false + message) plutot que de la laisser remonter comme exception
// (bug reel signale : le bouton "Dispatch" de l'Historique programme
// affichait la page d'erreur generique au lieu du vrai message). Ne
// redirige plus elle-meme (redirect() jette une exception speciale qui
// serait a tort attrapee par le catch-all ci-dessous) - c'est desormais au
// composant client appelant de naviguer vers /ravitailleur-par-ligne une
// fois ok:true recu (voir DispatchGroupButton).
export async function dispatchExistingProgrammeLigneGroupAction(
  formData: FormData
): Promise<{ ok: true; warnings: string[] } | { ok: false; message: string }> {
  try {
    const currentUser = await getCurrentStockUser();

    if (!(await canWritePageUser(currentUser, "programeParLigne"))) {
      return { ok: false, message: "Cet utilisateur ne peut pas dispatcher de programme." };
    }

    const groupeId = Number(String(formData.get("groupe_id") || "0"));

    if (!groupeId) {
      return { ok: false, message: "Programme invalide." };
    }

    // Un programme deja confirme dans un PD ne doit plus pouvoir etre
    // re-dispatche directement - verifie ici cote serveur en plus de
    // masquer le bouton (voir historique-programme/[groupeId]/page.tsx),
    // au cas ou l'appel arriverait quand meme (page pas rechargee, appel
    // direct). "Copier" (charger dans Programme par ligne, qui insere
    // toujours un nouveau groupe au Save) est le chemin desormais prevu
    // pour repartir d'un programme deja dispatche - demande explicite de
    // l'utilisateur.
    const { data: existingHistory, error: historyCheckError } = await supabaseServer
      .from("programme_dispatcher_history")
      .select("id")
      .eq("source_groupe_id", groupeId)
      .limit(1);

    if (historyCheckError) {
      return { ok: false, message: historyCheckError.message };
    }

    if (existingHistory && existingHistory.length > 0) {
      return {
        ok: false,
        message: "Ce programme est deja dispatche - utilise \"Copier\" pour repartir sur un nouveau programme.",
      };
    }

    // Un code regroupe sur une seule ligne (un seul ordre de fabrication) : chaque produit reprend son vrac avant un nouveau Dispatch
    const erreurRegroupement = await degrouperProgramme(groupeId);
    if (erreurRegroupement) {
      return { ok: false, message: erreurRegroupement };
    }

    const { data, error } = await supabaseServer
      .from("programme_lignes")
      .select(
        "id, zone, chaine, article_id, produit, type_article, qt_carton, vrac_a_fabriquer, plateforme, date_jour, machine_fabrication_id, remarque"
      )
      .or(`groupe_id.eq.${groupeId},and(groupe_id.is.null,id.eq.${groupeId})`)
      .order("id", { ascending: true });

    if (error) {
      return { ok: false, message: error.message };
    }

    const lignes = (data ?? []) as {
      id: number;
      zone: string;
      chaine: string;
      article_id: number | null;
      produit: string | null;
      type_article: string | null;
      qt_carton: number | null;
      vrac_a_fabriquer: number | null;
      plateforme: string | null;
      date_jour: string;
      machine_fabrication_id: number | null;
      remarque: string | null;
    }[];

    if (lignes.length === 0) {
      return { ok: false, message: "Programme introuvable." };
    }

    const remplies = lignes.filter((ligne) => ligne.article_id);

    const filledRows: PendingProgrammeRow[] = remplies.map((ligne) => ({
      zone: ligne.zone,
      chaine: ligne.chaine,
      article_id: ligne.article_id,
      produit: ligne.produit || "",
      type_article: ligne.type_article || "",
      qt_carton: ligne.qt_carton,
      vrac_a_fabriquer: ligne.vrac_a_fabriquer,
      plateforme: ligne.plateforme || "",
      programe: "",
      // le decoupage en lots suit la machine Fabrication choisie sur la ligne
      machine_fabrication_id: ligne.machine_fabrication_id,
      remarque: ligne.remarque,
    }));

    if (filledRows.length === 0) {
      return { ok: false, message: "Aucune ligne avec un article a dispatcher." };
    }

    const rowIds = remplies.map((ligne) => ligne.id);
    const dateJour = lignes[0].date_jour;

    // Efface TOUTE la grille (les vraies machines Conditionnement, pas
    // l'ancien catalogue fixe ZONE_GROUPS - bug reel confirme : une machine
    // ajoutee apres le passage aux vraies machines n'existe pas dans
    // ZONE_GROUPS, donc son ancienne ligne dispatcher n'etait jamais
    // effacee ici et entrait en collision deterministe - meme code genere a
    // chaque tentative - avec la nouvelle insertion, epuisant les 6 essais
    // de generateAutoCodes a coup sur), pas seulement les chaines remplies
    // dans ce groupe : programme_lignes ne stocke jamais les chaines
    // laissees vides (elles ne sont jamais enregistrees), donc impossible
    // de savoir ici lesquelles etaient blanches dans le formulaire
    // d'origine - sans ca, une ancienne chaine dispatchee separement (ex:
    // CHAINE 9C) qui n'apparait pas dans CE groupe restait affichee au
    // Ravitailleur indefiniment, meme apres un nouveau Dispatch qui ne la
    // concerne plus. Un Dispatch (immediat ou differe depuis l'Historique)
    // represente toujours l'etat complet de toute la grille, jamais un ajout
    // partiel.
    const affectedZoneChaine = await fetchConditionnementZoneChaineOptions();

    // Contrairement a performProgrammeLigneSave, aucune suppression en cas
    // d'echec : ces lignes programme_lignes existaient deja avant cet appel
    // (pas creees par lui), les effacer sur un echec de Dispatch perdrait un
    // programme deja valide pour rien.
    const { warnings } = await assignDispatcherCodesAndInsert(filledRows, dateJour, groupeId, affectedZoneChaine, rowIds);

    revalidatePath("/historique-programme");
    revalidatePath(`/historique-programme/${groupeId}`);
    revalidatePath("/ravitailleur-par-ligne");
    revalidatePath("/code-par-article");
    revalidatePath("/articles/produit-fini");
    revalidatePath("/production/suivi");
    revalidatePath("/production/suivi/dashboard");
    revalidatePath("/production/suivi/calendrier");

    return { ok: true, warnings };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Erreur inconnue pendant le dispatch.",
    };
  }
}

// Retourne { ok:false, message } au lieu de "throw" pour les cas attendus
// (permission, groupe invalide, tracabilite restante) - un throw depuis une
// Server Action voit son message REDUIT au texte generique "An error
// occurred..." par Next en production (protection anti-fuite), meme attrape
// cote client dans un try/catch. Le seul moyen fiable de faire remonter le
// vrai message (ex: "il reste encore des rapports de production...") est de
// le retourner comme donnee normale, jamais comme erreur.
export async function deleteProgrammeLigneGroupAction(
  formData: FormData
): Promise<{ ok: boolean; message?: string }> {
  const currentUser = await getCurrentStockUser();

  if (!(await canDeletePageUser(currentUser, "historiqueProgramme"))) {
    return { ok: false, message: "Cet utilisateur ne peut pas supprimer un programme." };
  }

  const groupeId = Number(String(formData.get("groupe_id") || "0"));

  if (!groupeId) {
    return { ok: false, message: "Groupe invalide." };
  }

  const { data: ligneRows, error: fetchError } = await supabaseServer
    .from("programme_lignes")
    .select("*")
    .or(`groupe_id.eq.${groupeId},and(groupe_id.is.null,id.eq.${groupeId})`);

  if (fetchError) {
    return { ok: false, message: fetchError.message };
  }

  const lignes = ligneRows ?? [];
  const ligneIds = lignes.map((row) => row.id);
  if (ligneIds.length === 0) {
    return { ok: false, message: "Groupe introuvable." };
  }

  // Efface automatiquement TOUTE la tracabilite de production liee (chaque
  // ligne du groupe peut avoir sa propre fabrication/conditionnement/etc.)
  // avant la ligne elle-meme - demande explicite : la suppression doit tout
  // effacer d'un coup, sans forcer un passage manuel par Suivi Production.
  for (const ligneId of ligneIds) {
    const { error: cleanupError } = await supprimerToutesTracesProductionPourLigne(ligneId, currentUser);
    if (cleanupError) {
      return { ok: false, message: cleanupError };
    }
  }

  const { error } = await supabaseServer.from("programme_lignes").delete().in("id", ligneIds);

  if (error) {
    return { ok: false, message: error.message };
  }

  await logAudit({
    utilisateur: currentUser,
    module: "ProgrammeLignes",
    action: "suppression",
    cible: lignes[0]?.produit || `groupe ${groupeId}`,
    resume: `Programme (${lignes.length} ligne(s), zone ${lignes[0]?.zone || "-"}) supprime depuis Historique Programme`,
    avant: { lignes },
  });

  revalidatePath("/historique-programme");
  redirect("/historique-programme");
}
