import { supabaseServer } from "@/lib/supabase-server";
import { logAudit } from "@/lib/audit-log";

// Quand le nom d'un article change, les tables qui en gardent une COPIE ECRITE (en plus de article_id) doivent suivre : sinon Programme par ligne,
// Suivi Production, Rapports, Historique Programme... continuent d'afficher l'ancien nom (et la recherche par produit ne retrouve plus rien).
// Le stock, les commandes, les Transfer Orders... lisent le nom de l'article par article_id : ils suivent tout seuls.
export const COPIES_DU_NOM_ARTICLE = [
  { table: "programme_lignes", libelle: "lignes de programme" },
  { table: "programme_dispatcher_lignes", libelle: "dispatcher en cours" },
  { table: "programme_dispatcher_history", libelle: "historique des PD" },
] as const;

export type ResultatRenommage = { erreur: string | null; lignes: Record<string, number> };

// A appeler APRES la mise a jour de l'article (a chaque enregistrement : si une fois n'a pas tout rattrape, la suivante finit le travail). Ne touche
// que les lignes de cet article (article_id) qui portent un autre nom que le nouveau ; sans ligne a changer, rien n'est ecrit ni journalise.
export async function propagerNomArticle(
  articleId: number,
  ancienNom: string | null,
  nouveauNom: string,
  utilisateur?: string | null
): Promise<ResultatRenommage> {
  const lignes: Record<string, number> = {};
  if (!articleId || !nouveauNom.trim()) return { erreur: null, lignes };

  for (const { table } of COPIES_DU_NOM_ARTICLE) {
    const { data, error } = await supabaseServer
      .from(table)
      .update({ produit: nouveauNom })
      .eq("article_id", articleId)
      .neq("produit", nouveauNom)
      .select("id");
    if (error) return { erreur: `${table} : ${error.message}`, lignes };
    lignes[table] = (data ?? []).length;
  }

  const total = Object.values(lignes).reduce((somme, n) => somme + n, 0);
  if (total > 0) {
    await logAudit({
      utilisateur,
      module: "Articles",
      action: "modification",
      cible: nouveauNom,
      resume:
        `Nom d'article ecrit partout : ${ancienNom && ancienNom !== nouveauNom ? `"${ancienNom}" devient ` : ""}"${nouveauNom}" sur ${total} ligne(s) : ` +
        COPIES_DU_NOM_ARTICLE.map(({ table, libelle }) => `${lignes[table] ?? 0} ${libelle}`).join(", "),
      avant: { articleId, nom: ancienNom },
      apres: { articleId, nom: nouveauNom, lignes },
    });
  }
  return { erreur: null, lignes };
}
