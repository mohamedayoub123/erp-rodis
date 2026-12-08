"use server";

import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase-server";
import { canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { logAudit } from "@/lib/audit-log";
import { erreurPourcentages, lirePourcentage, type Pourcentages } from "@/lib/composition-vrac";
import { CLE_COMPOSITION, TABLE_REGLAGES, lireReglages, pourcentagesDesReglages } from "@/lib/composition-vrac-donnees";

// Enregistre les % eau / % base des types envoyes. Les types non envoyes (et les autres reglages de la table) ne changent pas.
// Renvoie un message lisible au lieu de lever une exception : en production Next.js masque le texte des exceptions.
export async function enregistrerPourcentagesVracAction(
  saisies: { cle: string; libelle: string; eau: string; base: string }[]
): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  const currentUser = await getCurrentStockUser();
  if (!(await canWritePageUser(currentUser, "productionRapportCompositionVrac"))) {
    return { ok: false, message: "Cet utilisateur ne peut pas modifier les pourcentages." };
  }

  const nouvelles: [string, string, Pourcentages][] = [];
  for (const saisie of Array.isArray(saisies) ? saisies : []) {
    const cle = String(saisie?.cle ?? "");
    const libelle = String(saisie?.libelle ?? cle).slice(0, 60);
    if (!/^[a-z0-9_]{1,60}$/.test(cle)) return { ok: false, message: "Type de produit invalide." };
    const pourcentages = { eau: lirePourcentage(saisie.eau), base: lirePourcentage(saisie.base) };
    const erreur = erreurPourcentages(pourcentages);
    if (erreur) return { ok: false, message: `${libelle} : ${erreur}. Rien n'est enregistre.` };
    nouvelles.push([cle, libelle, pourcentages]);
  }

  let reglages: { donnees: Record<string, unknown>; existe: boolean };
  try {
    reglages = await lireReglages();
  } catch (erreur) {
    return { ok: false, message: `Lecture impossible : ${erreur instanceof Error ? erreur.message : "erreur inconnue"}` };
  }

  const avant = pourcentagesDesReglages(reglages.donnees);
  const apres = new Map(avant);
  const changements: string[] = [];
  for (const [cle, libelle, pourcentages] of nouvelles) {
    const ancien = avant.get(cle) ?? { eau: null, base: null };
    if (ancien.eau === pourcentages.eau && ancien.base === pourcentages.base) continue;
    if (pourcentages.eau === null && pourcentages.base === null) apres.delete(cle);
    else apres.set(cle, pourcentages);
    changements.push(`${libelle} : eau ${pourcentages.eau ?? "-"} %, base ${pourcentages.base ?? "-"} %`);
  }
  if (changements.length === 0) return { ok: true, message: "Aucun changement." };

  const donnees = { ...reglages.donnees, [CLE_COMPOSITION]: Object.fromEntries(apres) };
  const { error } = await supabaseServer
    .from(TABLE_REGLAGES)
    .upsert({ id: 1, donnees, updated_by: currentUser, updated_at: new Date().toISOString() }, { onConflict: "id" });
  if (error) return { ok: false, message: `Enregistrement impossible : ${error.message}` };

  await logAudit({
    utilisateur: currentUser,
    module: "Production",
    action: avant.size > 0 ? "modification" : "creation",
    cible: "Eau / Base / MP par type",
    resume: `Pourcentages eau/base modifies - ${changements.join(" ; ")}`.slice(0, 900),
    avant: Object.fromEntries(avant),
    apres: Object.fromEntries(apres),
  });

  revalidatePath("/production/rapport/eau-base-mp");
  return { ok: true, message: `Enregistre (${changements.length} type${changements.length > 1 ? "s" : ""}).` };
}
