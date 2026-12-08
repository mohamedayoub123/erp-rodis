// Attention : appele a l'affichage de la liste des commandes, et ECRIT en base.

import { supabaseServer } from "@/lib/supabase-server";
import { creerEcritureVente } from "@/lib/ecriture-vente";
import type { CommandeListRow } from "./calcul";

export async function guerirEcrituresVente(commandeListRows: CommandeListRow[], currentStockUser: string | null) {
  // Auto-guerison silencieuse - aucun bouton, aucune page a part : parmi les
  // commandes LIVREE affichees ici, celles qui ont deja un resultat FIFO
  // (donc une vraie sortie de stock) mais aucune ecriture Vente recreent la
  // leur toutes seules a chaque chargement de cette liste. Couvre le cas ou
  // meme les 3 tentatives de deliverCommandeAction ont echoue - la commande
  // ne reste jamais durablement sans ecriture tant que quelqu'un revoit
  // cette liste.
  const livreeIds = commandeListRows.filter((c) => (c.statut || "").toUpperCase() === "LIVREE").map((c) => c.id);
  if (livreeIds.length > 0) {
    const [{ data: fifoPresenceData }, { data: ecrituresExistantesData }] = await Promise.all([
      supabaseServer.from("fifo_resultats").select("commande_id").in("commande_id", livreeIds),
      supabaseServer
        .from("ecritures_comptables")
        .select("source_id")
        .eq("source_type", "commande_vente")
        .in("source_id", livreeIds.map(String)),
    ]);
    const aVraimentLivre = new Set(
      ((fifoPresenceData ?? []) as { commande_id: number | null }[]).map((r) => r.commande_id).filter(Boolean)
    );
    const dejaFacture = new Set(((ecrituresExistantesData ?? []) as { source_id: string }[]).map((r) => r.source_id));
    // Plafonne a 5 par chargement, et {recalculerCoutVente: false} - meme
    // raison que le recalcul de prix (voir prix-vente/actions.ts) : cette
    // liste a besoin de l'ecriture Vente pour etre coherente, jamais du
    // Cout de vente (FEFO+recette, invisible ici) qui rendrait cette page
    // lente pour rien pour un cas rare. Le Cout de vente de ces commandes
    // se remplira au prochain passage par un chemin qui en a vraiment
    // besoin (nouvelle livraison, Reconstituer l'historique en direct).
    const aGuerir = livreeIds.filter((id) => aVraimentLivre.has(id) && !dejaFacture.has(String(id))).slice(0, 5);
    if (aGuerir.length > 0) {
      await Promise.all(
        aGuerir.map((id) =>
          creerEcritureVente(id, currentStockUser, { recalculerCoutVente: false }).catch((err) =>
            console.error(`Auto-guerison vente echouee (${id}):`, err)
          )
        )
      );
    }
  }
}
