// Ce qu'une reception a cree (stock, ecritures) quand on la supprime.

import { supabaseServer } from "@/lib/supabase-server";

// Sources d'ecritures comptables generees par une Reception (voir plus bas,
// createReceptionMpAction) - reprises ici pour effacer les ecritures liees
// quand la reception qui les a creees est elle-meme supprimee.
const SOURCES_ECRITURE_RECEPTION_MP = ["mp_achat", "mp_stock_entree"];

export type ImportEvenementForCleanup = {
  id: number;
  bc_ligne_id: number;
  lot_stock_id: number | null;
};

// Supprime le stock credite par des evenements d'import (ceux issus d'une
// Reception) et remet leurs lignes de commande a "Stand" - a appeler AVANT
// de supprimer les evenements/lignes eux-memes, sinon le stock reste
// credite alors que la reception qui l'a cree n'existe plus.
export async function releaseStockForImportEvenements(rows: ImportEvenementForCleanup[]) {
  const lotIds = rows.map((row) => row.lot_stock_id).filter((id): id is number => id !== null);
  const ligneIds = [...new Set(rows.filter((row) => row.lot_stock_id !== null).map((row) => row.bc_ligne_id))];

  if (lotIds.length > 0) {
    // Efface les ecritures comptables generees par la Reception (Achat/
    // Fournisseur + Stock MP/Variation de stock) AVANT de supprimer le lot,
    // sinon elles restent orphelines en comptabilite alors que le stock/
    // l'import qui les a creees n'existe plus. Comme a la creation, jamais
    // bloquant pour la vraie suppression de stock si ca echoue.
    try {
      const { error: ecritureError } = await supabaseServer
        .from("ecritures_comptables")
        .delete()
        .in("source_type", SOURCES_ECRITURE_RECEPTION_MP)
        .in("source_id", lotIds.map(String));
      if (ecritureError) throw new Error(ecritureError.message);
    } catch (comptaError) {
      console.error("Suppression ecriture comptable reception MP echouee:", comptaError);
    }

    const { error } = await supabaseServer.from("lots_stock_matiere_premiere").delete().in("id", lotIds);
    if (error) throw new Error(error.message);
  }

  if (ligneIds.length > 0) {
    const { error } = await supabaseServer
      .from("bons_commande_matiere_premiere")
      .update({ statut: "Stand" })
      .in("id", ligneIds)
      .eq("statut", "Receptionne");
    if (error) throw new Error(error.message);
  }
}
