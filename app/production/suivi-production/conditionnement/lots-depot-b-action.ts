"use server";

import { canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { lireLotsVracDepotBPourArticle, type LotsVracDepotB } from "@/lib/lots-vrac-depot-b";

// Fiche "+" du Conditionnement : les lots de vrac qui ont du stock au Depot B pour le produit choisi, lus APRES le choix du produit.
export async function lireLotsDepotBAction(articleId: number): Promise<LotsVracDepotB> {
  try {
    const utilisateur = await getCurrentStockUser();
    if (!(await canWritePageUser(utilisateur, "productionSuiviProductionConditionnement"))) {
      return { ok: false, message: "Cet utilisateur ne peut pas creer de fiche." };
    }
    if (!Number.isInteger(articleId) || articleId <= 0) return { ok: false, message: "Choisis le produit dans la liste." };
    return await lireLotsVracDepotBPourArticle(articleId);
  } catch (erreur) {
    return { ok: false, message: erreur instanceof Error ? erreur.message : "Lecture du Depot B impossible." };
  }
}
