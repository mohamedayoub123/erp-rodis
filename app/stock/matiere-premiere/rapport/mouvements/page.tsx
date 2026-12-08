import Link from "next/link";
import { COUVERTURE_MAX_MOIS, couvertureSelonAnneePassee } from "@/lib/couverture-stock";
import { PersistPageFilters } from "@/app/_components/persist-page-filters";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { StatistiqueChart } from "@/app/_components/entree-sortie-chart";
import { formatMoisCourt } from "@/lib/dates";
import { preparerRapport, PAGE_SIZE } from "./preparer";

type SearchParams = Promise<{
  article_q?: string;
  page?: string;
}>;

// Combien de mois le stock actuel suffit, en suivant les sorties des MEMES MOIS DE L'ANNEE PASSEE (octobre
// -> octobre de l'an passe, puis novembre...) - voir lib/couverture-stock.ts.
function formatCouverture(mois: number | null) {
  if (mois === null) return "Aucune sortie l'an passe";
  if (mois >= COUVERTURE_MAX_MOIS) return "Plus de 10 ans";
  return `${mois.toLocaleString("fr-FR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} mois`;
}

export default async function RapportMouvementsMpPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const articleQ = (params.article_q || "").trim();
  const currentPage = Math.max(1, Number(params.page || "1") || 1);
  const from = (currentPage - 1) * PAGE_SIZE;
  const to = from + PAGE_SIZE - 1;

  // Tous les articles MP (id, nom, categorie, gamme) : PostgREST plafonne chaque requete a ~1000 lignes, donc
  // toutes les pages partent en parallele (compte exact d'abord) via fetchAllRowsParallel. Sert aux suggestions
  // du filtre ET a retrouver les articles qui correspondent a ce qui est tape.
  const {
    today,
    articleSuggestions,
    monthColumns,
    pagedRows,
    totalRows,
    totalPages,
    totalSortiVisible,
    effectiveError,
    showChartOnly,
    yearMonthRowsByArticle,
  } = await preparerRapport({ articleQ, from, to });

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#fff7ed_0%,#fffaf3_48%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <PersistPageFilters />
      <div className="mx-auto w-full space-y-5">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-amber-700">
                ERP Rodis
              </p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">
                Entree/Sortie MP par mois
              </h1>
              <p className="mt-2 text-sm text-slate-600">
                Cette page montre l&apos;entree et la sortie de matiere premiere par mois, avec
                filtre article et graphique.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/stock/matiere-premiere/rapport" />
              <RefreshButton />
              <Link
                href="/stock/matiere-premiere/stock-actuel"
                className="rounded-full bg-slate-950 px-4 py-2 text-sm font-semibold text-white"
              >
                Voir stock
              </Link>
            </div>
          </div>
        </section>

        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <form className="grid gap-3 sm:grid-cols-[1.3fr_auto_auto]">
            <div className="grid gap-2">
              <input
                type="text"
                list="stats-articles-mp-list"
                name="article_q"
                defaultValue={articleQ}
                placeholder="Filtrer par article..."
                className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
                autoComplete="off"
              />
              <datalist id="stats-articles-mp-list">
                {articleSuggestions.map((articleName) => (
                  <option key={articleName} value={articleName} />
                ))}
              </datalist>
            </div>
            <button
              type="submit"
              className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white"
            >
              Filtrer
            </button>
            <Link
              href="/stock/matiere-premiere/rapport/mouvements"
              className="rounded-2xl border border-slate-200 px-5 py-3 text-center text-sm font-semibold text-slate-700"
            >
              Effacer
            </Link>
          </form>

          <div className="mt-4 grid gap-3 md:grid-cols-3">
            <div className="rounded-2xl bg-amber-50 px-4 py-3 text-sm">
              Articles visibles :
              <span className="ml-2 font-bold text-amber-900">{pagedRows.length}</span>
            </div>
            <div className="rounded-2xl bg-red-50 px-4 py-3 text-sm">
              Sortie visible :
              <span className="ml-2 font-bold text-red-900">{totalSortiVisible}</span>
            </div>
            <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm">
              Mois affiches :
              <span className="ml-2 font-bold text-slate-900">{monthColumns.length}</span>
            </div>
          </div>
        </section>

        {showChartOnly && !effectiveError && pagedRows.length > 0 ? (
          <section className="space-y-5">
            {pagedRows.map((row) => {
              if (row.article_id === null) return null;
              const yearMonthRows = yearMonthRowsByArticle.get(row.article_id) ?? [];

              return (
                <article
                  key={`${row.article_id}-${row.nom_article}`}
                  className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]"
                >
                  <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
                    <div>
                      <p className="text-sm font-semibold uppercase tracking-[0.16em] text-amber-700">
                        Statistique article MP
                      </p>
                      <h2 className="mt-2 text-2xl font-black tracking-tight text-slate-900">
                        {row.nom_article}
                      </h2>
                      <p className="mt-2 text-sm text-slate-600">
                        {row.categorie || "-"} | {row.gamme || "-"}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-3">
                      <div className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm">
                        Stock actuel :
                        <span className="ml-2 font-bold text-emerald-900">{row.stock_actuel}</span>
                      </div>
                      <div className="rounded-2xl bg-orange-50 px-4 py-3 text-sm">
                        Sortie 6 mois :
                        <span className="ml-2 font-bold text-orange-900">{row.sortie_6_mois}</span>
                      </div>
                      <div className="rounded-2xl bg-red-50 px-4 py-3 text-sm">
                        Sortie 12 mois :
                        <span className="ml-2 font-bold text-red-900">{row.sortie_12_mois}</span>
                      </div>
                      <div className="rounded-2xl bg-violet-50 px-4 py-3 text-sm">
                        Le stock suffit pour :
                        <span className="ml-2 font-bold text-violet-900">
                          {formatCouverture(
                            couvertureSelonAnneePassee({
                              stock: row.stock_actuel,
                              sortiesParMois: row.by_month,
                              aujourdhuiIso: today,
                            })
                          )}
                        </span>
                        <span className="mt-0.5 block text-xs text-slate-500">
                          selon les sorties des memes mois de l&apos;annee passee
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="mt-5">
                    {yearMonthRows.length === 0 ? (
                      <p className="rounded-[1.5rem] border border-slate-200 bg-slate-50 px-5 py-8 text-center text-sm text-slate-500">
                        Aucun mouvement enregistre pour cet article.
                      </p>
                    ) : (
                      <StatistiqueChart rows={yearMonthRows} />
                    )}
                  </div>
                </article>
              );
            })}
          </section>
        ) : (
        <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          {effectiveError ? (
            <div className="p-6">
              <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                {effectiveError.message}
              </p>
            </div>
          ) : pagedRows.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">Aucune statistique trouvee.</div>
          ) : (
            <div className="max-h-[75vh] overflow-auto">
              <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
                <thead className="bg-slate-50 text-slate-950">
                  <tr>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Article</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Categorie</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Gamme</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 text-center font-semibold">Stock actuel</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 text-center font-semibold">Sortie 6 mois</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 text-center font-semibold">Sortie 12 mois</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 text-center font-semibold">
                      Stock suffit pour (sorties des memes mois de l&apos;an passe)
                    </th>
                    {monthColumns.map((monthKey) => (
                      <th key={monthKey} className="sticky top-0 z-10 bg-slate-50 px-4 py-3 text-center font-semibold">
                        {formatMoisCourt(monthKey)}
                      </th>
                    ))}
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 text-center font-semibold">Total sorti</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedRows.map((row) => (
                    <tr key={`${row.article_id}-${row.nom_article}`} className="border-t border-slate-100">
                      <td className="px-4 py-3 font-medium text-slate-900">{row.nom_article}</td>
                      <td className="px-4 py-3 text-slate-600">{row.categorie || "-"}</td>
                      <td className="px-4 py-3 text-slate-600">{row.gamme || "-"}</td>
                      <td className="px-4 py-3 text-center font-semibold text-emerald-800">{row.stock_actuel}</td>
                      <td className="px-4 py-3 text-center text-orange-800">{row.sortie_6_mois}</td>
                      <td className="px-4 py-3 text-center text-red-800">{row.sortie_12_mois}</td>
                      <td className="px-4 py-3 text-center font-semibold text-violet-800">
                        {formatCouverture(
                          couvertureSelonAnneePassee({
                            stock: row.stock_actuel,
                            sortiesParMois: row.by_month,
                            aujourdhuiIso: today,
                          })
                        )}
                      </td>
                      {monthColumns.map((monthKey) => (
                        <td key={monthKey} className="px-4 py-3 text-center text-slate-700">
                          {Number(row.by_month[monthKey] ?? 0)}
                        </td>
                      ))}
                      <td className="px-4 py-3 text-center font-bold text-amber-900">
                        {row.total_sorti}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {!effectiveError && totalRows > 0 ? (
            <div className="flex items-center justify-between border-t border-slate-100 px-4 py-4 text-sm">
              <p className="text-slate-500">
                Lignes {from + 1} a {Math.min(from + PAGE_SIZE, totalRows)} sur {totalRows}
              </p>

              <div className="flex gap-3">
                <Link
                  href={`/stock/matiere-premiere/rapport/mouvements?page=${Math.max(1, currentPage - 1)}&article_q=${encodeURIComponent(articleQ)}`}
                  className={`rounded-full px-4 py-2 font-semibold ${
                    currentPage === 1
                      ? "pointer-events-none bg-slate-100 text-slate-400"
                      : "bg-slate-950 text-white"
                  }`}
                >
                  Precedent
                </Link>
                <Link
                  href={`/stock/matiere-premiere/rapport/mouvements?page=${Math.min(totalPages, currentPage + 1)}&article_q=${encodeURIComponent(articleQ)}`}
                  className={`rounded-full px-4 py-2 font-semibold ${
                    currentPage >= totalPages
                      ? "pointer-events-none bg-slate-100 text-slate-400"
                      : "bg-slate-950 text-white"
                  }`}
                >
                  Suivant
                </Link>
              </div>
            </div>
          ) : null}
        </section>
        )}
      </div>
    </main>
  );
}
