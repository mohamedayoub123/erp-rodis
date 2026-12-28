// Les lectures de la liste des commandes.

import { supabaseServer } from "@/lib/supabase-server";
import { moisPlanifieDisponible } from "@/lib/mois-planifie-commande";
import { lireToutesLesLignes } from "@/lib/lire-toutes-les-lignes";
import type { CommandeListRow, CommandeLivree } from "./calcul";

// Pour savoir sur quelles commandes montrer "Annuler dispatch" directement
// depuis la liste (sans devoir ouvrir chaque commande) - une commande est
// "dispatchee" des qu'elle a au moins une ligne fifo_resultats.
export async function fetchDispatchedCommandeIds(commandeIds: number[]): Promise<Set<number>> {
  const dispatched = new Set<number>();
  if (commandeIds.length === 0) return dispatched;

  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("fifo_resultats")
      .select("commande_id")
      .in("commande_id", commandeIds)
      // Meme correctif d'ordre stable que sur la page detail (voir
      // fetchStockGroupsByArticle) - evite de sauter des lignes entre 2
      // pages sur une table active.
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) break;

    const chunk = (data as { commande_id: number }[] | null) ?? [];
    for (const row of chunk) dispatched.add(row.commande_id);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return dispatched;
}

// Toutes les lignes de commande pour ces commandes (pagine par 1000 -
// Supabase plafonne silencieusement une requete sans .range() a 1000
// lignes, ce qui faisait disparaitre Lignes/Total carton/Prix/Volume/Poids
// sur des commandes entieres des que le total de lignes depassait 1000).
export async function fetchAllCommandeLignes(
  commandeIds: number[]
): Promise<{ commande_id: number; article_id: number | null; quantite_demandee: number | null }[]> {
  const rows: { commande_id: number; article_id: number | null; quantite_demandee: number | null }[] = [];
  if (commandeIds.length === 0) return rows;

  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("commande_lignes")
      .select("commande_id, article_id, quantite_demandee")
      .in("commande_id", commandeIds)
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) break;

    const chunk =
      (data as { commande_id: number; article_id: number | null; quantite_demandee: number | null }[] | null) ?? [];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

// Les 300 dernieres commandes, filtrees par la recherche (proforma ou client) et par le statut.
// Le mois planifie (PDP) n'est lu que si sa colonne existe : sinon toute la lecture des commandes echouerait.
export async function lireCommandes(q: string, statut: string) {
  const avecMois = await moisPlanifieDisponible();
  let commandesQuery = supabaseServer
    .from("commandes")
    .select(`id, numero_proforma, client, statut, commentaire, mode_chargement, type_tc, created_at${avecMois ? ", mois_planifie" : ""}`)
    .order("id", { ascending: false });

  if (q) {
    commandesQuery = commandesQuery.or(`numero_proforma.ilike.%${q}%,client.ilike.%${q}%`);
  }

  if (statut) {
    commandesQuery = commandesQuery.eq("statut", statut);
  }

  const { data, error } = await commandesQuery.limit(300);
  return { data: data as unknown as CommandeListRow[] | null, error };
}

// TOUTES les commandes livrees (pas seulement les 300 dernieres), filtrees par la recherche, avec leurs lignes et la quantite chargee :
// pour le filtre "mois de livraison" et le total des livraisons.
export async function lireCommandesLivrees(q: string) {
  const avecMois = await moisPlanifieDisponible();
  return lireToutesLesLignes<CommandeLivree>((from, to) => {
    let query = supabaseServer
      .from("commandes")
      .select(
        `id, numero_proforma, client, statut, commentaire, mode_chargement, type_tc, created_at${
          avecMois ? ", mois_planifie" : ""
        }, commande_lignes(article_id, quantite_demandee), fifo_resultats(quantite_chargee)`
      )
      .eq("statut", "LIVREE")
      .order("id", { ascending: false });
    if (q) query = query.or(`numero_proforma.ilike.%${q}%,client.ilike.%${q}%`);
    return query.range(from, to);
  });
}

export async function lirePrixVente(articleIds: number[]) {
  const { data } =
    articleIds.length > 0
      ? await supabaseServer.from("articles").select("id, prix_vente").in("id", articleIds)
      : { data: [] as { id: number; prix_vente: number | null }[] };

  return new Map(((data ?? []) as { id: number; prix_vente: number | null }[]).map((a) => [a.id, a.prix_vente]));
}
