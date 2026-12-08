import type { DormantRow } from "@/lib/stock-dormant";
import { fetchDormantSansCommandeRows } from "../stock-dormant/data";
import { VueStockDormant, lireFiltres, type DormantSearchParams } from "../stock-dormant/vue-dormant";
import { ExportDormantButton } from "./export-dormant-button";

export default async function StockDormantSansCommandePage({
  searchParams,
}: {
  searchParams: Promise<DormantSearchParams>;
}) {
  const filtres = lireFiltres(await searchParams);
  const { rows, error } = await fetchDormantSansCommandeRows();

  // Excel : tous les lots affiches (memes filtres, toutes les pages), meme forme et memes couleurs que l'ecran - voir lib/classeur-dormant.ts
  function boutonExport(lignes: DormantRow[]) {
    const filtresExport = [
      filtres.article ? `Article : ${filtres.article}` : "",
      filtres.gamme ? `Gamme : ${filtres.gamme}` : "",
      filtres.types.length > 0 ? `Type : ${filtres.types.join(", ")}` : "",
      filtres.couleur ? `Couleur : ${filtres.couleur.toUpperCase()}` : "",
    ]
      .filter(Boolean)
      .join(" - ");

    return (
      <ExportDormantButton
        donnees={{
          titre: "Stock dormant sans commande - produits finis",
          filtres: filtresExport,
          lignes: lignes.map((ligne) => ({
            couleur: ligne.couleur,
            article: ligne.nom_article,
            gamme: ligne.gamme,
            type: ligne.type_article,
            marque: ligne.marque,
            lot: ligne.numero_lot,
            qt: ligne.stock_restant,
            dateFab: ligne.date_fabrication,
            ageJours: ligne.age_jours,
          })),
        }}
        nomFichier={`stock-dormant-sans-commande-pf-${new Date().toISOString().slice(0, 10)}.xlsx`}
      />
    );
  }

  return (
    <VueStockDormant
      chemin="/stock-dormant-sans-commande"
      classeFond="bg-[linear-gradient(180deg,#fff8ee_0%,#fffdf8_48%,#ffffff_100%)]"
      titre="Stock dormant sans commande"
      description={
        "Meme stock dormant que la page precedente, mais on retire la quantite demandee par toute commande pas encore livree (stand, en cours, bl transforme) - meme si elle n'a jamais ete despatchee. Ne reste que ce qui n'a vraiment aucune commande derriere."
      }
      titreSection="Lots dormants sans commande"
      libelleTotal="lot(s)"
      messageVide="Aucun stock dormant sans commande detecte pour le moment."
      autreVue={{ href: "/stock-dormant", label: "Dormant avec cmd" }}
      boutonExport={boutonExport}
      rows={rows}
      error={error}
      filtres={filtres}
    />
  );
}
