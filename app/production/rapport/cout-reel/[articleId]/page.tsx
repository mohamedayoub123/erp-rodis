import Link from "next/link";
import { notFound } from "next/navigation";
import { unstable_noStore as noStore } from "next/cache";
import { supabaseServer } from "@/lib/supabase-server";
import { canViewPageUser, canVoirPrixUser, getCurrentStockUser } from "@/lib/stock-auth";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { computeCoutReelArticle } from "@/lib/cout-production-reel";
import { MonthPicker } from "./month-picker";
import { Calcul, ChargeGeneraleParMois, lignesCalcul } from "./calcul";
import { fetchAllVracEntries, fetchAllCartonEntries } from "@/app/production/suivi/data";
import { monthLabel } from "@/lib/mois";
import { formaterFcfaOuTiret as formatFcfa } from "@/lib/formats";

// Cartons affiches entiers : la saisie par casiers de "Entree par ligne" donne des
// fractions de carton (le dernier carton pas encore plein). Le vrac reste en kg
// avec ses decimales ; les couts sont calcules sur les quantites exactes.
function formatQuantite(quantite: number, unite: "kg" | "carton"): string {
  return (unite === "carton" ? Math.round(quantite) : quantite).toLocaleString("fr-FR");
}

async function fetchProgrammeLigneIds(articleId: number): Promise<number[]> {
  const ids: number[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("programme_lignes")
      .select("id")
      .eq("article_id", articleId)
      .eq("exclu_rapports", false)
      .range(from, from + pageSize - 1);

    if (error) break;
    const chunk = (data ?? []) as { id: number }[];
    ids.push(...chunk.map((r) => r.id));
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return ids;
}

type SearchParams = Promise<{ date_from?: string; date_to?: string; months?: string | string[]; code?: string }>;

export default async function CoutReelArticlePage({
  params,
  searchParams,
}: {
  params: Promise<{ articleId: string }>;
  searchParams: SearchParams;
}) {
  noStore();
  const { articleId } = await params;
  const articleIdNumber = Number(articleId);
  if (!articleIdNumber) {
    notFound();
  }

  const currentUser = await getCurrentStockUser();
  const canVoirPrix = await canVoirPrixUser(currentUser);
  const voirCharges = canVoirPrix && (await canViewPageUser(currentUser, "chargesHub"));

  const { data: articleData } = await supabaseServer
    .from("articles")
    .select("id, nom_article, nature")
    .eq("id", articleIdNumber)
    .maybeSingle();

  if (!articleData) {
    notFound();
  }
  const article = articleData as { id: number; nom_article: string; nature: string | null };
  const nature = article.nature === "vrac" ? "vrac" : "fini";

  const sp = await searchParams;
  const monthsParam = sp.months;
  const selectedMonths = Array.isArray(monthsParam) ? monthsParam : monthsParam ? [monthsParam] : [];
  // Sans filtre explicite : tout l'historique (jamais restreint au mois en
  // cours par defaut) - demande explicite, voir un lot deja fabrique ne
  // devrait jamais dependre d'avoir pense a cocher le bon mois.
  const dateFrom = (sp.date_from || "").trim();
  const dateTo = (sp.date_to || "").trim();

  const selectedCode = (sp.code || "").trim();

  const periode =
    selectedMonths.length > 0
      ? { months: selectedMonths, code: selectedCode || undefined }
      : { dateFrom: dateFrom || undefined, dateTo: dateTo || undefined, code: selectedCode || undefined };

  // Les listes des filtres (mois, lots) et le calcul sont independants : lus en meme temps.
  const [entriesAll, result] = await Promise.all([
    fetchProgrammeLigneIds(articleIdNumber).then((ligneIds) =>
      nature === "vrac" ? fetchAllVracEntries(ligneIds) : fetchAllCartonEntries(ligneIds)
    ),
    canVoirPrix ? computeCoutReelArticle(articleIdNumber, periode) : null,
  ]);
  const availableMonths = [...new Set(entriesAll.map((e) => e.date_jour.slice(0, 7)))].sort();
  const availableCodes = [...new Set(entriesAll.map((e) => e.code))].sort();
  const calculs = result ? lignesCalcul(result) : null;

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#edf8ff_0%,#f8fcff_48%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">ERP Rodis</p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">{article.nom_article}</h1>
              <p className="mt-2 text-sm text-slate-600">Cout de revient reel sur la periode choisie.</p>
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/production/rapport/cout-reel" label="Autre article" />
              <RefreshButton />
            </div>
          </div>
        </section>

        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <form className="grid gap-4">
            <div className="grid gap-3 sm:grid-cols-4">
              <label className="grid gap-1 text-xs font-semibold text-slate-500">
                Du
                <input
                  type="date"
                  name="date_from"
                  defaultValue={dateFrom}
                  className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                />
              </label>
              <label className="grid gap-1 text-xs font-semibold text-slate-500">
                Au
                <input
                  type="date"
                  name="date_to"
                  defaultValue={dateTo}
                  className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                />
              </label>
              <label className="grid gap-1 text-xs font-semibold text-slate-500">
                Lot / code (optionnel)
                <input
                  type="text"
                  name="code"
                  list="codes-disponibles"
                  defaultValue={selectedCode}
                  placeholder="Tous les lots"
                  className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                />
                <datalist id="codes-disponibles">
                  {availableCodes.map((code) => (
                    <option key={code} value={code} />
                  ))}
                </datalist>
              </label>
              <div className="flex items-end gap-3">
                <button type="submit" className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white">
                  Filtrer
                </button>
                <Link
                  href={`/production/rapport/cout-reel/${articleIdNumber}`}
                  className="rounded-2xl border border-slate-200 px-5 py-3 text-center text-sm font-semibold text-slate-700"
                >
                  Effacer
                </Link>
              </div>
            </div>

            {availableMonths.length > 0 ? (
              <MonthPicker availableMonths={availableMonths} selectedMonths={selectedMonths} />
            ) : (
              <p className="text-sm text-slate-500">Aucune production reelle enregistree pour cet article.</p>
            )}
          </form>
        </section>

        {!canVoirPrix ? (
          <section className="rounded-[1.75rem] border border-black/5 bg-white p-8 text-center text-sm text-slate-500 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            La visibilite des prix est reservee - demande l&apos;acces a un administrateur si besoin.
          </section>
        ) : result ? (
          <>
            <section className="rounded-[2rem] border border-black/5 bg-white p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
              <h2 className="mb-4 text-sm font-bold uppercase tracking-wide text-slate-500">Cout de revient reel</h2>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <p className="text-xs font-semibold text-slate-500">
                    Quantite reellement produite ({result.uniteQuantite === "kg" ? "kg" : "cartons"})
                  </p>
                  <p className="mt-1 text-xl font-black text-slate-900">
                    {formatQuantite(result.quantiteTotaleProduite, result.uniteQuantite)}
                  </p>
                  {calculs ? <Calcul lignes={calculs.quantite} /> : null}
                </div>
                {result.nature === "fini" ? (
                  <div>
                    <p className="text-xs font-semibold text-slate-500">Cout vrac reel</p>
                    <p className="mt-1 text-xl font-black text-slate-900">{formatFcfa(result.coutVracReel)}</p>
                    {calculs ? <Calcul lignes={calculs.vrac} /> : null}
                  </div>
                ) : null}
                {result.nature === "fini" ? (
                  <div>
                    <p className="text-xs font-semibold text-slate-500">Cout conditionnement reel</p>
                    <p className="mt-1 text-xl font-black text-slate-900">
                      {formatFcfa(result.coutConditionnementReel)}
                    </p>
                  {calculs ? <Calcul lignes={calculs.conditionnement} /> : null}
                  </div>
                ) : (
                  <div>
                    <p className="text-xs font-semibold text-slate-500">Cout vrac reel</p>
                    <p className="mt-1 text-xl font-black text-slate-900">{formatFcfa(result.coutVracReel)}</p>
                    {calculs ? <Calcul lignes={calculs.vrac} /> : null}
                  </div>
                )}
                <div>
                  <p className="text-xs font-semibold text-slate-500">Cout electricite</p>
                  <p className="mt-1 text-xl font-black text-slate-900">{formatFcfa(result.coutElectricite)}</p>
                  {calculs ? <Calcul lignes={calculs.electricite} /> : null}
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-500">Cout journaliers</p>
                  <p className="mt-1 text-xl font-black text-slate-900">{formatFcfa(result.coutJournaliers)}</p>
                  {calculs ? <Calcul lignes={calculs.journaliers} /> : null}
                </div>
                {result.nature === "fini" ? (
                  <div>
                    <p className="text-xs font-semibold text-slate-500">Charge generale (usine, par jour/carton)</p>
                    <p className="mt-1 text-xl font-black text-slate-900">{formatFcfa(result.coutChargeGenerale)}</p>
                  {calculs ? <Calcul lignes={calculs.chargeGenerale} /> : null}
                  </div>
                ) : null}
                <div>
                  <p className="text-xs font-semibold text-slate-500">Cout total</p>
                  <p className="mt-1 text-xl font-black text-slate-900">{formatFcfa(result.coutTotal)}</p>
                  {calculs ? <Calcul lignes={calculs.total} /> : null}
                </div>
                {result.nature === "fini" ? (
                  <div>
                    <p className="text-xs font-semibold text-slate-500">Cout par carton</p>
                    <p className="mt-1 text-xl font-black text-slate-900">
                      {result.coutParCarton !== null
                        ? `${result.coutParCarton.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} FCFA`
                        : "-"}
                    </p>
                  {calculs ? <Calcul lignes={calculs.parCarton} /> : null}
                  </div>
                ) : null}
                {result.nature === "fini" ? (
                  <div>
                    <p className="text-xs font-semibold text-slate-500">Cout par piece</p>
                    <p className="mt-1 text-xl font-black text-slate-900">
                      {result.coutParPiece !== null
                        ? `${result.coutParPiece.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} FCFA`
                        : "-"}
                    </p>
                  {calculs ? <Calcul lignes={calculs.parPiece} /> : null}
                  </div>
                ) : null}
                <div>
                  <p className="text-xs font-semibold text-slate-500">Cout par gramme</p>
                  <p className="mt-1 text-xl font-black text-slate-900">
                    {result.coutParGramme !== null
                      ? `${result.coutParGramme.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} FCFA`
                      : "-"}
                  </p>
                  {calculs ? <Calcul lignes={calculs.parGramme} /> : null}
                </div>
                {result.nature === "fini" ? (
                  <div>
                    <p className="text-xs font-semibold text-slate-500">Prix de vente par gramme</p>
                    <p className="mt-1 text-xl font-black text-slate-900">
                      {result.prixVenteParGramme !== null
                        ? `${result.prixVenteParGramme.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} FCFA`
                        : "-"}
                    </p>
                  {calculs ? <Calcul lignes={calculs.venteParGramme} /> : null}
                  </div>
                ) : null}
                {result.nature === "fini" ? (
                  <div>
                    <p className="text-xs font-semibold text-slate-500">Marge par gramme</p>
                    <p
                      className={`mt-1 text-xl font-black ${
                        result.margeParGramme !== null && result.margeParGramme < 0
                          ? "text-red-600"
                          : "text-emerald-700"
                      }`}
                    >
                      {result.margeParGramme !== null
                        ? `${result.margeParGramme.toLocaleString("fr-FR", { maximumFractionDigits: 2, signDisplay: "always" })} FCFA`
                        : "-"}
                    </p>
                  {calculs ? <Calcul lignes={calculs.margeParGramme} /> : null}
                  </div>
                ) : null}
                {result.nature === "fini" ? (
                  <div>
                    <p className="text-xs font-semibold text-slate-500">
                      {result.margeTotale !== null && result.margeTotale < 0 ? "Perte totale" : "Gain total"}
                    </p>
                    <p
                      className={`mt-1 text-xl font-black ${
                        result.margeTotale !== null && result.margeTotale < 0 ? "text-red-600" : "text-emerald-700"
                      }`}
                    >
                      {result.margeTotale !== null ? formatFcfa(Math.abs(result.margeTotale)) : "-"}
                    </p>
                  {calculs ? <Calcul lignes={calculs.margeTotale} /> : null}
                  </div>
                ) : null}
              </div>
              {voirCharges ? <ChargeGeneraleParMois result={result} /> : null}
            </section>

            {result.detailParMois.length > 0 ? (
              <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
                <div className="border-b border-slate-100 px-6 py-4">
                  <h2 className="text-lg font-bold text-slate-900">Detail par mois</h2>
                </div>
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-6 py-3 font-semibold">Mois</th>
                      <th className="px-6 py-3 font-semibold">
                        Quantite ({result.uniteQuantite === "kg" ? "kg" : "cartons"})
                      </th>
                      <th className="px-6 py-3 font-semibold">Cout</th>
                      <th className="px-6 py-3 font-semibold">Cout par gramme</th>
                      {result.nature === "fini" ? (
                        <>
                          <th className="px-6 py-3 font-semibold">Vente</th>
                          <th className="px-6 py-3 font-semibold">Marge</th>
                        </>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {result.detailParMois.map((row) => (
                      <tr key={row.mois} className="border-t border-slate-100">
                        <td className="px-6 py-3 font-medium text-slate-900">{monthLabel(row.mois)}</td>
                        <td className="px-6 py-3 text-slate-600">{formatQuantite(row.quantite, result.uniteQuantite)}</td>
                        <td className="px-6 py-3 text-slate-600">{formatFcfa(row.coutTotal)}</td>
                        <td className="px-6 py-3 text-slate-600">
                          {row.coutParGramme !== null
                            ? `${row.coutParGramme.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} FCFA`
                            : "-"}
                        </td>
                        {result.nature === "fini" ? (
                          <>
                            <td className="px-6 py-3 text-slate-600">{formatFcfa(row.vente)}</td>
                            <td
                              className={`px-6 py-3 font-semibold ${
                                row.marge !== null && row.marge < 0 ? "text-red-600" : "text-emerald-700"
                              }`}
                            >
                              {formatFcfa(row.marge)}
                            </td>
                          </>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ) : null}
          </>
        ) : null}
      </div>
    </main>
  );
}
