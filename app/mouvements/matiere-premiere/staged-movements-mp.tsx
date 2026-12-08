"use client";

import { useMemo, useState, useTransition } from "react";
import { createEntreeMpBatchAction } from "./actions-entree";
import { createSortieMpBatchAction } from "./actions-sortie";
import { DateJmaInput } from "@/app/_components/date-jma-input";
import { formatDate } from "@/lib/format-date";
import { useComboboxNav } from "@/app/_components/use-combobox-nav";
import { matchesArticleSearch } from "@/lib/article-search";
import { RotationArticleCarte } from "./rotation-article-mp";

// Liste d'articles proposee : seulement les premiers resultats sont dessines (2 700 boutons a chaque frappe
// rendaient les ecrans Entree / Sortie lents) ; un message invite a preciser la recherche pour voir la suite.
const LIMITE_ARTICLES_AFFICHES = 120;

export type ArticleMpOption = {
  id: number;
  label: string;
  unite: string;
};

export type LotMpOption = {
  id: number;
  articleLabel: string;
  numeroLot: string;
  unite: string;
  stock: number;
};

export type LotBalanceMpOption = {
  article_id: number;
  numero_lot: string;
  stock: number;
};

type PendingEntreeMp = {
  article_id: number;
  article_label: string;
  date_reception: string;
  quantite: number;
  unite: string;
  numero_lot: string;
  date_fabrication: string;
  date_expiration: string;
  fournisseur: string;
  n_doss_erp: string;
  n_doss_4d: string;
  emplacement: string;
  note: string;
};

type PendingSortieMp = {
  article_id: number;
  article_label: string;
  numero_lot: string;
  date_sortie: string;
  quantite: number;
  client: string;
  n_doss_erp: string;
  n_doss_4d: string;
  note: string;
  admin: boolean;
};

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

export function SortiePanelMp({
  articles,
  mode,
  lots = [],
  lotsEnChargement = false,
  lotsErreur = "",
}: {
  articles: ArticleMpOption[];
  mode: "normal" | "admin";
  lots?: LotBalanceMpOption[];
  // Les lots (soldes par article + lot) arrivent APRES l'ouverture de la page : en attendant, le champ Lot l'indique.
  lotsEnChargement?: boolean;
  lotsErreur?: string;
}) {
  const [isPending, startTransition] = useTransition();
  // Augmente apres chaque enregistrement : la carte de rotation de l'article se recalcule (stock a jour).
  const [versionStock, setVersionStock] = useState(0);
  const [articleInput, setArticleInput] = useState("");
  const [showArticleDropdown, setShowArticleDropdown] = useState(false);
  const [showLotDropdown, setShowLotDropdown] = useState(false);
  const [numeroLot, setNumeroLot] = useState("");
  const [dateSortie, setDateSortie] = useState("");
  const [quantite, setQuantite] = useState("");
  const [client, setClient] = useState("");
  const [nDossErp, setNDossErp] = useState("");
  const [nDoss4d, setNDoss4d] = useState("");
  const [note, setNote] = useState("");
  const [memeDossier, setMemeDossier] = useState(false);
  const [rows, setRows] = useState<PendingSortieMp[]>([]);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  // Article et numero de lot en saisie libre (comme Entree). Deux modes :
  // "normal" (comme avant) bloque cote serveur si l'article/lot n'existe pas
  // ou si le stock disponible est insuffisant ; "admin" accepte un lot ecrit
  // librement mais, comme toute sortie, refuse celle qui rendrait le stock
  // du lot negatif (voir lib/controle-stock-negatif.ts).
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
    setShowArticleDropdown(false);
    // Change d'article invalide le lot choisi pour le precedent.
    setNumeroLot("");
  }

  const articlesAffiches = filteredArticles.slice(0, LIMITE_ARTICLES_AFFICHES);
  const articleNav = useComboboxNav(articlesAffiches, selectArticle);

  // En mode normal, le lot se choisit dans les lots existants de l'article
  // (pas de saisie libre) - en mode admin, "lots" reste vide et le champ
  // texte libre plus bas prend le relais.
  const lotsForArticle = useMemo(() => {
    if (!selectedArticle) return [];
    return lots.filter((lot) => lot.article_id === selectedArticle.id);
  }, [lots, selectedArticle]);

  const filteredLots = useMemo(() => {
    const words = numeroLot.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return lotsForArticle;

    return lotsForArticle.filter((lot) => {
      const label = lot.numero_lot.toLowerCase();
      return words.every((word) => label.includes(word));
    });
  }, [numeroLot, lotsForArticle]);

  function selectLot(lot: LotBalanceMpOption) {
    setNumeroLot(lot.numero_lot);
    setShowLotDropdown(false);
  }

  const lotNav = useComboboxNav(filteredLots, selectLot);

  function addRow() {
    const qty = Number(quantite.replace(",", "."));

    // Meme correctif que le panneau Entree (addRow) : un champ manquant ne
    // faisait RIEN avant (ni ligne ajoutee, ni message).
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
    // En mode normal, un lot tape a la main qui ne correspond a AUCUN lot
    // existant de cet article passait quand meme (aucune verification cote
    // client) - la ligne s'ajoutait a la liste, et l'erreur reelle
    // n'apparaissait qu'au clic sur "Approuver sortie", sous la forme
    // "Stock insuffisant (disponible : 0)" - lue a tort comme "le lot
    // n'existe pas" (bug reel signale : lot qui existe bel et bien, juste
    // mal orthographie/pas choisi dans la liste). Bloque desormais tout de
    // suite, avec un message qui pointe vers la vraie cause.
    if (mode === "normal" && lotsEnChargement) {
      setMessage("");
      setErrorMessage("Les lots se chargent encore - reessaie dans un instant.");
      return;
    }
    if (mode === "normal" && lotsErreur) {
      setMessage("");
      setErrorMessage("Les lots n'ont pas pu etre charges (" + lotsErreur + ") - recharge la page.");
      return;
    }
    if (mode === "normal") {
      const normalizedInput = numeroLot.trim().toUpperCase();
      const matchesExistingLot = lotsForArticle.some(
        (lot) => lot.numero_lot.trim().toUpperCase() === normalizedInput
      );
      if (!matchesExistingLot) {
        setMessage("");
        setErrorMessage(
          lotsForArticle.length > 0
            ? `"${numeroLot.trim()}" ne correspond a aucun lot existant de cet article - choisis-le dans la liste qui s'affiche (verifie l'orthographe exacte).`
            : "Cet article n'a aucun lot en stock actuellement."
        );
        return;
      }
    }
    if (!dateSortie) {
      setMessage("");
      setErrorMessage("Date de sortie obligatoire.");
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
        numero_lot: numeroLot.trim(),
        date_sortie: dateSortie,
        quantite: qty,
        client: client.trim(),
        n_doss_erp: nDossErp.trim(),
        n_doss_4d: nDoss4d.trim(),
        note: note.trim(),
        admin: mode === "admin",
      },
    ]);

    setArticleInput("");
    setNumeroLot("");
    setDateSortie("");
    setQuantite("");
    setNote("");

    // "Meme dossier" : garde client/doss ERP/doss 4D remplis pour ne pas
    // les retaper a chaque article ajoute au meme lot de validation.
    if (!memeDossier) {
      setClient("");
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
      numero_lot: row.numero_lot,
      date_sortie: row.date_sortie,
      quantite: row.quantite,
      client: row.client,
      n_doss_erp: row.n_doss_erp,
      n_doss_4d: row.n_doss_4d,
      note: row.note,
      admin: row.admin,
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
        const resultat = await createSortieMpBatchAction(formData);
        if (!resultat.ok) {
          // Refus "stock negatif" : les lignes restent a l'ecran pour etre corrigees.
          setErrorMessage(resultat.message);
          return;
        }
        setRows([]);
        setMessage("Sortie enregistree dans le stock matiere premiere.");
        setVersionStock((v) => v + 1);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : "Erreur pendant l'approbation.");
      }
    });
  }

  return (
    <section
      className={`rounded-[2rem] border bg-white p-5 shadow-[0_18px_40px_rgba(14,165,233,0.08)] ${
        mode === "admin" ? "border-red-300" : "border-sky-200"
      }`}
    >
      <h2 className={`text-2xl font-black ${mode === "admin" ? "text-red-900" : "text-sky-900"}`}>
        {mode === "admin" ? "Sortie Admin - Matiere Premiere" : "Sortie stock - Matiere Premiere"}
      </h2>

      <p className={`mt-2 text-xs font-medium ${mode === "admin" ? "text-red-700" : "text-sky-800/70"}`}>
        {mode === "admin"
          ? "Saisie libre de l'article et du lot - la sortie est quand meme refusee si le stock du lot deviendrait negatif."
          : "Bloquee si l'article/lot n'existe pas dans le stock ou si le stock disponible est insuffisant."}
      </p>

      <div className="mt-4 grid gap-4">
        <div className="grid gap-4 md:grid-cols-2">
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

          {mode === "normal" ? (
            <label className="relative grid gap-2 text-sm font-semibold text-slate-900">
              <span>Numero de lot</span>
              <input
                value={numeroLot}
                onChange={(event) => {
                  setNumeroLot(event.target.value);
                  setShowLotDropdown(true);
                  lotNav.setHighlightedIndex(0);
                }}
                onKeyDown={lotNav.handleKeyDown}
                onFocus={() => setShowLotDropdown(true)}
                onBlur={() => setTimeout(() => setShowLotDropdown(false), 150)}
                placeholder={
                  lotsEnChargement
                    ? "Chargement des lots en cours..."
                    : selectedArticle
                      ? "Choisis un lot existant (fleches + Entree)"
                      : "Choisis d'abord l'article"
                }
                disabled={!selectedArticle}
                className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal outline-none disabled:bg-slate-50 disabled:text-slate-400"
                autoComplete="off"
              />
              {showLotDropdown && selectedArticle ? (
                filteredLots.length > 0 ? (
                  <div className="absolute left-0 top-full z-50 mt-1 max-h-72 w-full overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.12)]">
                    {filteredLots.map((lot, index) => (
                      <button
                        key={lot.numero_lot}
                        type="button"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => selectLot(lot)}
                        className={`flex w-full items-center justify-between px-4 py-2 text-left text-sm text-slate-800 ${
                          index === lotNav.highlightedIndex ? "bg-slate-100" : "hover:bg-slate-100"
                        }`}
                      >
                        <span>{lot.numero_lot}</span>
                        <span className="text-xs text-slate-500">stock {lot.stock}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="absolute left-0 top-full z-50 mt-1 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-500 shadow-[0_18px_40px_rgba(15,23,42,0.12)]">
                    {lotsEnChargement
                      ? "Chargement des lots en cours..."
                      : lotsErreur
                        ? "Lots indisponibles : " + lotsErreur
                        : "Aucun lot en stock pour cet article."}
                  </div>
                )
              ) : null}
            </label>
          ) : (
            <label className="grid gap-2 text-sm font-semibold text-slate-900">
              <span>Numero de lot</span>
              <input
                type="text"
                value={numeroLot}
                onChange={(event) => setNumeroLot(event.target.value)}
                placeholder="Numero de lot"
                className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal outline-none"
              />
            </label>
          )}
        </div>

        <RotationArticleCarte
          articleId={selectedArticle?.id ?? null}
          articleLabel={selectedArticle?.label ?? ""}
          unite={selectedArticle?.unite ?? ""}
          version={versionStock}
        />

        <div className="grid gap-4 md:grid-cols-2">
          <label className="grid gap-2 text-sm font-semibold text-slate-900">
            <span>Date de sortie</span>
            <DateJmaInput value={dateSortie} onChange={setDateSortie} />
          </label>
          <input
            type="number"
            min="0.01"
            step="0.01"
            value={quantite}
            onChange={(event) => setQuantite(event.target.value)}
            placeholder="Quantite sortie"
            className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none self-end"
          />
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <input
            type="text"
            value={client}
            onChange={(event) => setClient(event.target.value)}
            placeholder="Client"
            className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
          />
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
          Meme dossier (client, doss. ERP, doss. 4D gardes pour les prochains ajouts)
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
          className={`rounded-full px-5 py-3 text-sm font-semibold text-white transition ${
            mode === "admin" ? "bg-red-700 hover:bg-red-600" : "bg-sky-700 hover:bg-sky-600"
          }`}
        >
          Valider sortie
        </button>
      </div>

      <div className="mt-6 rounded-[1.5rem] border border-sky-100 bg-sky-50 p-4">
        <p className="text-sm font-semibold uppercase tracking-[0.14em] text-sky-800">
          Liste a controler
        </p>

        {rows.length === 0 ? (
          <p className="mt-3 text-sm text-sky-900/70">Aucune sortie validee pour le moment.</p>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-xl bg-white">
            <table className="min-w-full text-left text-sm">
              <thead className="text-sky-900/70">
                <tr>
                  {mode === "admin" ? <th className="px-3 py-2 font-semibold"></th> : null}
                  <th className="px-3 py-2 font-semibold">Article</th>
                  <th className="px-3 py-2 font-semibold">Lot</th>
                  <th className="px-3 py-2 font-semibold">Qt sortie</th>
                  <th className="px-3 py-2 font-semibold">Date</th>
                  <th className="px-3 py-2 font-semibold">Client</th>
                  <th className="px-3 py-2 font-semibold">Doss. ERP</th>
                  <th className="px-3 py-2 font-semibold">Doss. 4D</th>
                  <th className="px-3 py-2 font-semibold">Note</th>
                  <th className="px-3 py-2 font-semibold"></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={`${row.article_id}-${row.numero_lot}-${index}`} className="border-t border-slate-100">
                    {mode === "admin" ? (
                      <td className="px-3 py-2">
                        {row.admin ? (
                          <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-bold text-red-700">
                            ADMIN
                          </span>
                        ) : null}
                      </td>
                    ) : null}
                    <td className="px-3 py-2 font-semibold text-slate-900">{row.article_label}</td>
                    <td className="px-3 py-2 text-slate-700">{row.numero_lot}</td>
                    <td className="px-3 py-2 text-slate-700">{row.quantite}</td>
                    <td className="px-3 py-2 text-slate-700">{formatDate(row.date_sortie)}</td>
                    <td className="px-3 py-2 text-slate-700">{row.client || "-"}</td>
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
          {isPending ? "Approbation..." : "Approuver sortie"}
        </button>
      </div>
    </section>
  );
}
