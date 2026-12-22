"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { matchesArticleSearch } from "@/lib/article-search";
import { formaterFcfaOuTiret as formatFcfa } from "@/lib/formats";

export type CoutReelArticleRow = {
  articleId: number;
  // jamais affiche : sert seulement a la recherche
  code: string;
  nomArticle: string;
  quantite: number;
  // null si la contenance ou les pieces par carton manquent sur la fiche
  grammes: number | null;
  coutTotal: number;
  venteTotale: number | null;
  marge: number | null;
};

const entier = (n: number) => Math.round(n).toLocaleString("fr-FR");
const parGramme = (cout: number, grammes: number | null) =>
  grammes && cout > 0 ? `${(cout / grammes).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} FCFA` : "-";

// Filtrage EN DIRECT (pas de rechargement de page) - les couts sont deja
// tous calcules cote serveur, ce composant ne fait que montrer/cacher les
// lignes selon le texte tape, comme ArticlesProduitFiniTable. Les totaux
// suivent les lignes affichees.
export function CoutReelTable({ rows, mois }: { rows: CoutReelArticleRow[]; mois: string[] }) {
  const [query, setQuery] = useState("");
  const router = useRouter();

  const filteredRows = useMemo(
    () => rows.filter((row) => matchesArticleSearch(row.nomArticle, query) || matchesArticleSearch(row.code, query)),
    [rows, query]
  );

  const totaux = useMemo(() => {
    // la moyenne ne prend que les articles dont on a le poids et un cout
    const avecPoids = filteredRows.filter((r) => r.grammes && r.coutTotal > 0);
    return {
      cartons: filteredRows.reduce((s, r) => s + r.quantite, 0),
      cout: filteredRows.reduce((s, r) => s + r.coutTotal, 0),
      coutAvecPoids: avecPoids.reduce((s, r) => s + r.coutTotal, 0),
      grammes: avecPoids.reduce((s, r) => s + (r.grammes ?? 0), 0),
      horsMoyenne: filteredRows.length - avecPoids.length,
    };
  }, [filteredRows]);

  // La fiche s'ouvre sur les memes mois que la liste.
  const suite = mois.length > 0 ? `?${mois.map((m) => `months=${m}`).join("&")}` : "";

  const carte = (titre: string, valeur: string, note?: string) => (
    <div className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
      <p className="text-xs font-semibold text-slate-500">{titre}</p>
      <p className="mt-1 text-2xl font-black text-slate-900">{valeur}</p>
      {note ? <p className="mt-1 text-xs text-slate-500">{note}</p> : null}
    </div>
  );

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        {carte("Quantite totale fabriquee (cartons)", entier(totaux.cartons), `${filteredRows.length} articles`)}
        {carte("Cout total", formatFcfa(totaux.cout))}
        {carte(
          "Cout moyen par gramme",
          parGramme(totaux.coutAvecPoids, totaux.grammes),
          totaux.horsMoyenne > 0
            ? `Hors moyenne : ${totaux.horsMoyenne} article(s) sans contenance, sans pieces par carton ou sans aucun cout`
            : "Cout total divise par tous les grammes fabriques"
        )}
      </div>

      <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Chercher un article..."
          className="w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
        />
      </section>

      <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
        <div className="max-h-[75vh] overflow-auto">
          <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                {["Article", "Qte fabriquee (cartons)", "Cout", "Cout moyen par gramme", "Vente", "Marge"].map((titre) => (
                  <th key={titre} className="sticky top-0 z-10 bg-slate-50 px-6 py-3 font-semibold">
                    {titre}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-6 text-center text-sm text-slate-500">
                    Aucun article ne correspond a &quot;{query}&quot;.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => (
                  <tr
                    key={row.articleId}
                    onClick={() => router.push(`/production/rapport/cout-reel/${row.articleId}${suite}`)}
                    className="cursor-pointer border-t border-slate-100 transition hover:bg-sky-50/60"
                  >
                    <td className="px-6 py-3 font-semibold text-slate-900">{row.nomArticle}</td>
                    <td className="px-6 py-3 text-slate-600">{entier(row.quantite)}</td>
                    <td className="whitespace-nowrap px-6 py-3 text-slate-600">{formatFcfa(row.coutTotal)}</td>
                    <td className="px-6 py-3 font-semibold text-slate-900">{parGramme(row.coutTotal, row.grammes)}</td>
                    <td className="px-6 py-3 text-slate-600">{formatFcfa(row.venteTotale)}</td>
                    <td
                      className={`px-6 py-3 font-semibold ${
                        row.marge !== null && row.marge < 0 ? "text-red-600" : "text-emerald-700"
                      }`}
                    >
                      {formatFcfa(row.marge)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
