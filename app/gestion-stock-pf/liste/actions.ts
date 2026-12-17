"use server";

import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase-server";
import { canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { logAudit } from "@/lib/audit-log";
import { lireContenanceSaisie } from "@/lib/ecart-contenance";

// Remplit la contenance d'un article qui n'en a pas. Changer une contenance deja ecrite se fait sur la fiche de l'article.
export async function enregistrerContenanceAction(articleId: number, saisie: string): Promise<{ erreur: string | null }> {
  const utilisateur = await getCurrentStockUser();
  if (!(await canWritePageUser(utilisateur, "listeArticlesPf"))) {
    return { erreur: "Tu n'as pas le droit de modifier cette liste." };
  }

  const lue = lireContenanceSaisie(String(saisie ?? ""));
  if ("erreur" in lue) return { erreur: lue.erreur };

  const { data, error } = await supabaseServer
    .from("articles")
    .select("nom_article, contenance")
    .eq("id", articleId)
    .maybeSingle();
  if (error) return { erreur: error.message };
  const article = data as { nom_article: string; contenance: number | null } | null;
  if (!article) return { erreur: "Article introuvable." };
  if (Number(article.contenance) > 0) return { erreur: "Cet article a déjà une contenance : actualise la page." };

  const { error: erreurEcriture } = await supabaseServer.from("articles").update({ contenance: lue.valeur }).eq("id", articleId);
  if (erreurEcriture) return { erreur: erreurEcriture.message };

  await logAudit({
    utilisateur,
    module: "Articles",
    action: "modification",
    cible: article.nom_article,
    resume: `Contenance de ${article.nom_article} : ${String(lue.valeur).replace(".", ",")} (page Liste)`,
    avant: { id: articleId, contenance: article.contenance },
    apres: { id: articleId, contenance: lue.valeur },
  });

  revalidatePath("/gestion-stock-pf/liste");
  revalidatePath("/articles/produit-fini");
  return { erreur: null };
}
