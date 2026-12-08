// L'ecriture comptable d'un achat de matiere premiere, recalculee depuis ses receptions.

import { supabaseServer } from "@/lib/supabase-server";
import {
  supprimerEcriturePourSource,
  resoudreOuCreerFournisseur,
  creerEcriture,
  COMPTE_ACHAT_MP,
  COMPTE_FOURNISSEURS,
  COMPTE_STOCK_MP,
  COMPTE_VARIATION_STOCK_MP,
} from "@/lib/comptabilite";
import { convertirEnFcfa } from "@/lib/prix-devise";

// Recalcule (efface + recree si un prix est connu) les 2 ecritures d'une
// reception MP (Achat/Fournisseur + Stock MP/Variation de stock) a partir de
// ce qui est REELLEMENT enregistre sur ce lot - jamais un montant devine si
// le prix n'est pas connu. Rejouable a l'identique depuis la reception
// elle-meme OU depuis le rattrapage historique (voir
// app/comptabilite/backfill/actions.ts), qui a besoin exactement de la meme
// logique pour les lots recus avant la mise en place de ce module.
export async function recalculerEcritureAchatMp(lotId: number, currentUser: string | null): Promise<void> {
  const { data: lotData } = await supabaseServer
    .from("lots_stock_matiere_premiere")
    .select("numero_lot, qte_entree, prix_unitaire, devise, taux_change, fournisseur, date_reception, date_jour")
    .eq("id", lotId)
    .maybeSingle();
  const lot = lotData as
    | {
        numero_lot: string | null;
        qte_entree: number;
        prix_unitaire: number | null;
        devise: string | null;
        taux_change: number | null;
        fournisseur: string | null;
        date_reception: string | null;
        date_jour: string | null;
      }
    | null;
  if (!lot || !lot.numero_lot) return;

  await supprimerEcriturePourSource("mp_achat", String(lotId));
  await supprimerEcriturePourSource("mp_stock_entree", String(lotId));

  const prixUnitaireFcfa = convertirEnFcfa(lot.prix_unitaire, lot.devise, lot.taux_change);
  const montantFcfa = prixUnitaireFcfa !== null ? prixUnitaireFcfa * Number(lot.qte_entree ?? 0) : null;
  if (montantFcfa === null || montantFcfa <= 0) return;

  const dateEcriture = lot.date_reception || lot.date_jour || new Date().toISOString().slice(0, 10);
  await resoudreOuCreerFournisseur(lot.fournisseur || "");
  const libelleFournisseur = lot.fournisseur || "Fournisseur non precise";

  await creerEcriture({
    dateEcriture,
    pieceReference: lot.numero_lot,
    libelle: `Achat MP - ${lot.numero_lot} - ${libelleFournisseur}`,
    sourceType: "mp_achat",
    sourceId: String(lotId),
    createdBy: currentUser,
    lignes: [
      { compteCode: COMPTE_ACHAT_MP, debit: montantFcfa, credit: 0 },
      { compteCode: COMPTE_FOURNISSEURS, debit: 0, credit: montantFcfa },
    ],
  });

  await creerEcriture({
    dateEcriture,
    pieceReference: lot.numero_lot,
    libelle: `Entree stock MP - ${lot.numero_lot}`,
    sourceType: "mp_stock_entree",
    sourceId: String(lotId),
    createdBy: currentUser,
    lignes: [
      { compteCode: COMPTE_STOCK_MP, debit: montantFcfa, credit: 0 },
      { compteCode: COMPTE_VARIATION_STOCK_MP, debit: 0, credit: montantFcfa },
    ],
  });
}
