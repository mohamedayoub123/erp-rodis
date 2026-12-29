// Les lectures de la liste des commandes.

import { supabaseServer } from "@/lib/supabase-server";
import { moisPlanifieDisponible } from "@/lib/mois-planifie-commande";
import { lireToutesLesLignes } from "@/lib/lire-toutes-les-lignes";
import type { CommandeListRow, CommandeLivree } from "./calcul";

// Une liste .in() trop longue echoue sans bruit : les numeros de commande partent par paquets de 500.
function parPaquets(ids: number[], taille = 500): number[][] {
  const paquets: number[][] = [];
  for (let debut = 0; debut < ids.length; debut += taille) paquets.push(ids.slice(debut, debut + taille));
  return paquets;
}

// Pour savoir sur quelles commandes montrer "Annuler dispatch" directement
// depuis la liste (sans devoir ouvrir chaque commande) - une commande est
// "dispatchee" des qu'elle a au moins une ligne fifo_resultats.
export async function fetchDispatchedCommandeIds(commandeIds: number[]): Promise<Set<number>> {
  const lectures = await Promise.all(
    parPaquets(commandeIds).map((paquet) =>
      lireToutesLesLignes<{ commande_id: number }>((from, to) =>
        supabaseServer
          .from("fifo_resultats")
          .select("commande_id")
          .in("commande_id", paquet)
          // Meme correctif d'ordre stable que sur la page detail (voir
          // fetchStockGroupsByArticle) - evite de sauter des lignes entre 2
          // pages sur une table active.
          .order("id", { ascending: true })
          .range(from, to)
      )
    )
  );

  return new Set(lectures.flatMap((lecture) => lecture.rows.map((row) => row.commande_id)));
}

// Toutes les lignes de commande pour ces commandes (pagine par 1000 -
// Supabase plafonne silencieusement une requete sans .range() a 1000
// lignes, ce qui faisait disparaitre Lignes/Total carton/Prix/Volume/Poids
// sur des commandes entieres des que le total de lignes depassait 1000).
export async function fetchAllCommandeLignes(
  commandeIds: number[]
): Promise<{ commande_id: number; article_id: number | null; quantite_demandee: number | null }[]> {
  const lectures = await Promise.all(
    parPaquets(commandeIds).map((paquet) =>
      lireToutesLesLignes<{ commande_id: number; article_id: number | null; quantite_demandee: number | null }>((from, to) =>
        supabaseServer
          .from("commande_lignes")
          .select("commande_id, article_id, quantite_demandee")
          .in("commande_id", paquet)
          .order("id", { ascending: true })
          .range(from, to)
      )
    )
  );

  return lectures.flatMap((lecture) => lecture.rows);
}

// TOUTES les commandes, filtrees par la recherche (proforma ou client) et par le statut.
// Le mois planifie (PDP) n'est lu que si sa colonne existe : sinon toute la lecture des commandes echouerait.
export async function lireCommandes(q: string, statut: string) {
  const avecMois = await moisPlanifieDisponible();
  const { rows, error } = await lireToutesLesLignes<CommandeListRow>((from, to) => {
    let query = supabaseServer
      .from("commandes")
      .select(`id, numero_proforma, client, statut, commentaire, mode_chargement, type_tc, created_at${avecMois ? ", mois_planifie" : ""}`)
      .order("id", { ascending: false });
    if (q) query = query.or(`numero_proforma.ilike.%${q}%,client.ilike.%${q}%`);
    if (statut) query = query.eq("statut", statut);
    return query.range(from, to);
  });
  return { data: rows, error };
}

// TOUTES les commandes livrees, filtrees par la recherche, avec leurs lignes et la quantite chargee :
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
