import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { formatDate } from "@/lib/format-date";
import { canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { RapportTable, type RapportRowWithLive } from "./rapport-table";
import { saveRapportGammeStatistiqueAction, addRapportGammeStatistiqueRowAction } from "./actions";
import { GAMME_CONFIGS } from "./gamme-config";
import { dossierKey } from "@/lib/dossier-import-mp";
import { fetchAllArticlesMp, fetchAllRows, type ArticleMpRow, buildRapportRowsWithLive } from "./lectures";
import { normalizeArticleNameLoose, articleOptionsForGamme } from "./calculs";

type SearchParams = Promise<{
  gammeStatistique?: string;
}>;

export default async function StatistiqueMpPage({ searchParams }: { searchParams: SearchParams }) {
  noStore();
  const params = await searchParams;
  const gammeStatistique = (params.gammeStatistique || "").trim();

  // Tout ce bloc est independant (aucune requete n'a besoin du resultat
  // d'une autre) - lance en parallele au lieu de l'une apres l'autre
  // (chaque aller-retour Supabase coute son propre temps de reseau, les
  // enchainer sequentiellement les additionnait tous). rapportGammeValues
  // couvre TOUTES les gammes de GAMME_CONFIGS (pas seulement celles sans
  // article tague) pour ne plus dependre du resultat de allArticles avant
  // de pouvoir se lancer - voir la fusion plus bas.
  const [{ rows: allArticles, error: fetchError }, currentUser, statutRowsRaw, rapportGammeValues] =
    await Promise.all([
      fetchAllArticlesMp(),
      getCurrentStockUser(),
      fetchAllRows<{
        n_doss_4d: string | null;
        n_doss_erp: string | null;
        statut: string;
        date_prevue_reception: string | null;
      }>("dossiers_import_mp_statut", "n_doss_4d, n_doss_erp, statut, date_prevue_reception"),
      fetchAllRows<{ gamme_statistique: string }>(
        "rapport_gamme_statistique_mp",
        "gamme_statistique",
        (query) => query.in("gamme_statistique", Object.keys(GAMME_CONFIGS))
      ),
    ]);
  const canEdit = await canWritePageUser(currentUser, "statistiqueMp");

  // Un bouton uniquement pour les gammes qui ont deja un vrai rapport
  // fourni par l'utilisateur (GAMME_CONFIGS) - pas un bouton par valeur
  // Gamme Statistique presente en base (il y en a des dizaines, la plupart
  // sans rien derriere) : "n'ajoute pas de nom, laisse vide tant que je ne
  // l'ai pas donne".
  const gammeStatistiqueCounts = new Map<string, number>();
  for (const article of allArticles) {
    const value = (article.gamme_statistique || "").trim();
    if (!value || !(value in GAMME_CONFIGS)) continue;
    gammeStatistiqueCounts.set(value, (gammeStatistiqueCounts.get(value) || 0) + 1);
  }
  // Secours : certaines gammes (fichiers multi-onglets comme PARFUM/REAL
  // CARE) ont leurs vrais articles tagues avec des valeurs plus precises
  // que le nom plat du fichier source (ex: "PINK FLOWER"/"TARGET" au lieu
  // de "PARFUM") - sans ca, le bouton ne s'afficherait jamais meme si le
  // rapport existe bel et bien. On affiche alors le nombre de lignes du
  // rapport a la place du nombre d'articles tagues (les deux se valent
  // rarement exactement, mais garantit que le rapport reste accessible).
  for (const row of rapportGammeValues) {
    if (gammeStatistiqueCounts.has(row.gamme_statistique)) continue;
    gammeStatistiqueCounts.set(
      row.gamme_statistique,
      (gammeStatistiqueCounts.get(row.gamme_statistique) || 0) + 1
    );
  }
  // Ordre des boutons = numero du fichier Excel source d'origine (1 MP
  // COSM, 2 MP PLASTIQUE, 3 COLORANT PLASTIQUE...25 EGYPTIAN BEAUTY), pas
  // l'ordre alphabetique - demande explicite. ANTI-MOSQUITO n'avait pas de
  // numero dans son fichier source, place en dernier.
  const GAMME_ORDER = [
    "MP COSM",
    "MP PLASTIQUE",
    "COLORANT PLASTIQUE",
    "COLORANT COSMETIQUE",
    "WHITE SECRET",
    "ELIXIR",
    "PRECIOUS PERFECT",
    "PERFECT GLOW",
    "BB CLEAR",
    "LUXURY",
    "MY FAMILY CARE",
    "POMMADE ET DIVERS",
    "PARFUM",
    "MATRIX",
    "PARFUM RODIS",
    "PARFUM REALITY",
    "MOROCCO SKIN",
    "PRO-WHITE",
    "REAL CARE",
    "COCO CLEAR",
    "ABSOLUTE CARE",
    "DERMA TONE",
    "BB CLEAR VIT C",
    "TONE THERAPY",
    "EGYPTIAN BEAUTY",
    "ANTI-MOSQUITO",
  ];
  const gammeStatistiqueButtons = [...gammeStatistiqueCounts.entries()].sort((a, b) => {
    const indexA = GAMME_ORDER.indexOf(a[0]);
    const indexB = GAMME_ORDER.indexOf(b[0]);
    if (indexA === -1 && indexB === -1) return a[0].localeCompare(b[0]);
    if (indexA === -1) return 1;
    if (indexB === -1) return -1;
    return indexA - indexB;
  });

  const articlesSansGamme = allArticles.filter((article) => !(article.gamme_statistique || "").trim());

  const articlesForSelected = gammeStatistique
    ? allArticles.filter((article) => (article.gamme_statistique || "").trim() === gammeStatistique)
    : [];

  // Article par nom/id, statut des dossiers import - calcules une fois ici
  // a partir des listes deja chargees, puis passes a buildRapportRowsWithLive.
  const articleByNormalizedName = new Map<string, ArticleMpRow>();
  const articleById = new Map<number, ArticleMpRow>();
  for (const article of allArticles) {
    articleByNormalizedName.set(normalizeArticleNameLoose(article.nom_article), article);
    articleById.set(article.id, article);
  }
  const statutByDossier = new Map<string, { statut: string; datePrevueReception: string | null }>();
  for (const row of statutRowsRaw) {
    statutByDossier.set(dossierKey(row.n_doss_4d, row.n_doss_erp), {
      statut: row.statut,
      datePrevueReception: row.date_prevue_reception,
    });
  }

  const rowsWithLive: RapportRowWithLive[] =
    gammeStatistique && !fetchError
      ? await buildRapportRowsWithLive(gammeStatistique, articleByNormalizedName, articleById, statutByDossier)
      : [];

  // "Mis a jour le" = toujours la date du jour ou la page est ouverte (pas
  // une date sauvegardee) - meme principe que le fichier Excel source.
  const todayLabel = formatDate(new Date().toISOString().slice(0, 10));

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#f5f3ff_0%,#fbfaff_48%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-violet-700">
                ERP Rodis
              </p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">
                Statistique MP
              </h1>
              <p className="mt-2 text-sm text-slate-600">
                Articles matiere premiere regroupes par Gamme Statistique.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/stock/matiere-premiere" label="Retour gestion stock MP" />
              <Link
                href={
                  gammeStatistique
                    ? `/stock/matiere-premiere/statistique/historique?gammeStatistique=${encodeURIComponent(gammeStatistique)}`
                    : "/stock/matiere-premiere/statistique/historique"
                }
                className="rounded-full border border-violet-200 bg-violet-50 px-4 py-2 text-sm font-semibold text-violet-800 hover:bg-violet-100"
              >
                Historique
              </Link>
              <RefreshButton />
            </div>
          </div>
        </section>

        {fetchError ? (
          <section className="rounded-[1.75rem] border border-black/5 bg-white p-6 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
              {fetchError.message}
            </p>
          </section>
        ) : (
          <>
            <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
              <p className="mb-3 text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
                Gamme Statistique
              </p>
              <div className="flex flex-wrap gap-2">
                {gammeStatistiqueButtons.map(([value, count]) => (
                  <Link
                    key={value}
                    href={`/stock/matiere-premiere/statistique?gammeStatistique=${encodeURIComponent(value)}`}
                    prefetch={false}
                    className={`rounded-full px-4 py-2 text-sm font-semibold shadow-sm transition hover:opacity-90 ${
                      gammeStatistique === value
                        ? "bg-violet-600 text-white ring-2 ring-violet-900/20"
                        : "bg-violet-50 text-violet-900 hover:bg-violet-100"
                    }`}
                  >
                    {value} <span className="opacity-70">({count})</span>
                  </Link>
                ))}
              </div>
            </section>

            {gammeStatistique === "" ? (
              <>
                {articlesSansGamme.length > 0 ? (
                  <section className="rounded-[1.75rem] border border-amber-200 bg-amber-50/60 p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
                    <p className="text-sm font-semibold text-amber-900">
                      {articlesSansGamme.length} article(s) matiere premiere sans Gamme Statistique
                    </p>
                  </section>
                ) : null}
                <section className="rounded-[1.75rem] border border-black/5 bg-white p-8 text-center shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
                  <p className="text-sm text-slate-600">
                    Choisis une gamme statistique ci-dessus pour voir son tableau.
                  </p>
                </section>
              </>
            ) : rowsWithLive.length > 0 ? (
              <>
                <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
                  <p className="text-lg font-bold text-red-700">
                    {gammeStatistique} mis a jour le {todayLabel}
                  </p>
                  <p className="mt-1 text-sm font-semibold text-red-700">
                    Date: {todayLabel} Stock supérieur à 1an de conso noté en rouge
                  </p>
                </section>

                <RapportTable
                  gammeStatistique={gammeStatistique}
                  rows={rowsWithLive}
                  canEdit={canEdit}
                  saveAction={saveRapportGammeStatistiqueAction}
                  addAction={addRapportGammeStatistiqueRowAction}
                  articleOptions={articleOptionsForGamme(allArticles, rowsWithLive)}
                />
              </>
            ) : (
              <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
                <div className="max-h-[75vh] overflow-auto">
                  <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
                    <thead className="bg-slate-50 text-slate-950">
                      <tr>
                        <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Article</th>
                        <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Categorie</th>
                        <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Unite</th>
                        <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Gamme</th>
                        <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Stock min</th>
                        <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Stock max</th>
                      </tr>
                    </thead>
                    <tbody>
                      {articlesForSelected.map((article) => (
                        <tr key={article.id} className="border-t border-slate-100">
                          <td className="px-6 py-4 font-medium text-slate-900">{article.nom_article}</td>
                          <td className="px-6 py-4 text-slate-600">{article.categorie || "-"}</td>
                          <td className="px-6 py-4 text-slate-600">{article.unite || "-"}</td>
                          <td className="px-6 py-4 text-slate-600">{article.gamme || "-"}</td>
                          <td className="px-6 py-4 text-slate-600">{article.min_stock ?? "-"}</td>
                          <td className="px-6 py-4 text-slate-600">{article.max_stock ?? "-"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </main>
  );
}
