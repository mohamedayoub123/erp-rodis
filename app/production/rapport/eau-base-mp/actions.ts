"use server";

import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase-server";
import { canVoirPrixUser, canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { logAudit } from "@/lib/audit-log";
import { erreurPourcentages, lirePourcentage, type Pourcentages } from "@/lib/composition-vrac";
import { CLE_COMPOSITION, TABLE_REGLAGES, lireReglages, pourcentagesDesReglages } from "@/lib/composition-vrac-donnees";
import { CLE_POIDS_PRIX, UNITES, lireValeurUnitaire, mesuresDuType, poidsPrixDesReglages, type Mesure } from "@/lib/conditionnement-poids-prix";
import { CLES_CONDITIONNEMENT } from "@/lib/conditionnement-utilise";
import { CLE_PRIX_100KG, CLE_PRIX_BASE_MP, prix100DesReglages, prixBaseMpDesReglages, type PosteAuKg } from "@/lib/resume-couts";

// Enregistre les % eau / % base des types envoyes, et leur Prix 100 kg quand il est envoye (case videe = prix efface ; prix absent = inchange,
// il faut le droit de voir les prix). Les types non envoyes (et les autres reglages de la table) ne changent pas.
// Renvoie un message lisible au lieu de lever une exception : en production Next.js masque le texte des exceptions.
export async function enregistrerPourcentagesVracAction(
  saisies: { cle: string; libelle: string; eau: string; base: string; prix?: string }[]
): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  const currentUser = await getCurrentStockUser();
  if (!(await canWritePageUser(currentUser, "productionRapportCompositionVrac"))) {
    return { ok: false, message: "Cet utilisateur ne peut pas modifier les pourcentages." };
  }
  const voirPrix = await canVoirPrixUser(currentUser);

  const nouvelles: [string, string, Pourcentages][] = [];
  const nouveauxPrix: { cle: string; libelle: string; valeur: number | null }[] = [];
  for (const saisie of Array.isArray(saisies) ? saisies : []) {
    const cle = String(saisie?.cle ?? "");
    const libelle = String(saisie?.libelle ?? cle).slice(0, 60);
    if (!/^[a-z0-9_]{1,60}$/.test(cle)) return { ok: false, message: "Type de produit invalide." };
    const pourcentages = { eau: lirePourcentage(saisie.eau), base: lirePourcentage(saisie.base) };
    const erreur = erreurPourcentages(pourcentages);
    if (erreur) return { ok: false, message: `${libelle} : ${erreur}. Rien n'est enregistre.` };
    nouvelles.push([cle, libelle, pourcentages]);

    if (saisie.prix !== undefined) {
      if (!voirPrix) return { ok: false, message: "Cet utilisateur ne peut pas modifier les prix. Rien n'est enregistre." };
      const valeur = lireValeurUnitaire(saisie.prix);
      if (valeur !== null && Number.isNaN(valeur)) return { ok: false, message: `${libelle} : prix invalide. Rien n'est enregistre.` };
      nouveauxPrix.push({ cle, libelle, valeur });
    }
  }

  let reglages: { donnees: Record<string, unknown>; existe: boolean };
  try {
    reglages = await lireReglages();
  } catch (erreur) {
    return { ok: false, message: `Lecture impossible : ${erreur instanceof Error ? erreur.message : "erreur inconnue"}` };
  }

  const avantPrix = prix100DesReglages(reglages.donnees);
  const apresPrix = { ...avantPrix };
  const changementsPrix: string[] = [];
  const typesModifies = new Set<string>();
  for (const { cle, libelle, valeur } of nouveauxPrix) {
    if ((avantPrix[cle] ?? null) === valeur) continue;
    typesModifies.add(cle);
    if (valeur === null) delete apresPrix[cle];
    else apresPrix[cle] = valeur;
    changementsPrix.push(`${libelle} : prix 100 kg ${valeur ?? "-"} FCFA`);
  }

  const avant = pourcentagesDesReglages(reglages.donnees);
  const apres = new Map(avant);
  const changements: string[] = [];
  for (const [cle, libelle, pourcentages] of nouvelles) {
    const ancien = avant.get(cle) ?? { eau: null, base: null };
    if (ancien.eau === pourcentages.eau && ancien.base === pourcentages.base) continue;
    if (pourcentages.eau === null && pourcentages.base === null) apres.delete(cle);
    else apres.set(cle, pourcentages);
    typesModifies.add(cle);
    changements.push(`${libelle} : eau ${pourcentages.eau ?? "-"} %, base ${pourcentages.base ?? "-"} %`);
  }
  if (changements.length === 0 && changementsPrix.length === 0) return { ok: true, message: "Aucun changement." };

  // Seuls les reglages qui changent sont reecrits
  const donnees: Record<string, unknown> = { ...reglages.donnees };
  if (changements.length > 0) donnees[CLE_COMPOSITION] = Object.fromEntries(apres);
  if (changementsPrix.length > 0) donnees[CLE_PRIX_100KG] = apresPrix;
  const { error } = await supabaseServer
    .from(TABLE_REGLAGES)
    .upsert({ id: 1, donnees, updated_by: currentUser, updated_at: new Date().toISOString() }, { onConflict: "id" });
  if (error) return { ok: false, message: `Enregistrement impossible : ${error.message}` };

  await logAudit({
    utilisateur: currentUser,
    module: "Production",
    action: avant.size > 0 || Object.keys(avantPrix).length > 0 ? "modification" : "creation",
    cible: "Eau / Base / MP par type",
    resume: `${changements.length > 0 && changementsPrix.length > 0 ? "Pourcentages eau/base et prix 100 kg" : changements.length > 0 ? "Pourcentages eau/base" : "Prix 100 kg"} modifies - ${[...changements, ...changementsPrix].join(" ; ")}`.slice(0, 900),
    avant: { pourcentages: Object.fromEntries(avant), prix100: avantPrix },
    apres: { pourcentages: Object.fromEntries(apres), prix100: apresPrix },
  });

  revalidatePath("/production/rapport/eau-base-mp");
  return { ok: true, message: `Enregistre (${typesModifies.size} type${typesModifies.size > 1 ? "s" : ""}).` };
}

// Enregistre les cases envoyees (poids d'une piece et prix du kg de matiere pour le plastique, prix d'une piece pour le reste) ;
// une case videe efface la valeur. Les autres cases (et les autres reglages de la table) ne changent pas.
export async function enregistrerPoidsPrixAction(
  saisies: { cle: string; libelle: string; mesure: Mesure; valeur: string }[]
): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  const currentUser = await getCurrentStockUser();
  if (!(await canWritePageUser(currentUser, "productionRapportCompositionVrac"))) {
    return { ok: false, message: "Cet utilisateur ne peut pas modifier les poids et les prix." };
  }
  const voirPrix = await canVoirPrixUser(currentUser);

  const nouvelles: { cle: string; libelle: string; mesure: Mesure; valeur: number | null }[] = [];
  for (const saisie of Array.isArray(saisies) ? saisies : []) {
    const cle = String(saisie?.cle ?? "");
    if (!CLES_CONDITIONNEMENT.includes(cle)) return { ok: false, message: "Type d'article invalide." };
    const libelle = String(saisie?.libelle ?? cle).slice(0, 60);
    const mesure = mesuresDuType(cle).find((m) => m === saisie.mesure);
    if (!mesure) return { ok: false, message: "Case invalide." };
    if (mesure !== "poids" && !voirPrix) return { ok: false, message: "Cet utilisateur ne peut pas modifier les prix. Rien n'est enregistre." };
    const valeur = lireValeurUnitaire(saisie.valeur);
    if (valeur !== null && Number.isNaN(valeur)) return { ok: false, message: `${libelle} : nombre invalide. Rien n'est enregistre.` };
    nouvelles.push({ cle, libelle, mesure, valeur });
  }

  let reglages: { donnees: Record<string, unknown>; existe: boolean };
  try {
    reglages = await lireReglages();
  } catch (erreur) {
    return { ok: false, message: `Lecture impossible : ${erreur instanceof Error ? erreur.message : "erreur inconnue"}` };
  }

  const avant = poidsPrixDesReglages(reglages.donnees);
  const apres = { poids: { ...avant.poids }, prixKg: { ...avant.prixKg }, prix: { ...avant.prix } };
  const changements: string[] = [];
  for (const { cle, libelle, mesure, valeur } of nouvelles) {
    if ((avant[mesure][cle] ?? null) === valeur) continue;
    if (valeur === null) delete apres[mesure][cle];
    else apres[mesure][cle] = valeur;
    changements.push(`${libelle} : ${valeur ?? "-"} ${UNITES[mesure]}`);
  }
  if (changements.length === 0) return { ok: true, message: "Aucun changement." };

  const donnees = { ...reglages.donnees, [CLE_POIDS_PRIX]: apres };
  const { error } = await supabaseServer
    .from(TABLE_REGLAGES)
    .upsert({ id: 1, donnees, updated_by: currentUser, updated_at: new Date().toISOString() }, { onConflict: "id" });
  if (error) return { ok: false, message: `Enregistrement impossible : ${error.message}` };

  await logAudit({
    utilisateur: currentUser,
    module: "Production",
    action: "modification",
    cible: "Eau / Base / MP par type",
    resume: `Poids et prix du conditionnement modifies - ${changements.join(" ; ")}`.slice(0, 900),
    avant,
    apres,
  });

  revalidatePath("/production/rapport/eau-base-mp");
  return { ok: true, message: `Enregistre (${changements.length} case${changements.length > 1 ? "s" : ""}).` };
}

// Enregistre les prix d'1 kg de base et d'1 kg de MP tapes sur le resume ; une case videe efface le prix.
export async function enregistrerPrixBaseMpAction(
  saisies: { poste: PosteAuKg; valeur: string }[]
): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  const currentUser = await getCurrentStockUser();
  if (!(await canWritePageUser(currentUser, "productionRapportCompositionVrac")) || !(await canVoirPrixUser(currentUser))) {
    return { ok: false, message: "Cet utilisateur ne peut pas modifier les prix." };
  }

  const NOMS: Record<PosteAuKg, string> = { base: "Base", mp: "MP" };
  const nouvelles: { poste: PosteAuKg; valeur: number | null }[] = [];
  for (const saisie of Array.isArray(saisies) ? saisies : []) {
    const poste = (["base", "mp"] as const).find((p) => p === saisie?.poste);
    if (!poste) return { ok: false, message: "Case invalide." };
    const valeur = lireValeurUnitaire(saisie.valeur);
    if (valeur !== null && Number.isNaN(valeur)) return { ok: false, message: `${NOMS[poste]} : nombre invalide. Rien n'est enregistre.` };
    nouvelles.push({ poste, valeur });
  }

  let reglages: { donnees: Record<string, unknown>; existe: boolean };
  try {
    reglages = await lireReglages();
  } catch (erreur) {
    return { ok: false, message: `Lecture impossible : ${erreur instanceof Error ? erreur.message : "erreur inconnue"}` };
  }

  const avant = prixBaseMpDesReglages(reglages.donnees);
  const apres = { ...avant };
  const changements: string[] = [];
  for (const { poste, valeur } of nouvelles) {
    if (avant[poste] === valeur) continue;
    apres[poste] = valeur;
    changements.push(`${NOMS[poste]} : ${valeur ?? "-"} FCFA le kg`);
  }
  if (changements.length === 0) return { ok: true, message: "Aucun changement." };

  const donnees = { ...reglages.donnees, [CLE_PRIX_BASE_MP]: apres };
  const { error } = await supabaseServer
    .from(TABLE_REGLAGES)
    .upsert({ id: 1, donnees, updated_by: currentUser, updated_at: new Date().toISOString() }, { onConflict: "id" });
  if (error) return { ok: false, message: `Enregistrement impossible : ${error.message}` };

  await logAudit({
    utilisateur: currentUser,
    module: "Production",
    action: "modification",
    cible: "Eau / Base / MP par type",
    resume: `Prix au kg du resume modifies - ${changements.join(" ; ")}`,
    avant,
    apres,
  });

  revalidatePath("/production/rapport/eau-base-mp");
  return { ok: true, message: "Enregistre." };
}
