import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { supabaseServer } from "@/lib/supabase-server";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { ExportExcelButton } from "@/app/_components/export-excel-button";
import { SearchableFilterInput } from "@/app/_components/searchable-filter-input";
import { matchesArticleSearch } from "@/lib/article-search";
import { formatDate } from "@/lib/format-date";
import { encodeDossierId } from "../commande/dossier-id";
import { computeStatutBc } from "../bc/constants";
import { fetchStockActuelMpDepotE } from "../rapport/capacite-conditionnement/capacite-lib";
import { formaterNombre } from "@/lib/formats";
import { lireArticlesMp, lireImportsBc, lireLignesBc } from "../lectures";
import { dossierKey } from "@/lib/dossier-import-mp";
import { lireToutesLesLignes } from "@/lib/lire-toutes-les-lignes";
import { conditionnementMpDisponible, contenanceMpDisponible, formaterContenance } from "@/lib/contenance-mp";
import {
  formaterDimensions,
  formaterLitres,
  formaterM3,
  formaterNombreColis,
  nombreColis,
  sommeValeursConnues,
  volumeColisLitres,
  volumeQuantiteM3,
} from "@/lib/volume-colis";

// Fiche article : la gamme et l'emballage (dimensions du colis saisies a la reception ou sur la fiche, contenance habituelle de l'article)
type ArticleGammeRow = {
  id: number;
  gamme: string | null;
  longueur: number | null;
  largeur: number | null;
  hauteur: number | null;
  contenance?: number | null;
  conditionnement?: string | null;
};

function versNombre(valeur: number | string | null | undefined): number | null {
  if (valeur === null || valeur === undefined || valeur === "") return null;
  const nombre = Number(valeur);
  return Number.isFinite(nombre) ? nombre : null;
}

type BcLigneRow = {
  id: number;
  article_id: number | null;
  code: string;
  n_doss_4d: string | null;
  n_doss_erp: string | null;
  quantite: number | null;
  statut: string | null;
};

type ImportEvenementRow = {
  bc_ligne_id: number;
  n_doss_4d_import: string | null;
  n_doss_erp_import: string | null;
  quantite_importee: number;
  lot_stock_id: number | null;
};

type BcRef = {
  code: string;
  nDoss4d: string | null;
  nDossErp: string | null;
  quantite: number;
};

type DossierRef = {
  nDoss4d: string | null;
  nDossErp: string | null;
  qteImportee: number;
  // Date prevue de reception du dossier d'import (dossiers_import_mp_statut) et son statut ; null = pas renseignee
  datePrevue: string | null;
  statut: string | null;
};

type DossierStatutRow = {
  n_doss_4d: string | null;
  n_doss_erp: string | null;
  statut: string | null;
  date_prevue_reception: string | null;
};

type StockRow = {
  article_id: number;
  nom_article: string;
  categorie: string | null;
  gamme: string | null;
  unite: string | null;
  stock_actuel: number;
  contenance: number | null;
  conditionnement: string | null;
  contenanceDuLot: boolean; // la contenance vient du dernier lot (l'article n'en a pas)
  longueur: number | null;
  largeur: number | null;
  hauteur: number | null;
  litresColis: number | null; // volume d'UN colis
  nbColis: number | null; // stock / contenance
  volumeM3: number | null; // volume du stock = nombre de colis x volume d'un colis
  bcRefs: BcRef[];
  importRefs: DossierRef[];
};

// Stock du Depot E seulement, pas la somme de tous les depots - c'est le
// seul depot reellement disponible pour la production (le plastique/
// conditionnement est fabrique au Depot F puis transfere au Depot E), meme
// regle deja appliquee sur Capacite Conditionnement (voir
// fetchStockActuelMpDepotE, capacite-lib.ts) - demande explicite : le stock
// global melangeant tous les depots ne reflete pas ce qui est vraiment
// utilisable.
async function fetchStockActuelMp() {
  const rows = await fetchStockActuelMpDepotE();
  return { rows, error: null as { message: string } | null };
}

// La gamme n'est pas renvoyee par stock_actuel_mp_rows (fonction SQL,
// scripts/sql/add_stock_actuel_rpcs.sql) - recuperee a part et fusionnee
// en memoire par article_id, meme principe que bcRefsByArticle/
// importRefsByArticle plus bas.
const fetchGammeByArticleId = (avecContenance: boolean, avecType: boolean) =>
  lireArticlesMp<ArticleGammeRow>(
    `id, gamme, longueur, largeur, hauteur${avecContenance ? ", contenance" : ""}${avecType ? ", conditionnement" : ""}`,
    null
  );

// Contenance saisie sur les lots (lignes d'ENTREE seulement : les sorties n'en portent pas). Sert quand l'article n'a pas de contenance habituelle :
// on prend alors celle du DERNIER lot (id le plus grand) qui en a une, et la page le dit.
type LotContenanceRow = { id: number; article_id: number | null; contenance: number | null; conditionnement?: string | null };
const fetchContenancesLots = (avecType: boolean) =>
  lireToutesLesLignes<LotContenanceRow>((from, to) =>
    supabaseServer
      .from("lots_stock_matiere_premiere")
      .select(`id, article_id, contenance${avecType ? ", conditionnement" : ""}`)
      .gt("contenance", 0)
      .gt("qte_entree", 0)
      .order("id", { ascending: true })
      .range(from, to)
  );

const fetchAllBcLignes = () => lireLignesBc<BcLigneRow>("id, article_id, code, n_doss_4d, n_doss_erp, quantite, statut", null);

// Date prevue de reception et statut de chaque dossier d'import. Une panne de lecture ne bloque pas la page : les dates sont alors simplement absentes.
async function fetchDossiersStatut() {
  const rows: DossierStatutRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabaseServer
      .from("dossiers_import_mp_statut")
      .select("n_doss_4d, n_doss_erp, statut, date_prevue_reception")
      .range(from, from + 999);
    if (error) return rows;
    const chunk = (data ?? []) as DossierStatutRow[];
    rows.push(...chunk);
    if (chunk.length < 1000) break;
  }
  return rows;
}

const fetchAllImportEvenements = () => lireImportsBc<ImportEvenementRow>("bc_ligne_id, n_doss_4d_import, n_doss_erp_import, quantite_importee, lot_stock_id", null);

type SearchParams = Promise<{ article?: string; gamme?: string; categorie?: string }>;

export default async function StockActuelMpPage({ searchParams }: { searchParams: SearchParams }) {
  noStore();
  const params = await searchParams;
  const articleFilter = (params.article || "").trim();
  const gammeFilter = (params.gamme || "").trim().toLowerCase();
  const categorieFilter = (params.categorie || "").trim().toLowerCase();
  const hasFilters = Boolean(articleFilter || gammeFilter || categorieFilter);

  // Contenance (et son type) : colonnes creees par des SQL a part, lues seulement si elles existent
  const [avecContenance, avecType] = await Promise.all([contenanceMpDisponible(), conditionnementMpDisponible()]);

  const [
    { rows: articles, error: articlesError },
    { rows: gammeRows, error: gammeError },
    { rows: bcLignes, error: bcError },
    { rows: importEvenements, error: importError },
    dossiersStatut,
    { rows: contenancesLots },
  ] = await Promise.all([
    fetchStockActuelMp(),
    fetchGammeByArticleId(avecContenance, avecType),
    fetchAllBcLignes(),
    fetchAllImportEvenements(),
    fetchDossiersStatut(),
    // Une panne de lecture des contenances des lots ne bloque pas la page : le volume se calcule alors avec la contenance de l'article seule
    avecContenance ? fetchContenancesLots(avecType) : Promise.resolve({ rows: [] as LotContenanceRow[] }),
  ]);
  const statutParDossier = new Map(dossiersStatut.map((row) => [dossierKey(row.n_doss_4d, row.n_doss_erp), row]));

  const error = articlesError || gammeError || bcError || importError;
  const ficheByArticleId = new Map(gammeRows.map((row) => [row.id, row]));
  // Dernier lot de chaque article qui a une contenance (les lignes arrivent par id croissant : la derniere ecrite l'emporte)
  const dernierLotByArticleId = new Map<number, LotContenanceRow>();
  for (const lot of contenancesLots) {
    if (lot.article_id !== null) dernierLotByArticleId.set(lot.article_id, lot);
  }
  const aujourdhui = new Date().toISOString().slice(0, 10);

  // "Qte importee TOTALE" (tous evenements confondus, receptionnes ou pas)
  // sert uniquement a calculer le statut (voir computeStatutBc) - a ne pas
  // confondre avec importRefsByArticle plus bas, filtre sur lot_stock_id
  // null pour l'affichage "en cours d'import pas encore receptionne". Sans
  // ce total non filtre, un BC entierement receptionne retomberait a "Qte
  // importee=0" et resterait affiche comme si sa quantite etait encore a
  // commander - meme correctif que sur Stock Alert MP / statistique.
  const quantiteImporteeTotaleByLigneId = new Map<number, number>();
  for (const evenement of importEvenements) {
    quantiteImporteeTotaleByLigneId.set(
      evenement.bc_ligne_id,
      (quantiteImporteeTotaleByLigneId.get(evenement.bc_ligne_id) ?? 0) + Number(evenement.quantite_importee ?? 0)
    );
  }

  // Pour chaque article, retrouve les BC (avec leur doss.) qui le
  // concernent, et via leurs lignes les evenements d'import (meme logique
  // que Stock Alert MP) - pour voir tout de suite si un article a une
  // commande/un import en cours. Un BC deja Termine (entierement
  // receptionne/transfere en stock) est exclu, sinon sa quantite commandee
  // restait affichee ici pour toujours (bug reel signale).
  const bcRefsByArticle = new Map<number, BcRef[]>();
  const articleByLigneId = new Map<number, number>();
  for (const ligne of bcLignes) {
    if (!ligne.article_id) continue;
    articleByLigneId.set(ligne.id, ligne.article_id);
    const quantite = Number(ligne.quantite ?? 0);
    const quantiteImportee = quantiteImporteeTotaleByLigneId.get(ligne.id) ?? 0;
    if (computeStatutBc(quantite, quantiteImportee, ligne.statut) === "Termine") continue;
    const list = bcRefsByArticle.get(ligne.article_id) ?? [];
    list.push({
      code: ligne.code,
      nDoss4d: ligne.n_doss_4d,
      nDossErp: ligne.n_doss_erp,
      // Reste a recevoir, pas la quantite commandee brute (voir Statistique
      // MP, meme correctif).
      quantite: Math.max(0, quantite - quantiteImportee),
    });
    bcRefsByArticle.set(ligne.article_id, list);
  }

  // "Qte importee" par dossier ne compte que les evenements "Creer import"
  // (lot_stock_id null) - une Reception ecrit sa propre ligne dans la meme
  // table pour l'historique, qu'il ne faut pas recompter en plus (meme
  // regle que Stock Alert MP / page Import).
  const importRefsByArticle = new Map<number, Map<string, DossierRef>>();
  for (const evenement of importEvenements) {
    if (evenement.lot_stock_id !== null) continue;
    const articleId = articleByLigneId.get(evenement.bc_ligne_id);
    if (!articleId) continue;
    const key = dossierKey(evenement.n_doss_4d_import, evenement.n_doss_erp_import);
    const map = importRefsByArticle.get(articleId) ?? new Map<string, DossierRef>();
    const existing = map.get(key);
    map.set(key, {
      nDoss4d: evenement.n_doss_4d_import,
      nDossErp: evenement.n_doss_erp_import,
      qteImportee: (existing?.qteImportee ?? 0) + Number(evenement.quantite_importee ?? 0),
      datePrevue: statutParDossier.get(key)?.date_prevue_reception ?? null,
      statut: statutParDossier.get(key)?.statut ?? null,
    });
    importRefsByArticle.set(articleId, map);
  }

  // Volume du stock affiche (Depot E) = nombre de colis (stock / contenance de l'article) x volume d'un colis (longueur x largeur x hauteur).
  // Sans contenance ou sans les 3 dimensions : pas de volume ("-"), jamais un chiffre devine.
  const stockRows: StockRow[] = articles
    .map((article) => {
      const fiche = ficheByArticleId.get(article.article_id);
      const stockActuel = Number(article.stock_actuel ?? 0);
      const contenanceArticle = avecContenance ? versNombre(fiche?.contenance) : null;
      const dernierLot = contenanceArticle === null ? dernierLotByArticleId.get(article.article_id) : undefined;
      const contenance = contenanceArticle ?? versNombre(dernierLot?.contenance);
      const contenanceDuLot = contenanceArticle === null && contenance !== null;
      const longueur = versNombre(fiche?.longueur);
      const largeur = versNombre(fiche?.largeur);
      const hauteur = versNombre(fiche?.hauteur);
      const litresColis = volumeColisLitres(longueur, largeur, hauteur);
      return {
        article_id: article.article_id,
        nom_article: article.nom_article,
        categorie: article.categorie,
        gamme: fiche?.gamme ?? null,
        unite: article.unite,
        stock_actuel: stockActuel,
        contenance,
        conditionnement: avecType ? ((contenanceDuLot ? dernierLot?.conditionnement : fiche?.conditionnement) ?? null) : null,
        contenanceDuLot,
        longueur,
        largeur,
        hauteur,
        litresColis,
        nbColis: nombreColis(stockActuel, contenance),
        volumeM3: volumeQuantiteM3(stockActuel, contenance, litresColis),
        bcRefs: bcRefsByArticle.get(article.article_id) ?? [],
        importRefs: [...(importRefsByArticle.get(article.article_id)?.values() ?? [])],
      };
    })
    .filter((row) => !articleFilter || matchesArticleSearch(row.nom_article, articleFilter))
    .filter((row) => !gammeFilter || (row.gamme || "").toLowerCase().includes(gammeFilter))
    .filter((row) => !categorieFilter || (row.categorie || "").toLowerCase().includes(categorieFilter))
    .sort((a, b) => a.nom_article.localeCompare(b.nom_article, "fr", { sensitivity: "base" }));

  const volumeTotal = sommeValeursConnues(stockRows.map((row) => row.volumeM3));
  const articlesSansVolume = stockRows.filter((row) => row.stock_actuel > 0 && row.volumeM3 === null).length;

  const articleOptions = [...new Set(articles.map((article) => article.nom_article))].map((label, id) => ({
    id,
    label,
  }));
  const categorieOptions = ([...new Set(articles.map((article) => article.categorie).filter(Boolean))] as string[]).map(
    (label, id) => ({ id, label })
  );
  const gammeOptions = ([...new Set(gammeRows.map((row) => row.gamme).filter(Boolean))] as string[])
    .sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }))
    .map((label, id) => ({ id, label }));

  const exportColumns = [
    { label: "Article", key: "article" },
    { label: "Categorie", key: "categorie" },
    { label: "Gamme", key: "gamme" },
    { label: "Unite", key: "unite" },
    { label: "Stock actuel", key: "stockActuel" },
    ...(avecContenance ? [{ label: "Contenance", key: "contenance" }] : []),
    { label: "Dimensions colis (cm)", key: "dimensions" },
    { label: "Volume colis (L)", key: "volumeColisLitres" },
    ...(avecContenance ? [{ label: "Nb colis", key: "nbColis" }] : []),
    ...(avecContenance ? [{ label: "Volume du stock (m³)", key: "volumeM3" }] : []),
    { label: "Commande (BC)", key: "commandeBc" },
    { label: "Import", key: "import" },
  ];

  const exportRows = stockRows.map((row) => ({
    article: row.nom_article,
    categorie: row.categorie || "-",
    gamme: row.gamme || "-",
    unite: row.unite || "-",
    stockActuel: row.stock_actuel,
    contenance: formaterContenance(row.contenance, row.conditionnement, row.unite) + (row.contenanceDuLot ? " (dernier lot)" : ""),
    dimensions: formaterDimensions(row.longueur, row.largeur, row.hauteur),
    volumeColisLitres: row.litresColis === null ? "" : Math.round(row.litresColis * 100) / 100,
    nbColis: row.nbColis === null ? "" : Math.round(row.nbColis * 100) / 100,
    volumeM3: row.volumeM3 === null ? "" : Math.round(row.volumeM3 * 1000) / 1000,
    commandeBc: row.bcRefs.length
      ? row.bcRefs.map((ref) => `${ref.code} - Qte: ${ref.quantite}`).join(" | ")
      : "-",
    import: row.importRefs.length
      ? row.importRefs
          .map(
            (ref) =>
              `4D: ${ref.nDoss4d || "-"} / ERP: ${ref.nDossErp || "-"} - Qte: ${ref.qteImportee} - Date prevue: ${
                ref.datePrevue ? formatDate(ref.datePrevue) : "non precisee"
              }`
          )
          .join(" | ")
      : "-",
  }));

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#fff7ed_0%,#fffaf3_48%,#ffffff_100%)] px-6 py-8 text-slate-900 lg:px-10">
      <div className="mx-auto w-full space-y-6">
        <div className="flex flex-col gap-4 rounded-[2rem] border border-black/5 bg-white/85 p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)] backdrop-blur sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.18em] text-amber-700">
              ERP Rodis
            </p>
            <h1 className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">
              Stock Actuel MP
            </h1>
            <p className="mt-2 text-sm leading-6 text-slate-600 sm:text-base">
              Tous les articles matiere premiere avec leur stock actuel au Depot E uniquement
              (calcule depuis les mouvements TE/TS), meme a zero, avec la contenance, les dimensions du colis et le
              volume du stock, et les BC/import en cours.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <BackButton href="/stock/matiere-premiere/rapport" label="Retour rapport" />
            <ExportExcelButton
              rows={exportRows}
              columns={exportColumns}
              filename={`stock-actuel-mp-${new Date().toISOString().slice(0, 10)}.xlsx`}
            />
            <RefreshButton />
          </div>
        </div>

        <section className="rounded-[2rem] border border-black/5 bg-white p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
          <form className="grid gap-3 sm:grid-cols-4">
            <SearchableFilterInput
              name="article"
              defaultValue={articleFilter}
              options={articleOptions}
              placeholder="Article..."
            />
            <SearchableFilterInput
              name="gamme"
              defaultValue={params.gamme || ""}
              options={gammeOptions}
              placeholder="Gamme..."
            />
            <SearchableFilterInput
              name="categorie"
              defaultValue={params.categorie || ""}
              options={categorieOptions}
              placeholder="Categorie..."
            />
            <div className="flex gap-3">
              <button
                type="submit"
                className="rounded-2xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white transition hover:bg-slate-800"
              >
                Filtrer
              </button>
              {hasFilters ? (
                <a
                  href="/stock/matiere-premiere/stock-actuel"
                  className="rounded-2xl border border-slate-200 px-5 py-3 text-center text-sm font-semibold text-slate-700"
                >
                  Effacer
                </a>
              ) : null}
            </div>
          </form>
        </section>

        <section className="overflow-hidden rounded-[2rem] border border-black/5 bg-white shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
          {error ? (
            <div className="px-6 py-8">
              <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                {error.message}
              </p>
            </div>
          ) : stockRows.length === 0 ? (
            <div className="px-6 py-8 text-sm text-slate-500">
              {hasFilters ? "Aucun resultat pour ce filtre." : "Aucun article pour le moment."}
            </div>
          ) : (
            <>
              {avecContenance ? (
                <div className="border-b border-slate-100 bg-slate-50 px-6 py-3 text-sm text-slate-600">
                  Volume total du stock affiche :{" "}
                  <span className="font-semibold text-slate-900">{formaterM3(volumeTotal)}</span>
                  {articlesSansVolume > 0
                    ? ` - ${articlesSansVolume} article(s) en stock sans volume (contenance ou dimensions du colis manquantes)`
                    : ""}
                </div>
              ) : null}
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-6 py-4 font-semibold">Article</th>
                    <th className="px-6 py-4 font-semibold">Categorie</th>
                    <th className="px-6 py-4 font-semibold">Gamme</th>
                    <th className="px-6 py-4 font-semibold">Unite</th>
                    <th className="px-6 py-4 font-semibold">Stock actuel</th>
                    {avecContenance ? <th className="whitespace-nowrap px-4 py-4 font-semibold">Contenance</th> : null}
                    <th className="whitespace-nowrap px-4 py-4 font-semibold">Dimensions colis (cm)</th>
                    {avecContenance ? <th className="whitespace-nowrap px-4 py-4 font-semibold">Nb colis</th> : null}
                    {avecContenance ? <th className="whitespace-nowrap px-4 py-4 font-semibold">Volume du stock (m³)</th> : null}
                    <th className="px-6 py-4 font-semibold">Commande (BC)</th>
                    <th className="px-6 py-4 font-semibold">Import</th>
                  </tr>
                </thead>
                <tbody>
                  {stockRows.map((row) => (
                    <tr key={row.article_id} className="border-t border-slate-100 align-top">
                      <td className="px-6 py-4 font-medium text-slate-900">{row.nom_article}</td>
                      <td className="px-6 py-4 text-slate-600">{row.categorie || "-"}</td>
                      <td className="px-6 py-4 text-slate-600">{row.gamme || "-"}</td>
                      <td className="px-6 py-4 text-slate-600">{row.unite || "-"}</td>
                      <td className="px-6 py-4">
                        <span
                          className={`rounded-full px-3 py-1 text-xs font-semibold ${
                            row.stock_actuel <= 0
                              ? "bg-slate-100 text-slate-600"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {formaterNombre(row.stock_actuel)}
                        </span>
                      </td>
                      {avecContenance ? (
                        <td className="whitespace-nowrap px-4 py-4 text-slate-600">
                          {formaterContenance(row.contenance, row.conditionnement, row.unite)}
                          {row.contenanceDuLot ? <span className="block text-xs text-slate-400">d&apos;apres le dernier lot</span> : null}
                        </td>
                      ) : null}
                      <td className="whitespace-nowrap px-4 py-4 text-slate-600">
                        {formaterDimensions(row.longueur, row.largeur, row.hauteur)}
                        {row.litresColis !== null ? (
                          <span className="block text-xs text-slate-400">
                            1 colis = {formaterLitres(row.litresColis)} ({formaterM3(row.litresColis / 1000)})
                          </span>
                        ) : null}
                      </td>
                      {avecContenance ? <td className="whitespace-nowrap px-4 py-4 text-slate-600">{formaterNombreColis(row.nbColis)}</td> : null}
                      {avecContenance ? (
                        <td className="whitespace-nowrap px-4 py-4 font-semibold text-slate-900">{formaterM3(row.volumeM3)}</td>
                      ) : null}
                      <td className="px-6 py-4 text-slate-600">
                        {row.bcRefs.length === 0 ? (
                          "-"
                        ) : (
                          <ul className="space-y-1">
                            {row.bcRefs.map((ref, index) => (
                              <li key={`${ref.code}-${index}`} className="text-xs">
                                <Link
                                  href={`/stock/matiere-premiere/bc/${ref.code}`}
                                  className="font-semibold text-sky-700 underline"
                                >
                                  {ref.code}
                                </Link>{" "}
                                - Qte: {formaterNombre(ref.quantite)}
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td className="px-6 py-4 text-slate-600">
                        {row.importRefs.length === 0 ? (
                          "-"
                        ) : (
                          <ul className="space-y-1">
                            {row.importRefs.map((ref, index) => (
                              <li
                                key={`${dossierKey(ref.nDoss4d, ref.nDossErp)}-${index}`}
                                className="text-xs"
                              >
                                <Link
                                  href={`/stock/matiere-premiere/commande/${encodeDossierId(
                                    ref.nDoss4d,
                                    ref.nDossErp
                                  )}`}
                                  className="font-semibold text-sky-700 underline"
                                >
                                  4D: {ref.nDoss4d || "-"} / ERP: {ref.nDossErp || "-"}
                                </Link>{" "}
                                - Qte: {formaterNombre(ref.qteImportee)}
                                <span
                                  className={`mt-0.5 block font-semibold ${
                                    !ref.datePrevue
                                      ? "italic text-slate-400"
                                      : ref.statut !== "Receptionne Rodis" && ref.datePrevue < aujourdhui
                                        ? "text-red-600"
                                        : "text-emerald-700"
                                  }`}
                                  title={ref.statut ? `Statut du dossier : ${ref.statut}` : undefined}
                                >
                                  Date prevue : {ref.datePrevue ? formatDate(ref.datePrevue) : "non precisee"}
                                  {ref.datePrevue && ref.statut !== "Receptionne Rodis" && ref.datePrevue < aujourdhui ? " (en retard)" : ""}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
