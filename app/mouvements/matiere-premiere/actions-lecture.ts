"use server";

// Ce que les ecrans demandent pendant la saisie.

import { type RotationArticleMp, type LigneMouvementMp, calculerRotationArticleMp } from "@/lib/rotation-mp-article";
import { getCurrentStockUser } from "@/lib/stock-auth";
import { peutVoirEcransMouvementsMp } from "./droits";
import { lirePagesAvecLimite } from "@/lib/lecteur-valide";
import { supabaseServer } from "@/lib/supabase-server";
import { type LotBalanceRow, lireSoldesLotsMp } from "@/lib/lot-balances-mp";

// Rotation d'un article (par mois et par an) pour la carte affichee sous le champ Article des ecrans Entree et
// Sortie. Lit seulement les mouvements de CET article (quelques lignes a quelques milliers), jamais toute la table.
export async function lireRotationArticleMpAction(
  articleId: number
): Promise<{ ok: true; rotation: RotationArticleMp } | { ok: false; message: string }> {
  const currentUser = await getCurrentStockUser();
  if (!(await peutVoirEcransMouvementsMp(currentUser, ["entree", "sortie", "sortieAdmin"]))) {
    return { ok: false, message: "Acces refuse." };
  }
  if (!Number.isInteger(articleId) || articleId <= 0) {
    return { ok: false, message: "Article invalide." };
  }

  try {
    const lignes = await lirePagesAvecLimite<LigneMouvementMp>(
      () =>
        supabaseServer
          .from("lots_stock_matiere_premiere")
          .select("id", { count: "exact", head: true })
          .eq("article_id", articleId),
      (debut, fin) =>
        supabaseServer
          .from("lots_stock_matiere_premiere")
          .select("qte_entree, qte_sortie, date_jour")
          .eq("article_id", articleId)
          .order("id", { ascending: true })
          .range(debut, fin) as unknown as PromiseLike<{
          data: LigneMouvementMp[] | null;
          error: { message: string } | null;
        }>
    );
    return { ok: true, rotation: calculerRotationArticleMp(lignes, new Date().toISOString().slice(0, 10)) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Rotation indisponible." };
  }
}

// Soldes par article + lot pour la Sortie normale, charges APRES l'affichage de la page (avant, la page attendait
// ce calcul avant de s'ouvrir). Voir lib/lot-balances-mp.ts : relus seulement si le stock a change.
export async function chargerLotsSortieMpAction(): Promise<
  { ok: true; lots: LotBalanceRow[] } | { ok: false; message: string }
> {
  const currentUser = await getCurrentStockUser();
  if (!(await peutVoirEcransMouvementsMp(currentUser, ["sortie"]))) {
    return { ok: false, message: "Acces refuse." };
  }
  try {
    return { ok: true, lots: await lireSoldesLotsMp() };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Lots indisponibles." };
  }
}
