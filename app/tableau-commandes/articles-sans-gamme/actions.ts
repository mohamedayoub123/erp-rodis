"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase-server";
import { canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { lireToutesLesLignes } from "@/lib/lire-toutes-les-lignes";
import { nomDeGamme } from "../family-lib";

export async function reassignArticlesGammeAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  // "tableauCommandes" est une page en lecture seule (hasWrite: false dans
  // page-registry.ts) - modifier la gamme d'un article est une edition de
  // fiche produit, donc on reutilise le droit d'ecriture "produit" (meme
  // permission que la page /produit/[type]/[id]) plutot que d'en creer un
  // nouveau juste pour cet outil.
  if (!(await canWritePageUser(currentUser, "produit"))) {
    throw new Error("Cet utilisateur ne peut pas modifier les gammes.");
  }

  const articleIds = formData
    .getAll("article_id")
    .map((value) => Number(value))
    .filter((id) => id > 0);

  const nouvelleGamme = String(formData.get("nouvelle_gamme") || "").trim();
  const gammeExistante = String(formData.get("gamme_existante") || "").trim();
  const saisie = nouvelleGamme || gammeExistante;

  if (articleIds.length === 0) {
    throw new Error("Choisis au moins un article.");
  }
  if (!saisie) {
    throw new Error("Choisis une gamme existante ou tape le nom d'une nouvelle gamme.");
  }

  const gammes = await lireToutesLesLignes<{ gamme: string | null; nom_article: string | null; nature: string | null }>((from, to) =>
    supabaseServer.from("articles").select("gamme, nom_article, nature").neq("nature", "vrac").order("id").range(from, to)
  );
  if (gammes.error) {
    throw new Error(gammes.error.message);
  }
  const targetGamme = nomDeGamme(saisie, gammes.rows);

  const { error } = await supabaseServer.from("articles").update({ gamme: targetGamme }).in("id", articleIds);

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath("/tableau-commandes");
  revalidatePath("/tableau-commandes/articles-sans-gamme");

  // Retour sur la meme vue, avec un message qui dit ou les articles sont passes
  const retour = new URLSearchParams({ range: String(articleIds.length), dans: targetGamme });
  const familleAffichee = String(formData.get("famille_affichee") || "").trim();
  if (familleAffichee) retour.set("famille", familleAffichee);
  redirect(`/tableau-commandes/articles-sans-gamme?${retour.toString()}`);
}
