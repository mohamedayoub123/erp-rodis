import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { DeleteProgrammeLigneButton } from "../../suivi/dashboard/delete-programme-ligne-button";
import { SearchableFilterInput } from "@/app/_components/searchable-filter-input";
import { matchesArticleSearch } from "@/lib/article-search";
import { canDeletePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import {
  buildPdLabelByCode,
  fetchAllCartonEntries,
  fetchAllCodeTermineRows,
  fetchAllEmballageEntries,
  fetchAllProgrammeLignes,
  fetchAllVracEntries,
} from "../../suivi/data";
import { formatDate, formatQty } from "../../suivi/calcul";
import { StatutBadge } from "@/app/_components/statut-production-badge";
import { ilYaTroisMois } from "@/lib/dates";
import { clesCodesTermines, type Statut } from "@/lib/repartition-par-code";
import { lireVracsDonnes } from "@/lib/cartons-par-code-vrac";
import { deleteProgrammeLigneRapportAction } from "./actions";
import { calculerEcarts } from "./calcul";

function DiffCell({ value, whole }: { value: number; whole?: boolean }) {
  const rounded = whole ? Math.round(value) : formatQty(value);
  const className =
    rounded > 0
      ? "font-semibold text-amber-700"
      : rounded < 0
        ? "font-semibold text-sky-700"
        : "text-emerald-700";

  return <td className={`px-4 py-3 ${className}`}>{rounded}</td>;
}

const DEFAULT_PAGE_SIZE = 200;
const PAGE_SIZE_OPTIONS = [200, 500, 1000] as const;
const STATUT_OPTIONS: Statut[] = ["Termine", "Termine Manuel", "En cours", "Pas commence"];

type SearchParams = Promise<{
  code?: string;
  pd?: string;
  produit?: string;
  page?: string;
  taille?: string;
  statut?: string | string[];
  date_debut?: string;
  date_fin?: string;
}>;

export default async function RapportEcartsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  noStore();
  const params = await searchParams;
  const currentUser = await getCurrentStockUser();
  const canDelete = await canDeletePageUser(currentUser, "productionRapportEcarts");
  const codeFilter = (params.code || "").trim().toLowerCase();
  const pdFilter = (params.pd || "").trim().toLowerCase();
  const produitFilter = (params.produit || "").trim().toLowerCase();
  const statutParam = Array.isArray(params.statut) ? params.statut : params.statut ? [params.statut] : [];
  const statutFilter = new Set(statutParam.filter((s): s is Statut => STATUT_OPTIONS.includes(s as Statut)));
  const dateDebutFilter = (params.date_debut || "").trim();
  const dateFinFilter = (params.date_fin || "").trim();
  const hasSearchFilters = Boolean(codeFilter || pdFilter || produitFilter || dateDebutFilter || dateFinFilter);
  const hasFilters = hasSearchFilters || statutFilter.size > 0;
  const currentPage = Math.max(1, Number(params.page || "1") || 1);
  const pageSizeChoice: number | "tout" =
    params.taille === "tout"
      ? "tout"
      : PAGE_SIZE_OPTIONS.includes(Number(params.taille) as (typeof PAGE_SIZE_OPTIONS)[number])
        ? Number(params.taille)
        : DEFAULT_PAGE_SIZE;

  // Sans recherche, on se limite aux 3 derniers mois par defaut - une
  // recherche par code/PD/date repasse sans borne pour retrouver du vieux
  // (un filtre par date ne se contente pas de resserrer cette fenetre : une
  // ligne partage parfois un code avec une autre ligne plus ancienne, il
  // faut donc TOUJOURS repartir de l'historique complet pour que la
  // repartition entre lignes reste juste, puis filtrer par date seulement
  // a l'affichage, plus bas). Le filtre Statut ne change pas cette fenetre
  // (c'est un filtre d'affichage, pas une recherche de vieux code).
  const sinceDate = hasSearchFilters ? undefined : ilYaTroisMois();

  const [{ rows: lignes }, vracEntries, cartonEntries, emballageEntries, pdLabelByCode] =
    await Promise.all([
      fetchAllProgrammeLignes({ sinceDate }),
      fetchAllVracEntries(),
      fetchAllCartonEntries(),
      fetchAllEmballageEntries(),
      buildPdLabelByCode(),
    ]);

  // Le bouton "Terminer" du Dashboard enregistre desormais la fin PAR CODE
  // dans production_code_termine (voir markVracTermineAction), plus au
  // niveau de toute la ligne - sans ce check, un code termine sur le
  // Dashboard restait affiche "En cours" ici (ligne.vrac_termine ne bouge
  // jamais pour une fin par code), pendant que les autres codes de la meme
  // ligne restaient - a raison - non termines.
  const codeTermineRows = await fetchAllCodeTermineRows(lignes.map((ligne) => ligne.id));
  const allRows = calculerEcarts({
    lignes,
    vracEntries,
    cartonEntries,
    emballageEntries,
    pdLabelByCode,
    terminatedCodes: clesCodesTermines(codeTermineRows),
    vracsDonnes: await lireVracsDonnes(),
  });

  const codeOptions = [...new Set(allRows.map((row) => row.code))]
    .sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }))
    .map((label, id) => ({ id, label }));
  const pdOptions = [...new Set(allRows.map((row) => row.pd).filter((pd) => pd && pd !== "-"))]
    .sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }))
    .map((label, id) => ({ id, label }));

  // Produit : meme recherche que la liste deroulante (chaque mot tape commence
  // un mot du nom, dans n'importe quel ordre) OU le texte tape se trouve tel
  // quel dans le nom (ex: "herapy" trouve "THERAPY").
  const produitOptions = [
    ...new Set(allRows.map((row) => row.produit.trim()).filter((produit) => produit && produit !== "-")),
  ]
    .sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }))
    .map((label, id) => ({ id, label }));

  const rows = allRows
    .filter((row) => {
      if (codeFilter && !row.code.toLowerCase().includes(codeFilter)) return false;
      if (pdFilter && !row.pd.toLowerCase().includes(pdFilter)) return false;
      if (
        produitFilter &&
        !matchesArticleSearch(row.produit, produitFilter) &&
        !row.produit.toLowerCase().includes(produitFilter)
      ) {
        return false;
      }
      if (statutFilter.size > 0 && !statutFilter.has(row.statut)) return false;
      if (dateDebutFilter && row.date < dateDebutFilter) return false;
      if (dateFinFilter && row.date > dateFinFilter) return false;
      return true;
    })
    // Organise par PD, le PLUS RECENT en premier (PD16 avant PD1 - tri
    // numeric-aware inverse pour ne pas classer PD10 avant PD2) - les codes
    // recents sont ceux qui interessent en priorite, pas la peine de
    // cliquer "Suivant" plusieurs fois pour les voir. Les codes sans PD
    // ("-", jamais enregistres via Ravitailleur/Dispatcher) tombent
    // naturellement en dernier avec ce tri inverse. Date puis code en
    // departage a l'interieur d'un meme PD.
    .sort((a, b) => {
      const pdCompare = b.pd.localeCompare(a.pd, "fr", { numeric: true });
      if (pdCompare !== 0) return pdCompare;
      const dateCompare = a.date.localeCompare(b.date);
      if (dateCompare !== 0) return dateCompare;
      return a.code.localeCompare(b.code, "fr", { numeric: true });
    });

  // Avec des milliers de codes, tout rendre d'un coup fait exploser le
  // temps de rendu et la memoire - meme filtre pagine que les autres
  // grosses listes de l'appli (/stock, /historique-programme...). "Tout"
  // reste possible via le selecteur de taille pour qui veut tout voir d'un
  // coup malgre ce cout.
  const totalRows = rows.length;
  const effectivePageSize = pageSizeChoice === "tout" ? Math.max(totalRows, 1) : pageSizeChoice;
  const totalPages = Math.max(1, Math.ceil(totalRows / effectivePageSize));
  const from = (currentPage - 1) * effectivePageSize;
  const pagedRows = rows.slice(from, from + effectivePageSize);

  const buildPageHref = (page: number) => {
    const qs = new URLSearchParams();
    qs.set("page", String(page));
    if (params.taille) qs.set("taille", params.taille);
    if (params.code) qs.set("code", params.code);
    if (params.pd) qs.set("pd", params.pd);
    if (params.produit) qs.set("produit", params.produit);
    if (params.date_debut) qs.set("date_debut", params.date_debut);
    if (params.date_fin) qs.set("date_fin", params.date_fin);
    for (const statut of statutFilter) qs.append("statut", statut);
    return `/production/rapport/ecarts?${qs.toString()}`;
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
                Rapport Ecarts Production
              </h1>
              <p className="mt-2 text-sm text-slate-600">
                Par code : vrac et carton demandes vs fabriques, et ecart entre ce qui a ete
                conditionne (carton) et ce qui a ete emballe.
              </p>
              {sinceDate ? (
                <p className="mt-1 text-xs text-slate-400">
                  Affiche les 3 derniers mois par defaut - cherche un code, un PD ou un
                  produit pour retrouver plus ancien.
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
          <form className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto_auto]">
            <SearchableFilterInput
              name="code"
              defaultValue={params.code || ""}
              options={codeOptions}
              placeholder="Code (N Lot)"
            />
            <SearchableFilterInput
              name="pd"
              defaultValue={params.pd || ""}
              options={pdOptions}
              placeholder="N programme (PD1, PD2...)"
            />
            <SearchableFilterInput
              name="produit"
              defaultValue={params.produit || ""}
              options={produitOptions}
              placeholder="Produit"
            />
            <button
              type="submit"
              className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white"
            >
              Filtrer
            </button>
            {hasFilters ? (
              <Link
                href="/production/rapport/ecarts"
                className="rounded-2xl border border-slate-200 px-5 py-3 text-center text-sm font-semibold text-slate-700"
              >
                Effacer
              </Link>
            ) : null}

            <div className="flex flex-wrap items-end gap-4 sm:col-span-5">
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

            <div className="flex flex-wrap items-center gap-4 sm:col-span-5">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Statut general
              </span>
              {STATUT_OPTIONS.map((statut) => (
                <label
                  key={statut}
                  className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700"
                >
                  <input
                    type="checkbox"
                    name="statut"
                    value={statut}
                    defaultChecked={statutFilter.has(statut)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  {statut}
                </label>
              ))}
            </div>

            <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-slate-500 sm:col-span-5 sm:w-48">
              Lignes par page
              <select
                name="taille"
                defaultValue={params.taille || String(DEFAULT_PAGE_SIZE)}
                className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-normal normal-case text-slate-900 outline-none"
              >
                {PAGE_SIZE_OPTIONS.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
                <option value="tout">Tout afficher</option>
              </select>
            </label>
          </form>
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
                    <th rowSpan={2} className="sticky top-0 z-30 bg-slate-50 px-4 py-3 font-semibold align-bottom">Statut</th>
                    <th rowSpan={2} className="sticky top-0 z-30 bg-slate-50 px-4 py-3 font-semibold align-bottom">Date programme</th>
                    <th rowSpan={2} className="sticky top-0 z-30 bg-slate-50 px-4 py-3 font-semibold align-bottom">Code</th>
                    <th rowSpan={2} className="sticky top-0 z-30 bg-slate-50 px-4 py-3 font-semibold align-bottom">Programme (PD)</th>
                    <th rowSpan={2} className="sticky top-0 z-30 bg-slate-50 px-4 py-3 font-semibold align-bottom">Produit</th>
                    <th colSpan={5} className="sticky top-0 z-10 bg-amber-50 px-4 py-2 text-center font-semibold text-amber-800">
                      Fabrication
                    </th>
                    <th colSpan={4} className="sticky top-0 z-10 bg-sky-50 px-4 py-2 text-center font-semibold text-sky-800">
                      Conditionnement
                    </th>
                    <th colSpan={5} className="sticky top-0 z-10 bg-emerald-50 px-4 py-2 text-center font-semibold text-emerald-800">
                      Emballage
                    </th>
                    {canDelete ? <th rowSpan={2} className="sticky top-0 z-30 bg-slate-50 px-4 py-3 font-semibold align-bottom">Action</th> : null}
                  </tr>
                  <tr>
                    <th className="sticky top-[52px] z-20 bg-amber-100 px-4 py-2 font-semibold text-amber-800">Statut</th>
                    <th className="sticky top-[52px] z-20 bg-amber-100 px-4 py-2 font-semibold text-amber-800">Carton a fabriquer</th>
                    <th className="sticky top-[52px] z-20 bg-amber-100 px-4 py-2 font-semibold text-amber-800">Vrac demande</th>
                    <th className="sticky top-[52px] z-20 bg-amber-100 px-4 py-2 font-semibold text-amber-800">Vrac fabrique</th>
                    <th className="sticky top-[52px] z-20 bg-amber-100 px-4 py-2 font-semibold text-amber-800">Ecart vrac</th>
                    <th className="sticky top-[52px] z-20 bg-sky-100 px-4 py-2 font-semibold text-sky-800">Statut</th>
                    <th className="sticky top-[52px] z-20 bg-sky-100 px-4 py-2 font-semibold text-sky-800">Carton demande</th>
                    <th className="sticky top-[52px] z-20 bg-sky-100 px-4 py-2 font-semibold text-sky-800">Carton fabrique</th>
                    <th className="sticky top-[52px] z-20 bg-sky-100 px-4 py-2 font-semibold text-sky-800">Ecart carton</th>
                    <th className="sticky top-[52px] z-20 bg-emerald-100 px-4 py-2 font-semibold text-emerald-800">Statut</th>
                    <th className="sticky top-[52px] z-20 bg-emerald-100 px-4 py-2 font-semibold text-emerald-800">Carton demande</th>
                    <th className="sticky top-[52px] z-20 bg-emerald-100 px-4 py-2 font-semibold text-emerald-800">Carton emballe</th>
                    <th className="sticky top-[52px] z-20 bg-emerald-100 px-4 py-2 font-semibold text-emerald-800">Ecart carton</th>
                    <th className="sticky top-[52px] z-20 bg-emerald-100 px-4 py-2 font-semibold text-emerald-800">
                      Ecart emballage/conditionnement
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
                        ) : row.nbLignes > 1 ? (
                          <span
                            className="block text-xs font-normal text-slate-400"
                            title="Ce code est sur plusieurs lignes de programme : les quantites sont additionnees."
                          >
                            {row.nbLignes} lignes additionnees
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-slate-600">{row.pd}</td>
                      <td className="px-4 py-3 text-slate-600">{row.produit}</td>
                      <td className="bg-amber-50/30 px-4 py-3">
                        <StatutBadge statut={row.statutFabrication} />
                      </td>
                      <td className="bg-amber-50/30 px-4 py-3 text-slate-600">{Math.round(row.cartonDemande)}</td>
                      <td className="bg-amber-50/30 px-4 py-3 text-slate-600">{formatQty(row.vracDemande)}</td>
                      <td className="bg-amber-50/30 px-4 py-3 text-slate-600">{formatQty(row.vracFabrique)}</td>
                      <DiffCell value={row.vracDiff} />
                      <td className="bg-sky-50/30 px-4 py-3">
                        <StatutBadge statut={row.statutConditionnement} />
                      </td>
                      <td className="bg-sky-50/30 px-4 py-3 text-slate-600">{Math.round(row.cartonDemande)}</td>
                      <td className="bg-sky-50/30 px-4 py-3 text-slate-600">{formatQty(row.cartonFabrique)}</td>
                      <DiffCell value={row.cartonDiff} />
                      <td className="bg-emerald-50/30 px-4 py-3">
                        <StatutBadge statut={row.statutEmballage} />
                      </td>
                      <td className="bg-emerald-50/30 px-4 py-3 text-slate-600">{Math.round(row.cartonDemande)}</td>
                      <td className="bg-emerald-50/30 px-4 py-3 text-slate-600">{formatQty(row.cartonEmballe)}</td>
                      <DiffCell value={row.cartonEmballeDiff} />
                      <DiffCell value={row.conditionnementEmballageDiff} />
                      {canDelete ? (
                        <td className="px-4 py-3">
                          {row.id !== null ? (
                            <DeleteProgrammeLigneButton
                              ligneId={row.id}
                              produit={row.produit || row.code}
                              deleteAction={deleteProgrammeLigneRapportAction}
                            />
                          ) : null}
                        </td>
                      ) : null}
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
              Codes {from + 1} a {Math.min(from + effectivePageSize, totalRows)} sur {totalRows}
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
