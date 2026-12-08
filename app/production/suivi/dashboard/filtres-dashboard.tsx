// Tableau de bord : la barre des filtres.
import Link from "next/link";
import { SearchableFilterInput } from "@/app/_components/searchable-filter-input";
import type { Filtres, ParametresDashboard, optionsDesFiltres } from "./calcul-dashboard";
import { SingleDayFilter } from "./single-day-filter";

export function FiltresDashboard({
  params,
  filtres: { dateDebutFilter, dateFinFilter, hasFilters },
  options: { distinctGammes, articleOptions, codeOptions, pdOptions },
}: {
  params: ParametresDashboard;
  filtres: Filtres;
  options: ReturnType<typeof optionsDesFiltres>;
}) {
  return (
    <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
      <form className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_1fr_auto_auto]">
        <SearchableFilterInput
          name="pd"
          defaultValue={params.pd || ""}
          options={pdOptions}
          placeholder="N programme (PD1, PD2...)"
        />
        <SearchableFilterInput
          name="code"
          defaultValue={params.code || ""}
          options={codeOptions}
          placeholder="Code"
        />
        <SearchableFilterInput
          name="produit"
          defaultValue={params.produit || ""}
          options={articleOptions}
          placeholder="Produit"
        />
        <select
          name="gamme"
          defaultValue={params.gamme || ""}
          className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
        >
          <option value="">Toutes les gammes</option>
          {distinctGammes.map((gamme) => (
            <option key={gamme} value={gamme}>
              {gamme}
            </option>
          ))}
        </select>
        <button
          type="submit"
          className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white"
        >
          Filtrer
        </button>
        {hasFilters ? (
          <Link
            href="/production/suivi/dashboard"
            className="rounded-2xl border border-slate-200 px-5 py-3 text-center text-sm font-semibold text-slate-700"
          >
            Effacer
          </Link>
        ) : null}

        <div className="flex flex-wrap items-end gap-4 sm:col-span-6">
          <SingleDayFilter
            defaultValue={dateDebutFilter && dateDebutFilter === dateFinFilter ? dateDebutFilter : ""}
          />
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
  );
}
