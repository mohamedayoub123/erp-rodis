"use client";

// Saisie d'une entree de produit fini.

import type { ArticleOption, LotOption, PendingEntree } from "./types-saisie";
import { useTransition, useState, useMemo } from "react";
import { matchesArticleSearch } from "@/lib/article-search";
import { useComboboxNav } from "@/app/_components/use-combobox-nav";
import { createEntreeStockBatchAction } from "./actions";
import { DateJmaInput } from "@/app/_components/date-jma-input";

export function EntreePanel({
  articles,
  onLotsCreated,
}: {
  articles: ArticleOption[];
  onLotsCreated: React.Dispatch<React.SetStateAction<LotOption[]>>;
}) {
  const [isPending, startTransition] = useTransition();
  const [articleInput, setArticleInput] = useState("");
  const [showArticleDropdown, setShowArticleDropdown] = useState(false);
  const [numeroLot, setNumeroLot] = useState("");
  const [dateFabrication, setDateFabrication] = useState("");
  const [datePeremption, setDatePeremption] = useState("");
  const [quantite, setQuantite] = useState("");
  const [chambre, setChambre] = useState("");
  const [codePays, setCodePays] = useState("");
  const [note, setNote] = useState("");
  const [rows, setRows] = useState<PendingEntree[]>([]);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const selectedArticle = useMemo(
    () => articles.find((article) => article.label === articleInput) ?? null,
    [articleInput, articles]
  );

  // Pas de plafond : limiter le catalogue quand le champ est vide cachait
  // la grande majorite des articles des qu'on ouvrait la liste sans avoir
  // encore tape de recherche.
  const filteredArticles = useMemo(() => {
    if (!articleInput.trim()) return articles;
    return articles.filter((article) => matchesArticleSearch(article.label, articleInput));
  }, [articleInput, articles]);

  function selectArticle(article: ArticleOption) {
    setArticleInput(article.label);
    setShowArticleDropdown(false);
  }

  const articleNav = useComboboxNav(filteredArticles, selectArticle);

  function addRow() {
    const qty = Number(quantite.replace(",", "."));

    if (!selectedArticle || !numeroLot.trim() || !dateFabrication || !qty || qty <= 0) {
      return;
    }

    setMessage("");
    setErrorMessage("");

    setRows((current) => [
      ...current,
      {
        article_id: selectedArticle.id,
        article_label: selectedArticle.label,
        numero_lot: numeroLot.trim(),
        date_fabrication: dateFabrication,
        date_peremption: datePeremption,
        quantite: qty,
        chambre: chambre.trim(),
        code_pays: codePays.trim(),
        note: note.trim(),
      },
    ]);

    setArticleInput("");
    setNumeroLot("");
    setDateFabrication("");
    setDatePeremption("");
    setQuantite("");
    setChambre("");
    setCodePays("");
    setNote("");
  }

  function removeRow(index: number) {
    setRows((current) => current.filter((_, currentIndex) => currentIndex !== index));
  }

  function approveRows() {
    if (rows.length === 0) return;

    setMessage("");
    setErrorMessage("");

    const formData = new FormData();
    formData.set("payload", payload);

    startTransition(async () => {
      try {
        await createEntreeStockBatchAction(formData);
        onLotsCreated((currentLots) => [
          ...rows.map((row, index) => {
            const fakeId = -(Date.now() + index);
            return {
              id: fakeId,
              articleId: row.article_id,
              articleLabel: row.article_label,
              numeroLot: row.numero_lot,
              chambre: row.chambre,
              codePays: row.code_pays,
              datePeremption: row.date_peremption,
              stock: row.quantite,
              batches: [{ id: fakeId, dateFabrication: row.date_fabrication }],
            };
          }),
          ...currentLots,
        ]);
        setRows([]);
        setMessage("Entree enregistree dans le stock.");
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : "Erreur pendant l'approbation.");
      }
    });
  }

  const payload = JSON.stringify(
    rows.map((row) => ({
      article_id: row.article_id,
      numero_lot: row.numero_lot,
      date_fabrication: row.date_fabrication,
      date_peremption: row.date_peremption,
      quantite: row.quantite,
      chambre: row.chambre,
      code_pays: row.code_pays,
      note: row.note,
    }))
  );

  return (
    <section className="rounded-[2rem] border border-emerald-200 bg-white p-5 shadow-[0_18px_40px_rgba(16,185,129,0.08)]">
      <h2 className="text-2xl font-black text-emerald-900">Entrer stock</h2>

      <div className="mt-4 grid gap-4">
        <label className="relative grid gap-2 text-sm font-semibold text-slate-900">
          <span>Article</span>
          <input
            value={articleInput}
            onChange={(event) => {
              setArticleInput(event.target.value);
              setShowArticleDropdown(true);
              articleNav.setHighlightedIndex(0);
            }}
            onKeyDown={articleNav.handleKeyDown}
            onFocus={() => setShowArticleDropdown(true)}
            onBlur={() => setTimeout(() => setShowArticleDropdown(false), 150)}
            placeholder="Ecris l'article puis choisis (fleches + Entree)"
            className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal outline-none"
            autoComplete="off"
          />
          {showArticleDropdown && filteredArticles.length > 0 ? (
            <div className="absolute left-0 top-full z-50 mt-1 max-h-72 w-full overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.12)]">
              {filteredArticles.map((article, index) => (
                <button
                  key={article.id}
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => selectArticle(article)}
                  className={`block w-full px-4 py-2 text-left text-sm text-slate-800 ${
                    index === articleNav.highlightedIndex ? "bg-slate-100" : "hover:bg-slate-100"
                  }`}
                >
                  {article.label}
                </button>
              ))}
            </div>
          ) : null}
        </label>

        <div className="grid gap-4 md:grid-cols-2">
          <input
            type="text"
            value={numeroLot}
            onChange={(event) => setNumeroLot(event.target.value)}
            placeholder="Numero lot"
            className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
          />
          <label className="grid gap-1 text-xs font-semibold text-slate-500">
            Date fabrication
            <DateJmaInput value={dateFabrication} onChange={setDateFabrication} />
          </label>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <label className="grid gap-1 text-xs font-semibold text-slate-500">
            Date d&apos;expiration
            <DateJmaInput value={datePeremption} onChange={setDatePeremption} />
          </label>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <input
            type="number"
            min="0.01"
            step="0.01"
            value={quantite}
            onChange={(event) => setQuantite(event.target.value)}
            placeholder="Quantite"
            className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
          />
          <input
            type="text"
            value={chambre}
            onChange={(event) => setChambre(event.target.value)}
            placeholder="Chambre"
            className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
          />
          <input
            type="text"
            value={codePays}
            onChange={(event) => setCodePays(event.target.value)}
            placeholder="Code Ouganda"
            className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
          />
        </div>

        <textarea
          value={note}
          onChange={(event) => setNote(event.target.value)}
          rows={3}
          placeholder="Note"
          className="rounded-[1.5rem] border border-slate-200 px-4 py-3 text-sm outline-none"
        />

        <button
          type="button"
          onClick={addRow}
          className="rounded-full bg-emerald-700 px-5 py-3 text-sm font-semibold text-white transition hover:bg-emerald-600"
        >
          Valider entree
        </button>
      </div>

      <div className="mt-6 rounded-[1.5rem] border border-emerald-100 bg-emerald-50 p-4">
        <p className="text-sm font-semibold uppercase tracking-[0.14em] text-emerald-800">
          Liste a controler
        </p>

        {rows.length === 0 ? (
          <p className="mt-3 text-sm text-emerald-900/70">Aucune entree validee pour le moment.</p>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-xl bg-white">
            <table className="min-w-full text-left text-sm">
              <thead className="text-emerald-900/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Article</th>
                  <th className="px-3 py-2 font-semibold">Qt</th>
                  <th className="px-3 py-2 font-semibold">Date fab.</th>
                  <th className="px-3 py-2 font-semibold">Date exp.</th>
                  <th className="px-3 py-2 font-semibold">Code</th>
                  <th className="px-3 py-2 font-semibold">Pays</th>
                  <th className="px-3 py-2 font-semibold">Chambre</th>
                  <th className="px-3 py-2 font-semibold">Note</th>
                  <th className="px-3 py-2 font-semibold"></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={`${row.article_id}-${row.numero_lot}-${index}`} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-semibold text-slate-900">{row.article_label}</td>
                    <td className="px-3 py-2 text-slate-700">{row.quantite}</td>
                    <td className="px-3 py-2 text-slate-700">{row.date_fabrication}</td>
                    <td className="px-3 py-2 text-slate-700">{row.date_peremption || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{row.numero_lot}</td>
                    <td className="px-3 py-2 text-slate-700">{row.code_pays || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{row.chambre || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{row.note || "-"}</td>
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => removeRow(index)}
                        className="rounded-full bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-900"
                      >
                        Supprimer
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {errorMessage ? (
        <p className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {errorMessage}
        </p>
      ) : null}

      {message ? (
        <p className="mt-4 rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700">
          {message}
        </p>
      ) : null}

      <div className="mt-4">
        <button
          type="button"
          onClick={approveRows}
          disabled={rows.length === 0 || isPending}
          className={`rounded-full px-5 py-3 text-sm font-semibold text-white ${
            rows.length === 0 || isPending
              ? "cursor-not-allowed bg-slate-300"
              : "bg-slate-950 transition hover:bg-slate-800"
          }`}
        >
          {isPending ? "Approbation..." : "Approuver entree"}
        </button>
      </div>
    </section>
  );
}
