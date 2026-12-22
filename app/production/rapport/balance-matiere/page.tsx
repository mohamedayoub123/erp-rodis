import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { SearchableFilterInput } from "@/app/_components/searchable-filter-input";
import {
  buildPdLabelByCode,
  fetchAllCartonEntries,
  fetchAllCodeTermineRows,
  fetchAllEmballageEntries,
  fetchAllProgrammeLignes,
  fetchAllVracEntries,
  fetchArticleKgFactorsByIds,
} from "../../suivi/data";
import { formatDate, formatQty } from "../../suivi/calcul";
import { StatutBadge } from "@/app/_components/statut-production-badge";
import { ilYaTroisMois } from "@/lib/dates";
import { clesCodesTermines } from "@/lib/repartition-par-code";
import { lireVracsDonnes } from "@/lib/cartons-par-code-vrac";
import { fetchPoidsReelByLigneCode } from "../lectures";
import { calculerBalanceMatiere } from "./calcul";

// Ecart matiere = Vrac fabrique - Carton fabrique converti (kg). Colore
// seulement quand l'ecart (en % du vrac fabrique) sort d'une fourchette
// normale de process (perte ou gain matiere inhabituel) - simple repere
// visuel, pas une alerte qualite formelle. "flagEligible" = le
// conditionnement de ce code est fini (naturellement ou via "Fin
// programme") - sans ce garde-fou, un code dont le vrac est deja fait mais
// dont le carton n'a simplement pas encore demarre afficherait "100% de
// perte" en rouge en permanence, ce qui serait juste du bruit pour un code
// normalement en cours (verifie sur des donnees reelles : tres frequent).
function EcartMatiereCell({
  ecartKg,
  ecartPct,
  flagEligible,
}: {
  ecartKg: number | null;
  ecartPct: number | null;
  flagEligible: boolean;
}) {
  if (ecartKg === null) {
    return <td className="px-4 py-3 text-slate-400">-</td>;
  }

  const absPct = ecartPct === null ? null : Math.abs(ecartPct);
  const className =
    flagEligible && absPct !== null && absPct > 10
      ? "font-semibold text-red-700"
      : flagEligible && absPct !== null && absPct > 5
        ? "font-semibold text-amber-700"
        : "text-slate-600";

  return (
    <td className={`px-4 py-3 ${className}`}>
      {formatQty(ecartKg)}
      {ecartPct !== null ? (
        <span className="ml-1 text-xs font-normal text-slate-400">({formatQty(ecartPct)}%)</span>
      ) : null}
    </td>
  );
}

const PAGE_SIZE = 200;

type SearchParams = Promise<{
  produit?: string;
  code?: string;
  page?: string;
  date_debut?: string;
  date_fin?: string;
}>;

export default async function RapportBalanceMatierePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  noStore();
  const params = await searchParams;
  const produitFilter = (params.produit || "").trim().toLowerCase();
  const codeFilter = (params.code || "").trim().toLowerCase();
  const dateDebutFilter = (params.date_debut || "").trim();
  const dateFinFilter = (params.date_fin || "").trim();
  const hasFilters = Boolean(produitFilter || codeFilter || dateDebutFilter || dateFinFilter);
  const currentPage = Math.max(1, Number(params.page || "1") || 1);

  // Meme raisonnement que Rapport Ecarts : sans recherche, fenetre par
  // defaut de 3 mois (perf) - toute recherche (produit ou date) repasse sans
  // borne pour que la repartition par code (familles de lignes qui
  // partagent un lot) reste juste sur tout l'historique, puis filtre par
  // date seulement a l'affichage plus bas.
  const sinceDate = hasFilters ? undefined : ilYaTroisMois();

  const [{ rows: lignes }, vracEntries, cartonEntries, emballageEntries, pdLabelByCode] =
    await Promise.all([
      fetchAllProgrammeLignes({ sinceDate }),
      fetchAllVracEntries(),
      fetchAllCartonEntries(),
      fetchAllEmballageEntries(),
      buildPdLabelByCode(),
    ]);

  const codeTermineRows = await fetchAllCodeTermineRows(lignes.map((ligne) => ligne.id));
  const articleFactors = await fetchArticleKgFactorsByIds(lignes.map((ligne) => ligne.article_id));
  const poidsReelByKey = await fetchPoidsReelByLigneCode(lignes.map((ligne) => ligne.id));

  const allRows = calculerBalanceMatiere({
    vracsDonnes: await lireVracsDonnes(),
    lignes,
    vracEntries,
    cartonEntries,
    emballageEntries,
    pdLabelByCode,
    terminatedCodes: clesCodesTermines(codeTermineRows),
    articleFactors,
    poidsReelByKey,
  });

  const produitOptions = [...new Set(allRows.map((row) => row.produit).filter((p) => p && p !== "-"))]
    .sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }))
    .map((label, id) => ({ id, label }));
  const codeOptions = [...new Set(allRows.map((row) => row.code).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "fr", { numeric: true }))
    .map((label, id) => ({ id, label }));

  const rows = allRows
    .filter((row) => {
      // Uniquement le vrac+conditionnement reellement termines (naturellement
      // ou via "Fin programme") - un code "En cours"/"Pas commence" n'a pas
      // fini de consommer son vrac, donc l'ecart matiere serait trompeur.
      if (row.statut !== "Termine" && row.statut !== "Termine Manuel") return false;
      // Code sans rien a comparer (jamais rien commande ni fabrique) - passe
      // trivialement le test "0 <= 0" mais n'a rien a montrer dans le rapport.
      if (row.vracDemande <= 0 && row.vracFabrique <= 0 && row.cartonFabrique <= 0) return false;
      if (produitFilter && !row.produit.toLowerCase().includes(produitFilter)) return false;
      if (codeFilter && !row.code.toLowerCase().includes(codeFilter)) return false;
      if (dateDebutFilter && row.date < dateDebutFilter) return false;
      if (dateFinFilter && row.date > dateFinFilter) return false;
      return true;
    })
    .sort((a, b) => {
      const pdCompare = b.pd.localeCompare(a.pd, "fr", { numeric: true });
      if (pdCompare !== 0) return pdCompare;
      const dateCompare = a.date.localeCompare(b.date);
      if (dateCompare !== 0) return dateCompare;
      return a.code.localeCompare(b.code, "fr", { numeric: true });
    });

  // KPI globaux sur TOUTES les lignes filtrees (rows, pas juste la page
  // affichee) - "vrac tire" = le vrac reellement consomme pour remplir les
  // cartons (carton fabrique converti en kg), donc different du vrac
  // fabrique reel (vracFabrique) : l'ecart commande/tire montre le manque
  // global entre ce qui etait prevu et ce qui a vraiment ete tire en carton.
  const totalVracCommande = rows.reduce((sum, row) => sum + row.vracDemande, 0);
  const totalVracFabrique = rows.reduce((sum, row) => sum + row.vracFabrique, 0);
  const totalCartonVracTire = rows.reduce((sum, row) => sum + (row.cartonFabriqueKg ?? 0), 0);
  const ecartCommandeTire = totalVracCommande - totalCartonVracTire;
  const ecartCommandeTirePct =
    totalVracCommande > 0 ? (ecartCommandeTire / totalVracCommande) * 100 : null;

  const totalRows = rows.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / PAGE_SIZE));
  const from = (currentPage - 1) * PAGE_SIZE;
  const pagedRows = rows.slice(from, from + PAGE_SIZE);

  const buildPageHref = (page: number) => {
    const qs = new URLSearchParams();
    qs.set("page", String(page));
    if (params.produit) qs.set("produit", params.produit);
    if (params.code) qs.set("code", params.code);
    if (params.date_debut) qs.set("date_debut", params.date_debut);
    if (params.date_fin) qs.set("date_fin", params.date_fin);
    return `/production/rapport/balance-matiere?${qs.toString()}`;
  };

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#edf8ff_0%,#f8fcff_48%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">
                ERP Rodis
              </p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">
                Rapport Balance Matiere
              </h1>
              <p className="mt-2 text-sm text-slate-600">
                Par code : vrac fabrique (kg) compare au carton fabrique converti en kg
                (piece par carton x poids saisi a l&apos;Entree, sinon la contenance de l&apos;article), et l&apos;ecart matiere entre les deux.
              </p>
              {sinceDate ? (
                <p className="mt-1 text-xs text-slate-400">
                  Affiche les 3 derniers mois par defaut - cherche un produit ou une date pour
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
            <SearchableFilterInput
              name="produit"
              defaultValue={params.produit || ""}
              options={produitOptions}
              placeholder="Produit"
            />
            <SearchableFilterInput
              name="code"
              defaultValue={params.code || ""}
              options={codeOptions}
              placeholder="Code"
            />
            <button
              type="submit"
              className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white"
            >
              Filtrer
            </button>
            {hasFilters ? (
              <Link
                href="/production/rapport/balance-matiere"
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

        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-[1.75rem] border border-black/5 bg-amber-50 p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-amber-700">
              Total vrac commande
            </p>
            <p className="mt-2 text-3xl font-black text-amber-900">{formatQty(totalVracCommande)} kg</p>
          </div>
          <div className="rounded-[1.75rem] border border-black/5 bg-amber-50 p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-amber-700">
              Total vrac fabrique
            </p>
            <p className="mt-2 text-3xl font-black text-amber-900">{formatQty(totalVracFabrique)} kg</p>
          </div>
          <div className="rounded-[1.75rem] border border-black/5 bg-sky-50 p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-sky-700">
              Total carton (vrac tire)
            </p>
            <p className="mt-2 text-3xl font-black text-sky-900">{formatQty(totalCartonVracTire)} kg</p>
          </div>
          <div className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">
              Ecart commande - tire
            </p>
            <p
              className={`mt-2 text-3xl font-black ${
                ecartCommandeTire > 0 ? "text-red-700" : "text-emerald-700"
              }`}
            >
              {formatQty(ecartCommandeTire)} kg
              {ecartCommandeTirePct !== null ? (
                <span className="ml-1 text-base font-semibold text-slate-400">
                  ({formatQty(ecartCommandeTirePct)}%)
                </span>
              ) : null}
            </p>
          </div>
        </section>

        {rows.length === 0 ? (
          <div className="rounded-[1.75rem] border border-black/5 bg-white p-8 text-center text-sm text-slate-500 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            {hasFilters ? "Aucun resultat pour ce filtre." : "Aucun code programme pour le moment."}
          </div>
        ) : (
          <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <div className="max-h-[75vh] overflow-auto">
              <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
                <thead className="text-slate-950">
                  <tr>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Statut</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Date programme</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Code</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Programme (PD)</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Produit</th>
                    <th className="sticky top-0 z-10 bg-amber-50 px-4 py-3 font-semibold text-amber-800">
                      Vrac demande (kg)
                    </th>
                    <th className="sticky top-0 z-10 bg-amber-50 px-4 py-3 font-semibold text-amber-800">
                      Vrac fabrique (kg)
                    </th>
                    <th className="sticky top-0 z-10 bg-sky-50 px-4 py-3 font-semibold text-sky-800">
                      Carton fabrique (unites)
                    </th>
                    <th className="sticky top-0 z-10 bg-sky-50 px-4 py-3 font-semibold text-sky-800">
                      Carton fabrique converti (kg)
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">
                      Ecart matiere (kg)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {pagedRows.map((row) => (
                    <tr key={row.key} className="border-t border-slate-100">
                      <td className="px-4 py-3">
                        <StatutBadge statut={row.statut} />
                      </td>
                      <td className="px-4 py-3 text-slate-600">{formatDate(row.date)}</td>
                      <td className="px-4 py-3 font-medium text-slate-900">
                        {row.code}
                        {row.programmes ? (
                          <span className="block text-xs font-normal text-slate-400">cartons du programme {row.programmes}</span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-slate-600">{row.pd}</td>
                      <td className="px-4 py-3 text-slate-600">{row.produit}</td>
                      <td className="bg-amber-50/30 px-4 py-3 text-slate-600">{formatQty(row.vracDemande)}</td>
                      <td className="bg-amber-50/30 px-4 py-3 text-slate-600">{formatQty(row.vracFabrique)}</td>
                      <td className="bg-sky-50/30 px-4 py-3 text-slate-600">{Math.round(row.cartonFabrique)}</td>
                      <td className="bg-sky-50/30 px-4 py-3 text-slate-600">
                        {row.cartonFabriqueKg === null ? "-" : formatQty(row.cartonFabriqueKg)}
                      </td>
                      <EcartMatiereCell
                        ecartKg={row.ecartMatiereKg}
                        ecartPct={row.ecartPct}
                        flagEligible={row.cartonOk}
                      />
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {totalRows > 0 ? (
          <div className="flex items-center justify-between rounded-[1.75rem] border border-black/5 bg-white px-6 py-4 text-sm shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <p className="text-slate-500">
              Codes {from + 1} a {Math.min(from + PAGE_SIZE, totalRows)} sur {totalRows}
            </p>

            <div className="flex gap-3">
              <Link
                href={buildPageHref(Math.max(1, currentPage - 1))}
                className={`rounded-full px-4 py-2 font-semibold ${
                  currentPage === 1
                    ? "pointer-events-none bg-slate-100 text-slate-400"
                    : "bg-slate-950 text-white"
                }`}
              >
                Precedent
              </Link>
              <Link
                href={buildPageHref(Math.min(totalPages, currentPage + 1))}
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
      </div>
    </main>
  );
}
