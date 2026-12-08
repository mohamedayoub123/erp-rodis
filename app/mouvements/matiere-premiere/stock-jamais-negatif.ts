// Un lot ne doit jamais passer sous zero apres une correction.

import { supabaseServer } from "@/lib/supabase-server";

// Contrairement a la creation (stock_mp_record_sortie_batch verrouille et
// verifie le solde disponible avant d'inserer), ces deux actions de
// modification ecrivaient qte_entree/qte_sortie directement sans aucun
// controle - baisser une entree deja consommee ailleurs, ou augmenter une
// sortie au-dela du disponible, pouvait rendre le solde du lot negatif.
// Meilleur effort seulement (pas de verrou entre la lecture et l'ecriture,
// contrairement a la RPC de creation) - suffisant pour bloquer l'erreur de
// saisie ordinaire, pas concu pour resister a deux modifications strictement
// simultanees sur le meme lot.
export async function assertLotBalanceStaysNonNegative(
  lotId: number,
  nextQteEntree: number,
  nextQteSortie: number
) {
  const { data: currentRow, error: currentRowError } = await supabaseServer
    .from("lots_stock_matiere_premiere")
    .select("article_id, numero_lot, code_normalise, qte_entree, qte_sortie")
    .eq("id", lotId)
    .maybeSingle();

  if (currentRowError) {
    throw new Error(currentRowError.message);
  }

  if (!currentRow) {
    throw new Error("Ligne stock matiere premiere invalide.");
  }

  const row = currentRow as {
    article_id: number | null;
    numero_lot: string | null;
    code_normalise: string | null;
    qte_entree: number;
    qte_sortie: number;
  };

  const codeKey = (row.code_normalise || row.numero_lot || "").trim().toUpperCase();

  if (!row.article_id || !codeKey) {
    return;
  }

  const { data: groupRows, error: groupError } = await supabaseServer
    .from("lots_stock_matiere_premiere")
    .select("qte_entree, qte_sortie, numero_lot, code_normalise")
    .eq("article_id", row.article_id);

  if (groupError) {
    throw new Error(groupError.message);
  }

  const currentBalance = ((groupRows ?? []) as { qte_entree: number; qte_sortie: number; numero_lot: string | null; code_normalise: string | null }[])
    .filter((line) => (line.code_normalise || line.numero_lot || "").trim().toUpperCase() === codeKey)
    .reduce((sum, line) => sum + Number(line.qte_entree ?? 0) - Number(line.qte_sortie ?? 0), 0);

  const oldRowNet = Number(row.qte_entree ?? 0) - Number(row.qte_sortie ?? 0);
  const newRowNet = nextQteEntree - nextQteSortie;
  const nextBalance = currentBalance - oldRowNet + newRowNet;

  // Bug reel signale : un lot deja negatif au depart (vieille donnee, sans
  // rapport avec CETTE modification) bloquait ensuite TOUTE modification -
  // meme renommer le numero de lot ou corriger une note, sans toucher a la
  // quantite (newRowNet === oldRowNet, donc nextBalance === currentBalance,
  // deja negatif avant meme cette saisie) - page d'erreur generique des le
  // moindre "Enregistrer" sur un lot deja en souffrance, plus aucun moyen de
  // le corriger. Ne bloque desormais que si CETTE modification aggrave
  // reellement le solde (newRowNet < oldRowNet) et le fait passer/rester
  // negatif - un lot deja negatif reste editable tant qu'on ne l'aggrave pas.
  if (newRowNet < oldRowNet && nextBalance < 0) {
    throw new Error(
      `Cette modification rendrait le stock du lot negatif (solde actuel disponible ailleurs sur ce lot : ${currentBalance - oldRowNet}).`
    );
  }
}
