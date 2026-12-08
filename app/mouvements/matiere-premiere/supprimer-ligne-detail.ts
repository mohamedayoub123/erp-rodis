// Retirer une ligne d'un mouvement, et revenir a la liste quand il n'en reste plus.

import { supabaseServer } from "@/lib/supabase-server";
import { logAudit } from "@/lib/audit-log";
import { getCurrentStockUser } from "@/lib/stock-auth";
import { supprimerEcriturePourSource } from "@/lib/comptabilite";
import { revalidateMouvementsMpPages } from "./droits";
import { redirect } from "next/navigation";

// Supprime une ligne de detail puis, si c'etait la derniere ligne de son
// mouvement (groupe), renvoie vers la liste au lieu de laisser la page
// detail se rafraichir sur un groupe qui n'existe plus plus (notFound()).
export async function deleteMpDetailLineAndRedirectIfEmpty(lotId: number) {
  const { data: lotRow } = await supabaseServer
    .from("lots_stock_matiere_premiere")
    .select("*, articles_matiere_premiere(nom_article)")
    .eq("id", lotId)
    .maybeSingle();

  const groupeId = (lotRow as { mouvement_groupe_id: number | null } | null)?.mouvement_groupe_id ?? null;

  const { error } = await supabaseServer.rpc("stock_mp_delete_lot", { p_lot_id: lotId });

  if (error) {
    throw new Error(error.message);
  }

  if (lotRow) {
    const row = lotRow as {
      numero_lot: string | null;
      code_normalise: string | null;
      qte_entree: number;
      qte_sortie: number;
      articles_matiere_premiere: { nom_article: string } | { nom_article: string }[] | null;
    };
    const articleRelation = row.articles_matiere_premiere;
    const nomArticle = Array.isArray(articleRelation) ? articleRelation[0]?.nom_article : articleRelation?.nom_article;
    const code = row.numero_lot || row.code_normalise || `#${lotId}`;
    const { articles_matiere_premiere: _rel, ...lotSnapshot } = row;
    await logAudit({
      utilisateur: await getCurrentStockUser(),
      module: "StockMP",
      action: "suppression",
      cible: code,
      resume: `Lot MP ${code}${nomArticle ? ` (${nomArticle})` : ""} supprime du stock (${row.qte_entree > 0 ? "entree" : "sortie"})`,
      avant: { lots: [lotSnapshot] },
    });
  }

  // Sans ca, l'ecriture "Achat MP" (601000/401000) de ce lot restait dans le
  // Journal apres suppression de sa source - meme bug deja corrige pour
  // Stock PF (voir lib/lot-stock-delete.ts) et Commandes. mp_achat/
  // mp_stock_entree sont toujours indexees par l'id du lot lui-meme
  // (jamais un mouvement_groupe_id) - pas besoin de verifier source_import,
  // supprimer une source_id qui n'a jamais eu d'ecriture ne fait juste rien.
  await supprimerEcriturePourSource("mp_achat", String(lotId));
  await supprimerEcriturePourSource("mp_stock_entree", String(lotId));

  revalidateMouvementsMpPages();

  if (groupeId) {
    const { count } = await supabaseServer
      .from("lots_stock_matiere_premiere")
      .select("id", { count: "exact", head: true })
      .eq("mouvement_groupe_id", groupeId);

    if (!count) {
      redirect("/mouvements/matiere-premiere");
    }
  }
}
