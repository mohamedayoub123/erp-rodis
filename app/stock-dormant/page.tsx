import { ExportExcelButton } from "@/app/_components/export-excel-button";
import { formatDate } from "@/lib/format-date";
import type { DormantRow } from "@/lib/stock-dormant";
import { fetchDormantRows } from "./data";
import { VueStockDormant, lireFiltres, type DormantSearchParams } from "./vue-dormant";

const COLONNES_EXPORT = [
  { label: "Statut", key: "statut" },
  { label: "Article", key: "article" },
  { label: "Type", key: "type" },
  { label: "Gamme", key: "gamme" },
  { label: "Marque", key: "marque" },
  { label: "N de lot", key: "numeroLot" },
  { label: "Stock restant", key: "stock" },
  { label: "Date fabrication", key: "dateFabrication" },
  { label: "Age (jours)", key: "ageJours" },
];

function boutonExport(lignes: DormantRow[]) {
  const rows = lignes.map((row) => ({
    statut: row.couleur,
    article: row.nom_article,
    type: row.type_article || "-",
    gamme: row.gamme || "-",
    marque: row.marque || "-",
    numeroLot: row.numero_lot,
    stock: row.stock_restant,
    dateFabrication: formatDate(row.date_fabrication),
    ageJours: row.age_jours,
  }));

  return (
    <ExportExcelButton
      rows={rows}
      columns={COLONNES_EXPORT}
      filename={`stock-dormant-pf-${new Date().toISOString().slice(0, 10)}.xlsx`}
    />
  );
}

export default async function StockDormantPage({
  searchParams,
}: {
  searchParams: Promise<DormantSearchParams>;
}) {
  const filtres = lireFiltres(await searchParams);
  const { rows, error } = await fetchDormantRows();

  return (
    <VueStockDormant
      chemin="/stock-dormant"
      classeFond="bg-[linear-gradient(180deg,#fff7eb_0%,#fffaf2_48%,#ffffff_100%)]"
      titre="Stock dormant"
      description="Vue web des lots anciens avec priorite couleur jaune, orange et rouge."
      titreSection="Lots dormants"
      libelleTotal="lot(s) dormants"
      messageVide="Aucun stock dormant detecte pour le moment."
      autreVue={{ href: "/stock-dormant-sans-commande", label: "Sans commande" }}
      boutonExport={boutonExport}
      rows={rows}
      error={error}
      filtres={filtres}
    />
  );
}
