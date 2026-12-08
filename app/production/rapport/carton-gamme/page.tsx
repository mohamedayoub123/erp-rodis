import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { SearchableFilterInput } from "@/app/_components/searchable-filter-input";
import { CartonGammePieChart } from "./carton-gamme-pie-chart";
import { JourDetailLigne } from "./jour-detail-ligne";
import {
  fetchAllCartonEntries,
  fetchAllProgrammeLignes,
  fetchArticleGammeInfoByIds,
  fetchNomsArticlesParId,
} from "../../suivi/data";
import { cleNomProduit } from "@/lib/machines-identiques";
import { formatDate, groupCartonEntriesByLigne } from "../../suivi/calcul";
import { ilYaTroisMois } from "@/lib/dates";
import { cartonParCode } from "@/lib/repartition-par-code";
import { moisLabel } from "@/lib/mois";

// Palette categorielle (8 teintes + gris "Autres") pour le camembert -
// meme principe de contraste normal-vision que CartonMensuelLineChart,
// etendu a plus de couleurs puisqu'une gamme peut avoir jusqu'a 8 parts
// affichees individuellement.
const PIE_COLORS = [
  "#0284c7", "#d97706", "#059669", "#7c3aed",
  "#db2777", "#0891b2", "#65a30d", "#ea580c",
];
const PIE_COLOR_AUTRES = "#94a3b8";
const PIE_MAX_SLICES = 8;

type SearchParams = Promise<{
  gamme?: string;
  produit?: string;
  date_debut?: string;
  date_fin?: string;
}>;

// Rapport Carton par Gamme : combien de carton a ete reellement fabrique,
// regroupe par gamme (au lieu de par code comme Rapport Carton) - vue
// d'ensemble par gamme, detail par produit des qu'on filtre sur une gamme, et
// detail mensuel/journalier des qu'on filtre sur un article precis.
export default async function RapportCartonGammePage({ searchParams }: { searchParams: SearchParams }) {
  noStore();
  const params = await searchParams;
  const gammeFilter = (params.gamme || "").trim().toLowerCase();
  const produitFilter = (params.produit || "").trim().toLowerCase();
  const dateDebutFilter = (params.date_debut || "").trim();
  const dateFinFilter = (params.date_fin || "").trim();
  const hasFilters = Boolean(gammeFilter || produitFilter || dateDebutFilter || dateFinFilter);

  // Meme raisonnement que Rapport Carton/Balance Matiere : sans recherche,
  // fenetre par defaut de 3 mois (perf) - toute recherche repasse sans
  // borne pour retrouver du vieux.
  const sinceDate = hasFilters ? undefined : ilYaTroisMois();

  const [{ rows: lignes }, cartonEntries] = await Promise.all([
    fetchAllProgrammeLignes({ sinceDate }),
    fetchAllCartonEntries(),
  ]);

  const articleIds = lignes.map((ligne) => ligne.article_id);
  const [gammeInfoByArticleId, nomParArticleId] = await Promise.all([
    fetchArticleGammeInfoByIds(articleIds),
    // Le nom actuel de l'article : une ancienne ligne de programme garde l'ecriture du jour de sa creation
    fetchNomsArticlesParId(articleIds),
  ]);

  const cartonByLigne = groupCartonEntriesByLigne(cartonEntries);

  const lignesWithLot = lignes.filter((ligne) => ligne.numero_lot);

  const allRows = lignesWithLot.flatMap((ligne) => {
    const { codes, fabriqueParCode: cartonFabriqueByCode } = cartonParCode(
      ligne,
      (cartonByLigne.get(ligne.id) ?? []) as { code: string; quantite: number }[]
    );

    const gammeInfo = ligne.article_id ? gammeInfoByArticleId.get(ligne.article_id) : null;

    return codes.map((code) => ({
      date: ligne.date_jour,
      produit: (ligne.article_id ? nomParArticleId.get(ligne.article_id) : null) || ligne.produit || "-",
      gamme: gammeInfo?.gamme?.trim() || "Sans gamme",
      cartonFabrique: cartonFabriqueByCode.get(code) ?? 0,
    }));
  });

  // "BB Clear" et "bb clear" sont la meme gamme : une seule ecriture, la plus utilisee
  const ecritures = new Map<string, Map<string, number>>();
  for (const row of allRows) {
    const cle = cleNomProduit(row.gamme);
    const compte = ecritures.get(cle) ?? new Map<string, number>();
    ecritures.set(cle, compte.set(row.gamme, (compte.get(row.gamme) ?? 0) + 1));
  }
  const nomGamme = new Map([...ecritures].map(([cle, compte]) => [cle, [...compte].sort((a, b) => b[1] - a[1])[0][0]]));
  for (const row of allRows) row.gamme = nomGamme.get(cleNomProduit(row.gamme)) ?? row.gamme;

  const gammeOptions = [...new Set(allRows.map((row) => row.gamme))]
    .sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }))
    .map((label, id) => ({ id, label }));
  const produitOptions = [...new Set(allRows.map((row) => row.produit).filter((p) => p && p !== "-"))]
    .sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }))
    .map((label, id) => ({ id, label }));

  // Un nom complet (choisi dans la liste ou clique) ne prend que lui ; un bout de nom cherche partout
  const correspond = (valeurs: string[], filtre: string) => {
    const cle = cleNomProduit(filtre);
    return valeurs.some((valeur) => cleNomProduit(valeur) === cle)
      ? (valeur: string) => cleNomProduit(valeur) === cle
      : (valeur: string) => cleNomProduit(valeur).includes(cle);
  };
  const gammeChoisie = correspond(allRows.map((row) => row.gamme), gammeFilter);
  const produitChoisi = correspond(allRows.map((row) => row.produit), produitFilter);

  const rows = allRows.filter((row) => {
    if (row.cartonFabrique <= 0) return false;
    if (gammeFilter && !gammeChoisie(row.gamme)) return false;
    if (produitFilter && !produitChoisi(row.produit)) return false;
    if (dateDebutFilter && row.date < dateDebutFilter) return false;
    if (dateFinFilter && row.date > dateFinFilter) return false;
    return true;
  });

  const byGamme = new Map<string, number>();
  for (const row of rows) {
    byGamme.set(row.gamme, (byGamme.get(row.gamme) ?? 0) + row.cartonFabrique);
  }
  const gammeRows = [...byGamme.entries()]
    .map(([gamme, total]) => ({ gamme, total }))
    .sort((a, b) => b.total - a.total);
  const totalGeneral = gammeRows.reduce((sum, row) => sum + row.total, 0);

  // Detail par produit quand une gamme est filtree : combien de carton, sur quel produit
  const byProduit = new Map<string, { produit: string; gamme: string; total: number }>();
  for (const row of gammeFilter ? rows : []) {
    const cle = `${row.gamme}::${cleNomProduit(row.produit)}`;
    const ligne = byProduit.get(cle) ?? { produit: row.produit, gamme: row.gamme, total: 0 };
    ligne.total += row.cartonFabrique;
    byProduit.set(cle, ligne);
  }
  const produitRows = [...byProduit.values()].sort(
    (a, b) => b.total - a.total || a.produit.localeCompare(b.produit, "fr", { sensitivity: "base" })
  );
  const plusieursGammes = gammeRows.length > 1;
  const periode =
    dateDebutFilter || dateFinFilter
      ? [dateDebutFilter && `du ${formatDate(dateDebutFilter)}`, dateFinFilter && `au ${formatDate(dateFinFilter)}`]
          .filter(Boolean)
          .join(" ")
      : "depuis le debut";

  // Camembert : les PIE_MAX_SLICES plus grosses gammes en couleur, le
  // reste regroupe sous "Autres" (gris) - sinon 73 gammes possibles
  // rendraient le graphique illisible.
  const pieTopRows = gammeRows.slice(0, PIE_MAX_SLICES);
  const pieAutresTotal = gammeRows.slice(PIE_MAX_SLICES).reduce((sum, row) => sum + row.total, 0);
  const pieSlices = [
    ...pieTopRows.map((row, index) => ({
      label: row.gamme,
      value: row.total,
      color: PIE_COLORS[index % PIE_COLORS.length],
    })),
    ...(pieAutresTotal > 0 ? [{ label: "Autres", value: pieAutresTotal, color: PIE_COLOR_AUTRES }] : []),
  ];

  // Detail mensuel/journalier : uniquement quand un article precis est
  // filtre (sinon melanger plusieurs produits dans un total par jour n'a
  // pas de sens pour l'usage demande - "combien fabrique par mois/jour
  // pour CET article").
  const detailRows = produitFilter ? rows : [];
  const byMonth = new Map<string, number>();
  const byDay = new Map<string, number>();
  // Par jour : aussi le detail par produit (le filtre Article est une
  // recherche partielle, donc plusieurs produits peuvent se retrouver le
  // meme jour) - affiche quand on ouvre la fleche du jour.
  const byDayProduit = new Map<string, Map<string, number>>();
  for (const row of detailRows) {
    const mois = (row.date || "").slice(0, 7);
    if (mois) byMonth.set(mois, (byMonth.get(mois) ?? 0) + row.cartonFabrique);
    if (row.date) {
      byDay.set(row.date, (byDay.get(row.date) ?? 0) + row.cartonFabrique);
      const produitsDuJour = byDayProduit.get(row.date) ?? new Map<string, number>();
      produitsDuJour.set(row.produit, (produitsDuJour.get(row.produit) ?? 0) + row.cartonFabrique);
      byDayProduit.set(row.date, produitsDuJour);
    }
  }
  const monthRows = [...byMonth.entries()]
    .map(([mois, total]) => ({ mois, label: moisLabel(mois), total }))
    .sort((a, b) => b.mois.localeCompare(a.mois));
  const dayRows = [...byDay.entries()]
    .map(([jour, total]) => ({
      jour,
      total,
      produits: [...(byDayProduit.get(jour)?.entries() ?? [])]
        .map(([produit, totalProduit]) => ({ produit, total: totalProduit }))
        .sort((a, b) => b.total - a.total || a.produit.localeCompare(b.produit, "fr", { sensitivity: "base" })),
    }))
    .sort((a, b) => b.jour.localeCompare(a.jour));

  const buildHref = (overrides: Record<string, string | undefined>) => {
    const qs = new URLSearchParams();
    const merged = { gamme: params.gamme, produit: params.produit, date_debut: params.date_debut, date_fin: params.date_fin, ...overrides };
    for (const [key, value] of Object.entries(merged)) {
      if (value) qs.set(key, value);
    }
    return `/production/rapport/carton-gamme?${qs.toString()}`;
  };

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#edf8ff_0%,#f8fcff_48%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">ERP Rodis</p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">Rapport Carton par Gamme</h1>
              <p className="mt-2 text-sm text-slate-600">
                Total carton reellement fabrique regroupe par gamme. Filtrez sur une gamme pour voir le detail
                produit par produit, ou sur un article pour le detail mois par mois et jour par jour.
              </p>
              {sinceDate ? (
                <p className="mt-1 text-xs text-slate-400">
                  Affiche les 3 derniers mois par defaut - cherche une gamme, un article ou une date pour
                  retrouver plus ancien.
                </p>
              ) : null}
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/production/rapport" label="Retour rapports" />
              <RefreshButton />
            </div>
          </div>
        </section>

        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <form className="grid gap-3 sm:grid-cols-[1fr_1fr_auto_auto]">
            <SearchableFilterInput name="gamme" defaultValue={params.gamme || ""} options={gammeOptions} placeholder="Gamme" />
            <SearchableFilterInput
              name="produit"
              defaultValue={params.produit || ""}
              options={produitOptions}
              placeholder="Article (pour voir le detail mois/jour)"
            />
            <button type="submit" className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white">
              Filtrer
            </button>
            {hasFilters ? (
              <Link
                href="/production/rapport/carton-gamme"
                className="rounded-2xl border border-slate-200 px-5 py-3 text-center text-sm font-semibold text-slate-700"
              >
                Effacer
              </Link>
            ) : null}

            <div className="flex flex-wrap items-end gap-4 sm:col-span-4">
              <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Date programme depuis
                <input
                  type="date"
                  name="date_debut"
                  defaultValue={params.date_debut || ""}
                  className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-normal normal-case text-slate-900 outline-none"
                />
              </label>
              <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Date programme jusqu&apos;au
                <input
                  type="date"
                  name="date_fin"
                  defaultValue={params.date_fin || ""}
                  className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-normal normal-case text-slate-900 outline-none"
                />
              </label>
            </div>
          </form>
        </section>

        <section className="rounded-[1.75rem] border border-black/5 bg-sky-50 p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-sky-700">
            Total carton fabrique (selection)
          </p>
          <p className="mt-2 text-3xl font-black text-sky-900">{Math.round(totalGeneral)}</p>
        </section>

        {produitRows.length > 0 ? (
          <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <div className="border-b border-slate-100 px-5 py-4">
              <h2 className="text-lg font-bold text-slate-900">
                Detail par produit - {plusieursGammes ? `gammes avec « ${params.gamme} »` : gammeRows[0]?.gamme}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                {produitRows.length} produit{produitRows.length > 1 ? "s" : ""}, {periode}. Clique sur un produit pour le
                detail mois par mois et jour par jour.
              </p>
            </div>
            <div className="max-h-[75vh] overflow-auto">
              <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
                <thead className="text-slate-950">
                  <tr>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Produit</th>
                    {plusieursGammes ? <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Gamme</th> : null}
                    <th className="sticky top-0 z-10 bg-sky-50 px-4 py-3 font-semibold text-sky-800">Carton fabrique</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Part</th>
                  </tr>
                </thead>
                <tbody>
                  {produitRows.map((row) => (
                    <tr key={`${row.gamme}::${row.produit}`}>
                      <td className="border-t border-slate-100 px-4 py-3 font-medium text-slate-900">
                        <Link href={buildHref({ produit: row.produit })} className="hover:text-sky-700 hover:underline">
                          {row.produit}
                        </Link>
                      </td>
                      {plusieursGammes ? <td className="border-t border-slate-100 px-4 py-3 text-slate-600">{row.gamme}</td> : null}
                      <td className="border-t border-slate-100 bg-sky-50/30 px-4 py-3 font-semibold text-slate-900">
                        {Math.round(row.total)}
                      </td>
                      <td className="border-t border-slate-100 px-4 py-3 text-slate-600">
                        {totalGeneral > 0 ? `${Math.round((row.total / totalGeneral) * 100)}%` : "-"}
                      </td>
                    </tr>
                  ))}
                  <tr>
                    <td className="border-t-2 border-slate-300 px-4 py-3 font-bold text-slate-900" colSpan={plusieursGammes ? 2 : 1}>
                      Total
                    </td>
                    <td className="border-t-2 border-slate-300 bg-sky-50 px-4 py-3 font-black text-sky-900">
                      {Math.round(totalGeneral)}
                    </td>
                    <td className="border-t-2 border-slate-300 px-4 py-3" />
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        ) : null}

        {/* Une seule gamme : un camembert d'une seule part n'apprend rien */}
        {gammeRows.length > 1 || (gammeRows.length === 1 && !gammeFilter) ? (
          <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <h2 className="mb-4 text-lg font-bold text-slate-900">Repartition par gamme</h2>
            <CartonGammePieChart slices={pieSlices} />
          </section>
        ) : null}

        {gammeFilter && !plusieursGammes && gammeRows.length === 1 ? null : gammeRows.length === 0 ? (
          <div className="rounded-[1.75rem] border border-black/5 bg-white p-8 text-center text-sm text-slate-500 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            {hasFilters ? "Aucun resultat pour ce filtre." : "Aucun carton fabrique pour le moment."}
          </div>
        ) : (
          <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <div className="max-h-[75vh] overflow-auto">
              <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
                <thead className="text-slate-950">
                  <tr>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Gamme</th>
                    <th className="sticky top-0 z-10 bg-sky-50 px-4 py-3 font-semibold text-sky-800">
                      Carton fabrique
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Part du total</th>
                  </tr>
                </thead>
                <tbody>
                  {gammeRows.map((row) => (
                    <tr key={row.gamme} className="border-t border-slate-100">
                      <td className="px-4 py-3 font-medium text-slate-900">
                        <Link
                          href={buildHref({ gamme: row.gamme })}
                          className="hover:text-sky-700 hover:underline"
                        >
                          {row.gamme}
                        </Link>
                      </td>
                      <td className="bg-sky-50/30 px-4 py-3 font-semibold text-slate-900">
                        {Math.round(row.total)}
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {totalGeneral > 0 ? `${Math.round((row.total / totalGeneral) * 100)}%` : "-"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {produitFilter ? (
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
              <div className="border-b border-slate-100 px-5 py-4">
                <h2 className="text-lg font-bold text-slate-900">Detail par mois - {params.produit}</h2>
              </div>
              <div className="max-h-[60vh] overflow-auto">
                <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
                  <thead>
                    <tr>
                      <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Mois</th>
                      <th className="sticky top-0 z-10 bg-sky-50 px-4 py-3 font-semibold text-sky-800">
                        Carton fabrique
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {monthRows.length === 0 ? (
                      <tr>
                        <td colSpan={2} className="px-4 py-6 text-center text-slate-400">
                          Aucune donnee.
                        </td>
                      </tr>
                    ) : (
                      monthRows.map((row) => (
                        <tr key={row.mois} className="border-t border-slate-100">
                          <td className="px-4 py-3 font-medium text-slate-900">{row.label}</td>
                          <td className="bg-sky-50/30 px-4 py-3 text-slate-700">{Math.round(row.total)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
              <div className="border-b border-slate-100 px-5 py-4">
                <h2 className="text-lg font-bold text-slate-900">Detail par jour - {params.produit}</h2>
              </div>
              <div className="max-h-[60vh] overflow-auto">
                <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
                  <thead>
                    <tr>
                      <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Jour</th>
                      <th className="sticky top-0 z-10 bg-sky-50 px-4 py-3 font-semibold text-sky-800">
                        Carton fabrique
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {dayRows.length === 0 ? (
                      <tr>
                        <td colSpan={2} className="px-4 py-6 text-center text-slate-400">
                          Aucune donnee.
                        </td>
                      </tr>
                    ) : (
                      dayRows.map((row) => (
                        <JourDetailLigne
                          key={row.jour}
                          jourLabel={formatDate(row.jour)}
                          total={row.total}
                          produits={row.produits}
                        />
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        ) : gammeFilter ? null : (
          <div className="rounded-[1.75rem] border border-dashed border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
            Filtrez sur une gamme pour voir le detail produit par produit, ou sur un article (champ
            &quot;Article&quot; ci-dessus) pour le detail mois par mois et jour par jour.
          </div>
        )}
      </div>
    </main>
  );
}
