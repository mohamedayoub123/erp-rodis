// Les lignes de la liste des commandes (calculs seuls).

import { getBaseProforma } from "@/lib/commandes";
import { volumeCartonM3, type DimensionsArticle } from "@/lib/dimensions-produit";
import { extractPretStock } from "./marqueurs-statut";

export type CommandeListRow = {
  id: number;
  numero_proforma: string;
  client: string;
  statut: string;
  commentaire: string | null;
  mode_chargement: string | null;
  type_tc: string | null;
  created_at: string | null;
  mois_planifie?: string | null; // PDP : seulement quand scripts/sql/add_commandes_mois_planifie.sql est execute
};

export type CommandeRow = CommandeListRow & {
  lignes_count: number;
  carton_total: number;
  prix_total: number | null;
  prix_incomplet: boolean;
  volume_total: number | null;
  poids_total: number | null;
  dimensions_incomplet: boolean;
};

export type ProformaGroup = {
  numeroProforma: string;
  client: string;
  modeChargement: string | null;
  createdAt: string | null;
  rows: CommandeRow[];
  statusCounts: { statut: string; count: number }[];
  openTargetId: number;
  pretStock: boolean;
  pretStockDate: string;
};

// Pour chaque commande : nombre de lignes, cartons, prix de vente, volume et poids.
export function calculerLignesListe(
  commandeListRows: CommandeListRow[],
  lignesRows: { commande_id: number; article_id: number | null; quantite_demandee: number | null }[],
  prixVenteByArticle: Map<number, number | null>,
  dimensionsParArticle: Map<number, DimensionsArticle>
): CommandeRow[] {
  const lignesCountByCommande = new Map<number, number>();
  const cartonTotalByCommande = new Map<number, number>();
  const prixTotalByCommande = new Map<number, number>();
  const prixIncompletByCommande = new Map<number, boolean>();
  const volumeTotalByCommande = new Map<number, number>();
  const poidsTotalByCommande = new Map<number, number>();
  const dimensionsIncompletByCommande = new Map<number, boolean>();
  for (const row of lignesRows) {
    lignesCountByCommande.set(
      row.commande_id,
      (lignesCountByCommande.get(row.commande_id) ?? 0) + 1
    );
    cartonTotalByCommande.set(
      row.commande_id,
      (cartonTotalByCommande.get(row.commande_id) ?? 0) + Number(row.quantite_demandee ?? 0)
    );

    const prixVente = row.article_id !== null ? prixVenteByArticle.get(row.article_id) : undefined;
    if (prixVente !== null && prixVente !== undefined) {
      prixTotalByCommande.set(
        row.commande_id,
        (prixTotalByCommande.get(row.commande_id) ?? 0) + Number(row.quantite_demandee ?? 0) * prixVente
      );
    } else {
      prixIncompletByCommande.set(row.commande_id, true);
    }

    const dim = row.article_id !== null ? dimensionsParArticle.get(row.article_id) : undefined;
    const volumeCarton = volumeCartonM3(dim);
    if (volumeCarton !== null) {
      volumeTotalByCommande.set(
        row.commande_id,
        (volumeTotalByCommande.get(row.commande_id) ?? 0) + Number(row.quantite_demandee ?? 0) * volumeCarton
      );
    } else {
      dimensionsIncompletByCommande.set(row.commande_id, true);
    }
    if (dim?.poidsBrut !== null && dim?.poidsBrut !== undefined) {
      poidsTotalByCommande.set(
        row.commande_id,
        (poidsTotalByCommande.get(row.commande_id) ?? 0) + Number(row.quantite_demandee ?? 0) * dim.poidsBrut
      );
    } else {
      dimensionsIncompletByCommande.set(row.commande_id, true);
    }
  }

  return commandeListRows.map((commande) => ({
    ...commande,
    lignes_count: lignesCountByCommande.get(commande.id) ?? 0,
    carton_total: cartonTotalByCommande.get(commande.id) ?? 0,
    prix_total: prixTotalByCommande.has(commande.id) ? (prixTotalByCommande.get(commande.id) as number) : null,
    prix_incomplet: prixIncompletByCommande.get(commande.id) ?? false,
    volume_total: volumeTotalByCommande.has(commande.id) ? (volumeTotalByCommande.get(commande.id) as number) : null,
    poids_total: poidsTotalByCommande.has(commande.id) ? (poidsTotalByCommande.get(commande.id) as number) : null,
    dimensions_incomplet: dimensionsIncompletByCommande.get(commande.id) ?? false,
  }));
}

export function regrouperParProforma(commandes: CommandeRow[]): ProformaGroup[] {
  // One truck/container = one commande row (see createManualCommandeAction),
  // all sharing the same numero_proforma - group them back into a single
  // list row so the list reads as "1 order" while each truck still keeps
  // its own status and can be delivered independently.
  const groupsByProforma = new Map<string, CommandeRow[]>();
  for (const commande of commandes) {
    const baseProforma = getBaseProforma(commande.numero_proforma);
    const group = groupsByProforma.get(baseProforma) ?? [];
    group.push(commande);
    groupsByProforma.set(baseProforma, group);
  }

  const proformaGroups: ProformaGroup[] = [...groupsByProforma.entries()].map(
    ([numeroProforma, rows]) => {
      const statusOrder = ["EN_COURS", "STAND", "BL_TRANSFORME", "LIVREE"];
      const countsByStatus = new Map<string, number>();
      for (const row of rows) {
        const key = row.statut || "EN_COURS";
        countsByStatus.set(key, (countsByStatus.get(key) ?? 0) + 1);
      }
      const statusCounts = [...countsByStatus.entries()]
        .sort((a, b) => statusOrder.indexOf(a[0]) - statusOrder.indexOf(b[0]))
        .map(([statut, count]) => ({ statut, count }));

      const openTarget = rows.find((row) => row.statut !== "LIVREE") ?? rows[0];
      const createdAt = rows.reduce<string | null>((earliest, row) => {
        if (!row.created_at) return earliest;
        if (!earliest) return row.created_at;
        return row.created_at < earliest ? row.created_at : earliest;
      }, null);
      const pretStockInfo = extractPretStock(rows[0]?.commentaire);

      return {
        numeroProforma,
        client: rows[0].client,
        modeChargement: rows[0].mode_chargement,
        createdAt,
        rows,
        statusCounts,
        openTargetId: openTarget.id,
        pretStock: pretStockInfo.checked,
        pretStockDate: pretStockInfo.date,
      };
    }
  );

  proformaGroups.sort((a, b) => Math.max(...b.rows.map((r) => r.id)) - Math.max(...a.rows.map((r) => r.id)));

  return proformaGroups;
}
