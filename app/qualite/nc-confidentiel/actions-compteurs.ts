"use server";

// Les compteurs de numeros NC.

import { redirect } from "next/navigation";
import { getCurrentStockUser, canWritePageUser, canDeletePageUser } from "@/lib/stock-auth";
import { NUMERO_PATTERN } from "./numeros";
import { supabaseServer } from "@/lib/supabase-server";
import { revalidatePath } from "next/cache";

const COMPTEURS_TABLE = "qualite_numero_compteurs";

// Meme regle que partout ailleurs dans l'app (formulaire natif <form
// action>, jamais de catch cote client possible) : un throw depuis une
// Server Action voit son message efface en production par Next.js (page
// d'erreur generique). Capture ici et redirige avec le vrai message en
// avertissement (ex: numero mal formate) plutot que de laisser planter.
async function withAvertissementRedirectCompteurs(action: () => Promise<void>) {
  try {
    await action();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erreur pendant l'operation.";
    redirect(`/qualite/nc-confidentiel/compteurs?avertissement=${encodeURIComponent(message)}`);
  }
}

// Reglage manuel du compteur par (Audit, Annee) - demande explicite : "dans
// le numero il faut que je ecrit tout, pas seulement le nombre". On tape le
// numero COMPLET tel qu'il a ete utilise (ex: "AI-1-2026-NC-033" ou
// "AI.1.2026.1") - jamais un simple chiffre a calculer soi-meme - et le
// "prochain numero" (sequence+1) en est deduit automatiquement, meme motif
// que synchroniserCompteursDepuisNumeros plus haut. Sert a corriger/
// redemarrer le compteur ; le numero du tableau NC reste toujours saisi/
// corrige a la main comme avant, jamais rempli depuis ce compteur.
export async function upsertNumeroCompteurAction(formData: FormData): Promise<void> {
  await withAvertissementRedirectCompteurs(async () => {
    const currentUser = await getCurrentStockUser();
    if (!(await canWritePageUser(currentUser, "qualiteNcConfidentiel"))) {
      throw new Error("Cet utilisateur ne peut pas modifier les compteurs.");
    }

    const audit = String(formData.get("audit") || "").trim();
    const annee = Number(formData.get("annee") || "0");
    const numero = String(formData.get("numero") || "").trim();

    if (!audit || !Number.isFinite(annee) || annee <= 0 || !numero) {
      throw new Error("Audit, annee et numero sont obligatoires.");
    }

    const match = numero.match(NUMERO_PATTERN);
    if (!match) {
      throw new Error(
        `Numero "${numero}" non reconnu - format attendu : AI-1-2026-NC-033 ou AI.1.2026.1.`
      );
    }
    const sequence = Number(match[3]);

    const { error } = await supabaseServer
      .from(COMPTEURS_TABLE)
      .upsert(
        { audit, annee, prochain_numero: sequence + 1, updated_at: new Date().toISOString() },
        { onConflict: "audit,annee" }
      );

    if (error) {
      throw new Error(error.message);
    }

    revalidatePath("/qualite/nc-confidentiel/compteurs");
  });
}

export async function deleteNumeroCompteurAction(formData: FormData): Promise<void> {
  const currentUser = await getCurrentStockUser();
  if (!(await canDeletePageUser(currentUser, "qualiteNcConfidentiel"))) {
    throw new Error("Cet utilisateur ne peut pas supprimer ce compteur.");
  }

  const audit = String(formData.get("audit") || "").trim();
  const annee = Number(formData.get("annee") || "0");
  if (!audit || !Number.isFinite(annee)) {
    throw new Error("Compteur invalide.");
  }

  const { error } = await supabaseServer.from(COMPTEURS_TABLE).delete().eq("audit", audit).eq("annee", annee);
  if (error) {
    throw new Error(error.message);
  }

  revalidatePath("/qualite/nc-confidentiel/compteurs");
}
