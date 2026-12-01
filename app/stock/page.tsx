import Link from "next/link";
import { supabaseServer } from "@/lib/supabase-server";
import { canDeletePageUser, canViewPathForUser, canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { documentDeLaSource, origineLigneStock, type OrigineStock } from "@/lib/origine-stock-pf";
import { deleteLotStockAction } from "./actions";
import { PersistPageFilters } from "@/app/_components/persist-page-filters";
import { DeleteIconButton } from "@/app/_components/delete-icon-button";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { formatDate, formatDateTime } from "@/lib/format-date";
import { SearchableFilterInput } from "@/app/_components/searchable-filter-input";
import { EditLotForm } from "./edit-lot-form";
import { NOMS_CLIENT_MAX, chercherClientStock, fetchNomsClientsCommandes, motifSortieClient } from "@/lib/stock-client";

const PAGE_SIZE = 200;
// avec un client, la fonction de la base rend toutes ses lignes : le client puis la page sont choisis ensuite
const TOUTES_LES_LIGNES = 1000000;

type SearchParams = Promise<{
  page?: string;
  article_q?: string;
  code_q?: string;
  client_q?: string;
  chambre?: string;
  pays?: string;
  date_from?: string;
  date_to?: string;
  month_from?: string;
  month_to?: string;
  year?: string;
  hide_zero?: string;
}>;

type DisplayStockRow = {
  display_key: string;
  id: number;
  article_id: number | null;
  nom_article: string | null;
  type_article: string | null;
  marque: string | null;
  gamme: string | null;
  mouvement_type: "entree" | "sortie";
  numero_lot: string | null;
  date_fabrication: string | null;
  date_jour: string | null;
  qte_entree: number;
  qte_sortie: number;
  stock_code: number;
  stock_article: number;
  chambre: string | null;
  code_pays: string | null;
  note: string | null;
  created_at: string | null;
  source_import: string | null;
  total_rows: number;
  total_entree_visible: number;
  total_sortie_visible: number;
  code_sortie: string | null;
  livre_pour: string | null;
  numero_bl: string | null;
  preparateur: string | null;
  numero_proforma: string | null;
};

function parseLatestSortieMeta(note: string | null, sourceImport: string | null) {
  const empty = {
    code_sortie: null,
    livre_pour: null,
    numero_bl: null,
    preparateur: null,
    numero_proforma: null,
  };

  if (!note) {
    return empty;
  }

  const lines = note
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .reverse();

  for (const line of lines) {
    if (!line.startsWith("SORTIEWEB|")) {
      if (!line.startsWith("SORTIEIMPORT|")) {
        continue;
      }
    }

    const parts = line.split("|");
    const code = parts[2] || "";
    const livrePour = parts[3] || "";
    let numeroBl = parts[4] || "";
    const preparateur = parts.length >= 7 ? parts[5] || "" : "";
    let numeroProforma = parts.length >= 9 ? parts[8] || "" : "";

    // Anciennes livraisons de commande (avant le 2026-08-11) : le numero de
    // proforma etait glisse par erreur dans le champ BL - meme correctif
    // que app/mouvements/shared.ts (parseSortieMeta), uniquement pour ces
    // lignes historiques de livraison, jamais les sorties manuelles.
    if (!numeroProforma && sourceImport === "web:sortie-commande" && numeroBl && numeroBl !== "-") {
      numeroProforma = numeroBl;
      numeroBl = "";
    }

    return {
      code_sortie: code && code !== "-" ? code : null,
      livre_pour: livrePour && livrePour !== "-" ? livrePour : null,
      numero_bl: numeroBl && numeroBl !== "-" ? numeroBl : null,
      preparateur: preparateur && preparateur !== "-" ? preparateur : null,
      numero_proforma: numeroProforma && numeroProforma !== "-" ? numeroProforma : null,
    };
  }

  return empty;
}

// Colonne "Vient de" : le document d'ou vient chaque ligne affichee (2 petites lectures : le groupe de mouvement des lignes, puis le numero
// des documents). Le lien n'est propose que vers une page que la personne a le droit de voir. Une lecture en panne ne bloque jamais le stock.
async function lireOrigines(rows: DisplayStockRow[], utilisateur: string | null): Promise<Map<string, OrigineStock>> {
  const idsDocuments = [...new Set(rows.filter((row) => documentDeLaSource(row.source_import)).map((row) => row.id))];
  const groupeParLigne = new Map<number, number>();
  const numeroParDocument = new Map<string, { annee: number; numero: number }>();
  if (idsDocuments.length > 0) {
    const { data: lots } = await supabaseServer.from("lots_stock").select("id, mouvement_groupe_id").in("id", idsDocuments);
    for (const lot of (lots ?? []) as { id: number; mouvement_groupe_id: number | null }[]) {
      groupeParLigne.set(lot.id, lot.mouvement_groupe_id ?? lot.id);
    }
    // Lecture seule : un numero pas encore attribue le sera par la page Mouvements (jamais ici, la numerotation suit l'ordre de creation)
    const { data: numeros } = await supabaseServer
      .from("document_numeros")
      .select("kind, ref_id, annee, numero")
      .in("kind", ["TE", "EP", "TS"])
      .in("ref_id", [...new Set(groupeParLigne.values())]);
    for (const n of (numeros ?? []) as { kind: string; ref_id: number; annee: number | null; numero: number }[]) {
      numeroParDocument.set(`${n.kind}:${n.ref_id}`, { annee: Number(n.annee ?? 0), numero: Number(n.numero) });
    }
  }

  const origines = new Map<string, OrigineStock>();
  const droits = new Map<string, Promise<boolean>>();
  const peutVoir = (href: string) => {
    const chemin = href.split(/[?#]/)[0].replace(/\/\d+$/, "/0");
    if (!droits.has(chemin)) droits.set(chemin, canViewPathForUser(utilisateur, chemin));
    return droits.get(chemin)!;
  };
  for (const row of rows) {
    const groupe = groupeParLigne.get(row.id);
    const document = documentDeLaSource(row.source_import);
    const origine = origineLigneStock(row, groupe ?? row.id, document && groupe ? (numeroParDocument.get(`${document.kind}:${groupe}`) ?? null) : null);
    // groupe pas lu : pas de lien (il menerait au mauvais document)
    const href = origine.href && !(document && groupe === undefined) && (await peutVoir(origine.href)) ? origine.href : null;
    origines.set(row.display_key, { libelle: origine.libelle, href });
  }
  return origines;
}

function parseMonthValue(value: string) {
  const month = Number(value || "0");
  if (Number.isNaN(month) || month < 1 || month > 12) {
    return 0;
  }
  return month;
}

function parseYearValue(value: string) {
  const year = Number(value || "0");
  if (Number.isNaN(year) || year < 2000 || year > 2100) {
    return 0;
  }
  return year;
}

export default async function StockPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const currentStockUser = await getCurrentStockUser();
  const canEditStock = await canWritePageUser(currentStockUser, "stock");
  const canDeleteStock = await canDeletePageUser(currentStockUser, "stock");
  const [canWriteMouvementsEntree, canWriteMouvementsSortie] = await Promise.all([
    canWritePageUser(currentStockUser, "mouvementsEntree"),
    canWritePageUser(currentStockUser, "mouvementsSortie"),
  ]);
  const canWriteMouvements = canWriteMouvementsEntree || canWriteMouvementsSortie;
  const articleQ = (params.article_q || "").trim();
  const codeQ = (params.code_q || "").trim();
  const clientQ = (params.client_q || "").trim();
  const chambre = (params.chambre || "").trim();
  const pays = (params.pays || "").trim();
  const dateFrom = (params.date_from || "").trim();
  const dateTo = (params.date_to || "").trim();
  const monthFrom = parseMonthValue((params.month_from || "").trim());
  const monthTo = parseMonthValue((params.month_to || "").trim());
  const selectedYear = parseYearValue((params.year || "").trim());
  const hideZeroStock = (params.hide_zero || "").trim() === "1";
  const currentPage = Math.max(1, Number(params.page || "1") || 1);
  const from = (currentPage - 1) * PAGE_SIZE;

  const filtresStock = {
    p_article_q: articleQ || null,
    p_code_q: codeQ || null,
    p_chambre_q: chambre || null,
    p_pays_q: pays || null,
    p_date_from: dateFrom || null,
    p_date_to: dateTo || null,
    p_month_from: monthFrom || null,
    p_month_to: monthTo || null,
    p_year: selectedYear || null,
    p_hide_zero: hideZeroStock,
  };

  // Sans client : la page demandee, comme toujours. Avec un client : ses SORTIES seulement, filtrees sur le resultat de la meme fonction (les
  // colonnes "Stock code" et "Stock article" restent calculees sur tout le stock). Une panne ou un nom trop vague n'affiche aucune ligne,
  // jamais le stock de tout le monde.
  async function lireLignes() {
    if (!clientQ) {
      const { data, error } = await supabaseServer.rpc("stock_pf_display_rows", { ...filtresStock, p_limit: PAGE_SIZE, p_offset: from });
      return { data, error, count: null as number | null, noms: [] as string[] };
    }
    const { noms, error: erreurClient } = await chercherClientStock(clientQ);
    if (erreurClient) return { data: null, error: { message: erreurClient }, count: 0, noms };
    if (noms.length === 0 || noms.length > NOMS_CLIENT_MAX) return { data: null, error: null, count: 0, noms };
    const { data, error, count } = await supabaseServer
      .rpc("stock_pf_display_rows", { ...filtresStock, p_limit: TOUTES_LES_LIGNES, p_offset: 0 }, { count: "exact" })
      .eq("mouvement_type", "sortie")
      .filter("note", "imatch", motifSortieClient(noms))
      .order("date_jour", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false })
      .range(from, from + PAGE_SIZE - 1);
    // page au-dela de la derniere (filtre garde en memoire) : aucune ligne, comme sans client, et pas un message d'erreur
    if (error?.code === "PGRST103") return { data: null, error: null, count: 0, noms };
    return { data, error, count, noms };
  }

  const [{ data: rowsData, error, count: countClient, noms: nomsClient }, { data: articleSuggestionsData }, { data: yearsData }, clientSuggestions] =
    await Promise.all([
      lireLignes(),
      supabaseServer
        .from("articles")
        .select("id, nom_article")
        .order("nom_article", { ascending: true })
        .limit(5000),
      supabaseServer.rpc("stock_pf_available_years"),
      fetchNomsClientsCommandes(),
    ]);

  const pagedRows: DisplayStockRow[] = ((rowsData as Omit<DisplayStockRow, keyof ReturnType<typeof parseLatestSortieMeta>>[] | null) ?? []).map(
    (row) => ({
      ...row,
      ...parseLatestSortieMeta(row.note, row.source_import),
    })
  );

  const origines = await lireOrigines(pagedRows, currentStockUser);

  const articleSuggestions =
    ((articleSuggestionsData as { id: number; nom_article: string }[] | null) ?? []).map(
      (article) => article.nom_article
    );
  const articleOptions = [...new Set(articleSuggestions)].map((label, index) => ({ id: index, label }));
  const availableYears = ((yearsData as { year: number }[] | null) ?? []).map((row) => row.year);
  const clientOptions = clientSuggestions.map((label, index) => ({ id: index, label }));

  // avec un client, les totaux de la fonction portent sur tout le stock : ils sont refaits sur les lignes affichees
  const totalRows = clientQ ? (countClient ?? 0) : (pagedRows[0]?.total_rows ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalRows / PAGE_SIZE));
  const totalEntree = clientQ ? 0 : (pagedRows[0]?.total_entree_visible ?? 0);
  const totalSortie = clientQ ? pagedRows.reduce((sum, row) => sum + Number(row.qte_sortie), 0) : (pagedRows[0]?.total_sortie_visible ?? 0);

  // Stock article visible : pour chaque article distinct present sur cette
  // page, on garde son solde le plus recent (les lignes arrivent deja
  // triees du plus recent au plus ancien) puis on additionne - meme portee
  // "page actuelle" que Entree/Sortie visible juste au-dessus.
  const totalStockArticleByArticle = new Map<number, number>();
  for (const row of pagedRows) {
    if (!row.article_id) continue;
    if (!totalStockArticleByArticle.has(row.article_id)) {
      totalStockArticleByArticle.set(row.article_id, row.stock_article);
    }
  }
  const totalStockVisible = [...totalStockArticleByArticle.values()].reduce((sum, value) => sum + value, 0);

  function buildPageHref(page: number) {
    const search = new URLSearchParams();
    if (articleQ) search.set("article_q", articleQ);
    if (codeQ) search.set("code_q", codeQ);
    if (clientQ) search.set("client_q", clientQ);
    if (chambre) search.set("chambre", chambre);
    if (pays) search.set("pays", pays);
    if (dateFrom) search.set("date_from", dateFrom);
    if (dateTo) search.set("date_to", dateTo);
    if (monthFrom) search.set("month_from", String(monthFrom));
    if (monthTo) search.set("month_to", String(monthTo));
    if (selectedYear) search.set("year", String(selectedYear));
    if (hideZeroStock) search.set("hide_zero", "1");
    if (page > 1) search.set("page", String(page));
    const qs = search.toString();
    return qs ? `/stock?${qs}` : "/stock";
  }

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#eef5f0_0%,#f8fbf8_50%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <PersistPageFilters />
      <div className="mx-auto w-full space-y-5">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-emerald-700">
                ERP Rodis
              </p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">
                Stock depuis la feuille Entrer
              </h1>
              <p className="mt-2 text-sm text-slate-600">
                Cette page suit les lignes du fichier Excel entrer avec entree, sortie, stock code et stock article.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/gestion-stock-pf" label="Retour gestion stock PF" />
              <RefreshButton />
              {canWriteMouvements ? (
                <>
                  <Link
                    href="/mouvements/produit-fini#entree-stock"
                    className="rounded-full bg-emerald-700 px-4 py-2 text-sm font-semibold text-white"
                  >
                    Entrer
                  </Link>
                  <Link
                    href="/mouvements/produit-fini#sortie-stock"
                    className="rounded-full bg-sky-700 px-4 py-2 text-sm font-semibold text-white"
                  >
                    Sortie
                  </Link>
                </>
              ) : null}
            </div>
          </div>
        </section>

        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <form className="grid gap-3 lg:grid-cols-4 xl:grid-cols-5">
            <SearchableFilterInput
              name="article_q"
              defaultValue={articleQ}
              options={articleOptions}
              placeholder="Ecrire article..."
            />
            <input
              type="text"
              name="code_q"
              defaultValue={codeQ}
              placeholder="Ecrire code / lot..."
              className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
              autoComplete="off"
            />
            <SearchableFilterInput
              key={`client-${clientQ}`}
              name="client_q"
              defaultValue={clientQ}
              options={clientOptions}
              placeholder="Ecrire client..."
            />
            <input
              type="text"
              name="chambre"
              defaultValue={chambre}
              placeholder="Chambre..."
              className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
            />
            <input
              type="text"
              name="pays"
              defaultValue={pays}
              placeholder="Code Ouganda..."
              className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
            />
            <input
              type="date"
              name="date_from"
              defaultValue={dateFrom}
              className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
            />
            <input
              type="date"
              name="date_to"
              defaultValue={dateTo}
              className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
            />
            <select
              name="month_from"
              defaultValue={monthFrom ? String(monthFrom) : ""}
              className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
            >
              <option value="">Mois debut</option>
              {Array.from({ length: 12 }, (_, index) => index + 1).map((month) => (
                <option key={`month-from-${month}`} value={month}>
                  {month}
                </option>
              ))}
            </select>
            <select
              name="month_to"
              defaultValue={monthTo ? String(monthTo) : ""}
              className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
            >
              <option value="">Mois fin</option>
              {Array.from({ length: 12 }, (_, index) => index + 1).map((month) => (
                <option key={`month-to-${month}`} value={month}>
                  {month}
                </option>
              ))}
            </select>
            <select
              name="year"
              defaultValue={selectedYear ? String(selectedYear) : ""}
              className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
            >
              <option value="">Annee</option>
              {availableYears.map((year) => (
                <option key={year} value={year}>
                  {year}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-2 rounded-2xl border border-slate-200 px-4 py-3 text-sm text-slate-700">
              <input
                type="checkbox"
                name="hide_zero"
                value="1"
                defaultChecked={hideZeroStock}
                className="h-4 w-4"
              />
              Cacher stock a 0
            </label>
            <button
              type="submit"
              className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white"
            >
              Filtrer
            </button>
            <Link
              href="/stock"
              className="rounded-2xl border border-slate-200 px-5 py-3 text-center text-sm font-semibold text-slate-700"
            >
              Effacer
            </Link>
          </form>

          {clientQ && !error ? (
            nomsClient.length === 0 ? (
              <p className="mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
                Aucune sortie trouvee pour le client « {clientQ} ».
              </p>
            ) : nomsClient.length > NOMS_CLIENT_MAX ? (
              <p className="mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
                « {clientQ} » correspond a {nomsClient.length} noms : ecris un nom plus precis ou choisis un client dans la liste.
              </p>
            ) : (
              <p className="mt-4 rounded-2xl bg-sky-50 px-4 py-3 text-sm text-sky-900">
                <span className="font-semibold">Sorties du client « {clientQ} » seulement.</span> Nom{nomsClient.length > 1 ? "s" : ""} trouve
                {nomsClient.length > 1 ? "s" : ""} : {nomsClient.join(", ")}.
              </p>
            )
          ) : null}

          <div className="mt-4 grid gap-3 md:grid-cols-3">
            <div className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm">
              Entree visible :
              <span className="ml-2 font-bold text-emerald-900">{totalEntree}</span>
            </div>
            <div className="rounded-2xl bg-sky-50 px-4 py-3 text-sm">
              {clientQ ? "Sortie visible pour ce client :" : "Sortie visible :"}
              <span className="ml-2 font-bold text-sky-900">{totalSortie}</span>
            </div>
            <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm">
              Stock article visible :
              <span className="ml-2 font-bold text-slate-900">{totalStockVisible}</span>
            </div>
          </div>
        </section>

        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h2 className="text-xl font-bold text-slate-900">Modification stock</h2>
              {!canEditStock ? (
                <p className="mt-2 rounded-2xl bg-slate-100 px-4 py-2 text-sm font-medium text-slate-600">
                  Lecture seule : modification cachee pour cet utilisateur.
                </p>
              ) : null}
              <p className="mt-1 text-sm text-slate-600">
                Le site est deja ouvert avec connexion. Tu peux modifier les lignes
                directement ici.
              </p>
            </div>

            <span className="rounded-full bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-800">
              Connecte : {currentStockUser ?? "-"}
            </span>
          </div>
        </section>

        <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          {error ? (
            <div className="p-6">
              <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                {error.message}
              </p>
            </div>
          ) : pagedRows.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">Aucune ligne stock trouvee.</div>
          ) : (
            <div className="max-h-[75vh] overflow-auto">
              <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
                <thead className="bg-slate-50 text-slate-950">
                  <tr>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Date</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Article</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Type</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Gamme</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Lot</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Date fab.</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Entree</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Vient de</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Sortie</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Stock code</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Stock article</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Chambre</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Code Ouganda</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Code sortie</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Client</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Proforma</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Numero BL</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Preparateur</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Date de saisie</th>
                    {canEditStock || canDeleteStock ? <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Modifier</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {pagedRows.map((row) => (
                    <tr key={row.display_key} className="border-t border-slate-100">
                      <td className="px-4 py-3 text-xs text-slate-600">{formatDate(row.date_jour)}</td>
                      <td className="px-4 py-3 font-medium text-slate-900">
                        {row.nom_article || "-"}
                      </td>
                      <td className="px-4 py-3 text-slate-600">{row.type_article || "-"}</td>
                      <td className="px-4 py-3 text-slate-600">{row.gamme || "-"}</td>
                      <td className="px-4 py-3 text-slate-600">{row.numero_lot}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{formatDate(row.date_fabrication)}</td>
                      <td className="px-4 py-3 font-semibold text-emerald-700">
                        {row.mouvement_type === "entree" ? row.qte_entree : 0}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600">
                        {origines.get(row.display_key)?.href ? (
                          <Link
                            href={origines.get(row.display_key)!.href!}
                            prefetch={false}
                            title="Ouvrir ce document"
                            className="font-semibold text-sky-700 underline"
                          >
                            {origines.get(row.display_key)!.libelle}
                          </Link>
                        ) : (
                          origines.get(row.display_key)?.libelle || "-"
                        )}
                      </td>
                      <td className="px-4 py-3 font-semibold text-sky-700">
                        {row.mouvement_type === "sortie" ? row.qte_sortie : 0}
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-900">{row.stock_code}</td>
                      <td className="px-4 py-3 font-semibold text-fuchsia-700">{row.stock_article}</td>
                      <td className="px-4 py-3 text-slate-600">{row.chambre || "-"}</td>
                      <td className="px-4 py-3 text-slate-600">{row.code_pays || "-"}</td>
                      <td className="px-4 py-3 text-slate-600">{row.code_sortie || "-"}</td>
                      <td className="px-4 py-3 text-slate-600">{row.livre_pour || "-"}</td>
                      <td className="px-4 py-3 text-slate-600">{row.numero_proforma || "-"}</td>
                      <td className="px-4 py-3 text-slate-600">{row.numero_bl || "-"}</td>
                      <td className="px-4 py-3 text-slate-600">{row.preparateur || "-"}</td>
                      <td className="px-4 py-3 text-slate-600">{formatDateTime(row.created_at)}</td>
                      {canEditStock || canDeleteStock ? (
                        <td className="px-4 py-3">
                          <details className="min-w-[20rem] rounded-2xl border border-slate-200 bg-slate-50 p-3">
                            <summary className="cursor-pointer text-sm font-semibold text-slate-800">
                              Modifier
                            </summary>
                            {canEditStock ? (
                            <EditLotForm
                              lotId={row.id}
                              numeroLot={row.numero_lot ?? ""}
                              dateFabrication={row.date_fabrication}
                              qteEntree={row.qte_entree}
                              qteSortie={row.qte_sortie}
                              chambre={row.chambre || ""}
                              codePays={row.code_pays || ""}
                              note={row.note || ""}
                            />
                            ) : null}
                            {canDeleteStock ? (
                            <form action={deleteLotStockAction} className="mt-3">
                              <input type="hidden" name="lot_id" value={row.id} />
                              <DeleteIconButton label="Supprimer ligne" />
                            </form>
                            ) : null}
                          </details>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {!error && totalRows > 0 ? (
            <div className="flex items-center justify-between border-t border-slate-100 px-4 py-4 text-sm">
              <p className="text-slate-500">
                Lignes {from + 1} a {Math.min(from + PAGE_SIZE, totalRows)} sur {totalRows}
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
        </section>
      </div>
    </main>
  );
}
