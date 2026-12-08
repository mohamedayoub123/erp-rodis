import { supabaseServer } from "@/lib/supabase-server";
import { lireToutesLesLignes } from "@/lib/lire-toutes-les-lignes";
import {
  deduireDemande,
  lignesDormantes,
  regrouperLots,
  type DemandeRow,
  type DormantRow,
  type RawLotRow,
} from "@/lib/stock-dormant";

// Lecture de la base pour le stock dormant des produits finis (aucune ecriture).

type LignesDormantes = { rows: DormantRow[]; error: { message: string } | null };

function lireLots() {
  return lireToutesLesLignes<RawLotRow>((from, to) =>
    supabaseServer
      .from("lots_stock")
      .select(
        "id, article_id, numero_lot, code_normalise, date_fabrication, qte_entree, qte_sortie, articles!inner(nom_article, type_article, marque, gamme)"
      )
      .range(from, to)
  );
}

// La demande brute de commande_lignes (quantite_demandee), pas seulement
// fifo_resultats : meme si "Despatcher" n'a jamais ete clique pour une
// commande, elle a deja besoin de cette quantite.
function lireDemandeNonLivree() {
  return lireToutesLesLignes<DemandeRow>((from, to) =>
    supabaseServer
      .from("commande_lignes")
      .select("article_id, quantite_demandee, commandes!inner(statut)")
      .neq("commandes.statut", "LIVREE")
      .range(from, to)
  );
}

export async function fetchDormantRows(): Promise<LignesDormantes> {
  const { rows: lots, error } = await lireLots();
  if (error) return { rows: [], error };

  return { rows: lignesDormantes(regrouperLots(lots), new Date()), error: null };
}

// "Sans commande" = le stock dormant de /stock-dormant, MOINS ce qui est
// deja reserve par une commande pas encore livree (stand, en cours,
// bl transforme...). Une commande LIVREE est deja physiquement sortie du
// stock (sorties deja dans lots_stock), donc elle ne doit plus rien retirer.
export async function fetchDormantSansCommandeRows(): Promise<LignesDormantes> {
  const { rows: lots, error } = await lireLots();
  if (error) return { rows: [], error };

  const demande = await lireDemandeNonLivree();
  if (demande.error) return { rows: [], error: demande.error };

  const groupes = regrouperLots(lots);
  deduireDemande(groupes, demande.rows);

  return { rows: lignesDormantes(groupes, new Date()), error: null };
}
