import { unstable_noStore as noStore } from "next/cache";
import { canVoirPrixUser, getCurrentStockUser } from "@/lib/stock-auth";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { computeCoutReelListe } from "@/lib/cout-reel-liste";
import { monthLabel } from "@/lib/mois";
import { familyRank, articleTypeRank, articleContenanceFromName } from "@/lib/gamme-families";
import { CoutReelTable, type CoutReelArticleRow } from "./cout-reel-table";
import { FiltreMois } from "./filtre-mois";

export default async function CoutReelListePage({ searchParams }: { searchParams: Promise<{ months?: string | string[] }> }) {
  noStore();

  const currentUser = await getCurrentStockUser();
  const canVoirPrix = await canVoirPrixUser(currentUser);

  if (!canVoirPrix) {
    return (
      <main className="min-h-screen bg-[linear-gradient(180deg,#edf8ff_0%,#f8fcff_48%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
        <div className="mx-auto w-full max-w-2xl">
          <section className="rounded-[1.75rem] border border-black/5 bg-white p-8 text-center text-sm text-slate-500 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            La visibilite des prix est reservee - demande l&apos;acces a un administrateur si besoin.
          </section>
        </div>
      </main>
    );
  }

  // Sans mois choisi : tous les mois ensemble.
  const monthsParam = (await searchParams).months;
  const moisChoisis = (Array.isArray(monthsParam) ? monthsParam : monthsParam ? [monthsParam] : []).filter((m) =>
    /^\d{4}-(0[1-9]|1[0-2])$/.test(m)
  );

  const { moisDisponibles, moisIncomplets, lignes } = await computeCoutReelListe(moisChoisis);

  const rows: (CoutReelArticleRow & { gamme: string | null })[] = lignes.map(({ article, quantite, coutTotal }) => {
    // Grammes fabriques : cartons x pieces par carton x contenance (kg) x 1000, comme sur la fiche.
    const grammes =
      article.piece_par_carton && article.contenance ? quantite * article.piece_par_carton * article.contenance * 1000 : null;
    const venteTotale = article.prix_vente ? article.prix_vente * quantite : null;
    return {
      articleId: article.id,
      code: article.code_manu || article.code_auto || "",
      nomArticle: article.nom_article,
      quantite,
      grammes,
      coutTotal: Math.round(coutTotal),
      venteTotale: venteTotale !== null ? Math.round(venteTotale) : null,
      marge: venteTotale !== null ? Math.round(venteTotale - coutTotal) : null,
      gamme: article.gamme,
    };
  });

  // Meme organisation que la page Articles Produit Fini : familles (White
  // Secret en premier), puis a l'interieur d'une famille l'ordre par type
  // d'article (Lait, Creme, DSR, Huile, Serum, Savon...), puis par
  // contenance decroissante, puis alphabetique.
  rows.sort((a, b) => {
    const rankA = familyRank(a.gamme);
    const rankB = familyRank(b.gamme);
    if (rankA !== rankB) return rankA - rankB;

    const typeRankA = articleTypeRank(a.nomArticle);
    const typeRankB = articleTypeRank(b.nomArticle);
    if (typeRankA !== typeRankB) return typeRankA - typeRankB;

    const contenanceDiff = articleContenanceFromName(b.nomArticle) - articleContenanceFromName(a.nomArticle);
    if (contenanceDiff !== 0) return contenanceDiff;

    return a.nomArticle.localeCompare(b.nomArticle, "fr", { sensitivity: "base" });
  });

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#edf8ff_0%,#f8fcff_48%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.18em] text-sky-700">ERP Rodis</p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">Cout Reel</h1>
              <p className="mt-2 text-sm text-slate-600">
                Cout complet de chaque article fabrique : matieres, conditionnement, electricite, journaliers et charge
                generale. Clique une ligne pour voir le calcul.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/production/rapport" label="Retour rapports" />
              <RefreshButton />
            </div>
          </div>
        </section>

        <FiltreMois disponibles={moisDisponibles} choisis={moisChoisis} />

        {moisIncomplets.length > 0 ? (
          <section className="rounded-[1.75rem] border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
            Attention : {moisIncomplets.map((m) => monthLabel(m)).join(", ")} - les prix (kWh, journaliers) ou les charges
            ne sont pas encore saisis. Les cartons de ces mois sont comptes presque a 0 : le cout par gramme est plus bas
            que la realite. Saisis-les dans Charges Usine, ou choisis seulement les autres mois.
          </section>
        ) : null}

        {rows.length === 0 ? (
          <section className="rounded-[1.75rem] border border-black/5 bg-white p-8 text-center text-sm text-slate-500 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            Aucune production reelle enregistree sur cette periode.
          </section>
        ) : (
          <CoutReelTable rows={rows} mois={moisChoisis} />
        )}
      </div>
    </main>
  );
}
