"use client";

// Saisie d'une entree de matiere premiere.

import { type ArticleMpOption, type LotMpOption, type PendingEntreeMp, LIMITE_ARTICLES_AFFICHES } from "./types-saisie-mp";
import { useTransition, useState, useMemo } from "react";
import { matchesArticleSearch } from "@/lib/article-search";
import { useComboboxNav } from "@/app/_components/use-combobox-nav";
import { createEntreeMpBatchAction } from "./actions-entree";
import { RotationArticleCarte } from "./rotation-article-mp";
import { DateJmaInput } from "@/app/_components/date-jma-input";
import { formatDate } from "@/lib/format-date";

export function EntreePanelMp({
  articles,
  onLotsCreated,
}: {
  articles: ArticleMpOption[];
  onLotsCreated: React.Dispatch<React.SetStateAction<LotMpOption[]>>;
}) {
  const [isPending, startTransition] = useTransition();
  // Augmente apres chaque enregistrement : la carte de rotation de l'article se recalcule (stock a jour).
  const [versionStock, setVersionStock] = useState(0);
  const [articleInput, setArticleInput] = useState("");
  const [showArticleDropdown, setShowArticleDropdown] = useState(false);
  const [dateReception, setDateReception] = useState("");
  const [quantite, setQuantite] = useState("");
  const [unite, setUnite] = useState("");
  const [numeroLot, setNumeroLot] = useState("");
  const [dateFabrication, setDateFabrication] = useState("");
  const [dateExpiration, setDateExpiration] = useState("");
  const [fournisseur, setFournisseur] = useState("");
  const [nDossErp, setNDossErp] = useState("");
  const [nDoss4d, setNDoss4d] = useState("");
  const [emplacement, setEmplacement] = useState("");
  const [note, setNote] = useState("");
  const [memeDossier, setMemeDossier] = useState(false);
  const [rows, setRows] = useState<PendingEntreeMp[]>([]);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const selectedArticle = useMemo(
    () => articles.find((article) => article.label === articleInput) ?? null,
    [articleInput, articles]
  );

  // Pas de plafond : avec 1800+ articles matiere premiere, limiter a 80
  // quand le champ est vide cachait la grande majorite du catalogue des
  // qu'on ouvrait la liste sans avoir encore tape de recherche.
  const filteredArticles = useMemo(() => {
    if (!articleInput.trim()) return articles;
    return articles.filter((article) => matchesArticleSearch(article.label, articleInput));
  }, [articleInput, articles]);

  function selectArticle(article: ArticleMpOption) {
    setArticleInput(article.label);
    if (!unite) setUnite(article.unite || "");
    setShowArticleDropdown(false);
  }

  const articlesAffiches = filteredArticles.slice(0, LIMITE_ARTICLES_AFFICHES);
  const articleNav = useComboboxNav(articlesAffiches, selectArticle);

  function addRow() {
    const qty = Number(quantite.replace(",", "."));

    // Avant, un champ manquant ne faisait RIEN (ni ligne ajoutee, ni
    // message) - vu comme "le bouton ne repond pas" (cas reel : article
    // tape a la main qui ne correspondait a aucun article existant, "+"
    // silencieux). Chaque cas donne maintenant un message precis.
    if (!selectedArticle) {
      setMessage("");
      setErrorMessage(
        "Article introuvable - choisis-le dans la liste qui s'affiche (s'il n'existe pas encore, cree-le d'abord dans Articles Matiere Premiere)."
      );
      return;
    }
    if (!numeroLot.trim()) {
      setMessage("");
      setErrorMessage("Numero de lot obligatoire.");
      return;
    }
    if (!dateReception) {
      setMessage("");
      setErrorMessage("Date de reception obligatoire.");
      return;
    }
    if (!qty || qty <= 0) {
      setMessage("");
      setErrorMessage("Quantite invalide.");
      return;
    }

    setMessage("");
    setErrorMessage("");

    setRows((current) => [
      ...current,
      {
        article_id: selectedArticle.id,
        article_label: selectedArticle.label,
        date_reception: dateReception,
        quantite: qty,
        unite: unite.trim(),
        numero_lot: numeroLot.trim(),
        date_fabrication: dateFabrication,
        date_expiration: dateExpiration,
        fournisseur: fournisseur.trim(),
        n_doss_erp: nDossErp.trim(),
        n_doss_4d: nDoss4d.trim(),
        emplacement: emplacement.trim(),
        note: note.trim(),
      },
    ]);

    setArticleInput("");
    setDateReception("");
    setQuantite("");
    setUnite("");
    setNumeroLot("");
    setDateFabrication("");
    setDateExpiration("");
    setEmplacement("");
    setNote("");

    // "Meme dossier" : garde fournisseur/doss ERP/doss 4D remplis pour ne
    // pas les retaper a chaque article ajoute au meme lot de validation.
    if (!memeDossier) {
      setFournisseur("");
      setNDossErp("");
      setNDoss4d("");
    }
  }

  function removeRow(index: number) {
    setRows((current) => current.filter((_, currentIndex) => currentIndex !== index));
  }

  const payload = JSON.stringify(
    rows.map((row) => ({
      article_id: row.article_id,
      date_reception: row.date_reception,
      quantite: row.quantite,
      unite: row.unite,
      numero_lot: row.numero_lot,
      date_fabrication: row.date_fabrication,
      date_expiration: row.date_expiration,
      fournisseur: row.fournisseur,
      n_doss_erp: row.n_doss_erp,
      n_doss_4d: row.n_doss_4d,
      emplacement: row.emplacement,
      note: row.note,
    }))
  );

  function approveRows() {
    if (rows.length === 0) return;

    setMessage("");
    setErrorMessage("");

    const formData = new FormData();
    formData.set("payload", payload);

    startTransition(async () => {
      try {
        await createEntreeMpBatchAction(formData);
        onLotsCreated((currentLots) => [
          ...rows.map((row, index) => ({
            id: -(Date.now() + index),
            articleLabel: row.article_label,
            numeroLot: row.numero_lot,
            unite: row.unite,
            stock: row.quantite,
          })),
          ...currentLots,
        ]);
        setRows([]);
        setMessage("Entree enregistree dans le stock matiere premiere.");
        setVersionStock((v) => v + 1);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : "Erreur pendant l'approbation.");
      }
    });
  }

  return (
    <section className="rounded-[2rem] border border-emerald-200 bg-white p-5 shadow-[0_18px_40px_rgba(16,185,129,0.08)]">
      <h2 className="text-2xl font-black text-emerald-900">Entrer stock - Matiere Premiere</h2>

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
              {articlesAffiches.map((article, index) => (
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
              {filteredArticles.length > articlesAffiches.length ? (
                <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">
                  + {filteredArticles.length - articlesAffiches.length} autres articles - continue d&apos;ecrire pour
                  preciser.
                </p>
              ) : null}
            </div>
          ) : null}
        </label>

        <RotationArticleCarte
          articleId={selectedArticle?.id ?? null}
          articleLabel={selectedArticle?.label ?? ""}
          unite={selectedArticle?.unite ?? ""}
          version={versionStock}
        />

        <div className="grid gap-4 md:grid-cols-2">
          <label className="grid gap-2 text-sm font-semibold text-slate-900">
            <span>Date de reception</span>
            <DateJmaInput value={dateReception} onChange={setDateReception} />
          </label>
          <div className="grid gap-4 grid-cols-2">
            <input
              type="number"
              min="0.01"
              step="0.01"
              value={quantite}
              onChange={(event) => setQuantite(event.target.value)}
              placeholder="Quantite recue"
              className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
            />
            <input
              type="text"
              value={unite}
              onChange={(event) => setUnite(event.target.value)}
              placeholder="Unite (kg, L...)"
              className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
            />
          </div>
        </div>

        <input
          type="text"
          value={numeroLot}
          onChange={(event) => setNumeroLot(event.target.value)}
          placeholder="Numero de lot"
          className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
        />

        <div className="grid gap-4 md:grid-cols-2">
          <label className="grid gap-2 text-sm font-semibold text-slate-900">
            <span>Date de fabrication</span>
            <DateJmaInput value={dateFabrication} onChange={setDateFabrication} />
          </label>
          <label className="grid gap-2 text-sm font-semibold text-slate-900">
            <span>Date d&apos;expiration</span>
            <DateJmaInput value={dateExpiration} onChange={setDateExpiration} />
          </label>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <input
            type="text"
            value={fournisseur}
            onChange={(event) => setFournisseur(event.target.value)}
            placeholder="Fournisseur"
            className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
          />
          <input
            type="text"
            value={emplacement}
            onChange={(event) => setEmplacement(event.target.value)}
            placeholder="Emplacement"
            className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
          />
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <input
            type="text"
            value={nDossErp}
            onChange={(event) => setNDossErp(event.target.value)}
            placeholder="N. dossier ERP"
            className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
          />
          <input
            type="text"
            value={nDoss4d}
            onChange={(event) => setNDoss4d(event.target.value)}
            placeholder="N. dossier 4D"
            className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
          />
        </div>

        <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
          <input
            type="checkbox"
            checked={memeDossier}
            onChange={(event) => setMemeDossier(event.target.checked)}
            className="h-4 w-4 rounded border-slate-300"
          />
          Meme dossier (fournisseur, doss. ERP, doss. 4D gardes pour les prochains ajouts)
        </label>

        <input
          type="text"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="Note"
          className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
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
                  <th className="px-3 py-2 font-semibold">Unite</th>
                  <th className="px-3 py-2 font-semibold">Lot</th>
                  <th className="px-3 py-2 font-semibold">Reception</th>
                  <th className="px-3 py-2 font-semibold">Fabrication</th>
                  <th className="px-3 py-2 font-semibold">Expiration</th>
                  <th className="px-3 py-2 font-semibold">Fournisseur</th>
                  <th className="px-3 py-2 font-semibold">Emplacement</th>
                  <th className="px-3 py-2 font-semibold">Doss. ERP</th>
                  <th className="px-3 py-2 font-semibold">Doss. 4D</th>
                  <th className="px-3 py-2 font-semibold">Note</th>
                  <th className="px-3 py-2 font-semibold"></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={`${row.article_id}-${row.numero_lot}-${index}`} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-semibold text-slate-900">{row.article_label}</td>
                    <td className="px-3 py-2 text-slate-700">{row.quantite}</td>
                    <td className="px-3 py-2 text-slate-700">{row.unite || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{row.numero_lot}</td>
                    <td className="px-3 py-2 text-slate-700">{formatDate(row.date_reception)}</td>
                    <td className="px-3 py-2 text-slate-700">{formatDate(row.date_fabrication)}</td>
                    <td className="px-3 py-2 text-slate-700">{formatDate(row.date_expiration)}</td>
                    <td className="px-3 py-2 text-slate-700">{row.fournisseur || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{row.emplacement || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{row.n_doss_erp || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{row.n_doss_4d || "-"}</td>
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
