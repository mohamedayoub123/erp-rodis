// La creation d'un Transfer Order et son numero (sans controle de droits : a l'appelant).

import { supabaseServer } from "@/lib/supabase-server";
import { prochainNumero } from "@/lib/document-numbers";
import { dateSaisieValide, messageDateSaisie } from "@/lib/date-saisie";
import { type ArticleType, fetchLotsInDepot, totalAvailable } from "./stock-lots";

// TO1.2026, TO2.2026... est fige a la creation (colonne numero) - jamais
// recalcule au rang. Le numero vient d'un compteur permanent (voir
// lib/document-numbers.ts) : il ne redescend jamais, donc le numero d'un TO
// supprime n'est JAMAIS reattribue a un autre (avant : plus grand numero
// existant + 1, qui reprenait le numero du dernier TO supprime).
export async function nextTransferOrderNumero(dateJour: string): Promise<number> {
  const year = dateJour.slice(0, 4);
  const { data } = await supabaseServer
    .from("transfer_orders")
    .select("numero")
    .gte("date_jour", `${year}-01-01`)
    .lte("date_jour", `${year}-12-31`)
    .order("numero", { ascending: false })
    .limit(1)
    .maybeSingle();
  return prochainNumero("TO", Number(year), (data as { numero: number | null } | null)?.numero ?? 0);
}

// Coeur de la creation, sans permission ni redirect - reutilise par
// createTransferOrderAction (UI normale, verifie "depots") ET par tout appel
// interne qui a deja verifie sa propre permission ailleurs (ex: programme
// plastique, qui cree son stock ET son Transfer Order en une seule action
// sous la permission "productionPlastique" plutot que "depots"). La quantite
// demandee ne peut pas depasser ce qui existe reellement dans le depot
// source pour cet article - verifie ici, pas seulement cote client.
export async function createTransferOrder(params: {
  depotSourceId: number;
  depotDestinationId: number;
  dateJour: string;
  creePar: string | null;
  remarque?: string | null;
  lignes: { articleType: ArticleType; articleId: number; quantiteDemandee: number }[];
  // Seulement pour un TO qui reproduit un TO deja existant ailleurs (depuis une photo) : il est cree
  // meme si le stock du depot source est insuffisant (l'approbation repartit seulement ce qui est disponible).
  sansControleStock?: boolean;
}): Promise<number> {
  const { depotSourceId, depotDestinationId, dateJour, creePar, remarque, lignes, sansControleStock } = params;

  if (!depotSourceId) {
    throw new Error("Choisis le depot source.");
  }
  if (!depotDestinationId) {
    throw new Error("Choisis le depot destination.");
  }
  if (depotSourceId === depotDestinationId) {
    throw new Error("Le depot destination doit etre different du depot source.");
  }
  // La date passe ensuite sur les mouvements de stock : refusee avant de prendre un numero
  if (!dateSaisieValide(dateJour)) {
    throw new Error(messageDateSaisie());
  }

  const lignesValides = lignes.filter((ligne) => ligne.articleId > 0 && ligne.quantiteDemandee > 0);

  if (lignesValides.length === 0) {
    throw new Error("Ajoute au moins un article avec une quantite.");
  }

  // Les lignes sont verifiees en parallele (une par une, un Transfer Order de 20 articles
  // prenait tres longtemps) ; l'erreur renvoyee reste celle de la premiere ligne en defaut.
  const lotsParLigne = sansControleStock
    ? []
    : await Promise.all(
        lignesValides.map((ligne) => fetchLotsInDepot(ligne.articleType, ligne.articleId, depotSourceId))
      );
  for (const [index, ligne] of lignesValides.entries()) {
    if (sansControleStock) break;
    const disponible = totalAvailable(lotsParLigne[index]);
    if (ligne.quantiteDemandee > disponible + 1e-6) {
      throw new Error(
        `Stock insuffisant dans le depot source pour un des articles - disponible : ${disponible.toLocaleString("fr-FR", { maximumFractionDigits: 6 })}.`
      );
    }
  }

  const { data: transferOrder, error: transferOrderError } = await supabaseServer
    .from("transfer_orders")
    .insert({
      depot_source_id: depotSourceId,
      depot_destination_id: depotDestinationId,
      date_jour: dateJour,
      cree_par: creePar,
      numero: await nextTransferOrderNumero(dateJour),
      remarque: remarque || null,
    })
    .select("id")
    .single();

  if (transferOrderError) {
    throw new Error(transferOrderError.message);
  }

  const transferOrderId = (transferOrder as { id: number }).id;

  const { error: lignesError } = await supabaseServer.from("transfer_order_lignes").insert(
    lignesValides.map((ligne) => ({
      transfer_order_id: transferOrderId,
      article_type: ligne.articleType,
      article_id: ligne.articleId,
      quantite_demandee: ligne.quantiteDemandee,
    }))
  );

  if (lignesError) {
    throw new Error(lignesError.message);
  }

  return transferOrderId;
}
