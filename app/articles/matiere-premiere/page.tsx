import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { supabaseServer } from "@/lib/supabase-server";
import { deleteArticleMpAction, updateArticleMpAction } from "./actions";
import { canDeletePageUser, canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { DeleteIconButton } from "@/app/_components/delete-icon-button";
import { SubmitButton } from "@/app/_components/submit-button";
import { SearchableFilterInput } from "@/app/_components/searchable-filter-input";
import { ExportExcelButton } from "@/app/_components/export-excel-button";
import { matchesArticleSearch } from "@/lib/article-search";
import { SQL_CONDITIONNEMENT, SQL_CONTENANCE, conditionnementMpDisponible, contenanceMpDisponible, formaterContenance } from "@/lib/contenance-mp";
import { ChampsContenance } from "@/app/_components/champs-contenance";
import { formaterDimensions, formaterLitres, formaterM3, volumeColisLitres } from "@/lib/volume-colis";

const EXPORT_COLUMNS = [
  { label: "Article", key: "nom_article" },
  { label: "Categorie", key: "categorie" },
  { label: "Sous Famille", key: "sous_famille" },
  { label: "Unite", key: "unite" },
  { label: "Gamme", key: "gamme" },
  { label: "Gamme Statistique", key: "gamme_statistique" },
  { label: "Utilisation", key: "utilisation" },
  { label: "Stock min", key: "min_stock" },
  { label: "Stock max", key: "max_stock" },
];

const PAGE_SIZE = 100;

type ArticleMpRow = {
  id: number;
  nom_article: string;
  categorie: string | null;
  sous_famille: string | null;
  unite: string | null;
  gamme: string | null;
  gamme_statistique: string | null;
  utilisation: string | null;
  min_stock: number | null;
  max_stock: number | null;
  depot_id: number | null;
  // dimensions d'un colis en cm (scripts/sql/add_dimensions_poids_articles.sql), saisies a la reception d'un import ou sur la
  // fiche Produit : le volume est calcule a l'affichage, jamais enregistre
  longueur: number | null;
  largeur: number | null;
  hauteur: number | null;
  contenance?: number | null;
  conditionnement?: string | null;
};

const ARTICLES_MP_COLUMNS =
  "id, nom_article, categorie, sous_famille, unite, gamme, gamme_statistique, utilisation, min_stock, max_stock, depot_id, longueur, largeur, hauteur";

// PostgREST plafonne chaque requete a ~1000 lignes quel que soit le .range()
// demande - la table (~2200 lignes) a donc toujours besoin de plusieurs
// pages, mais elles peuvent etre demandees EN PARALLELE (une seule attente
// reseau au lieu d'une boucle sequentielle qui attend chaque page l'une
// apres l'autre), meme motif que Stock MP/PF avant leur passage en RPC.
async function fetchAllArticlesMp(avecContenance: boolean, avecType: boolean) {
  const pageSize = 1000;
  const colonnes = `${ARTICLES_MP_COLUMNS}${avecContenance ? ", contenance" : ""}${avecType ? ", conditionnement" : ""}`;

  const { count, error: countError } = await supabaseServer
    .from("articles_matiere_premiere")
    .select("id", { count: "exact", head: true });

  if (countError) {
    return { rows: [] as ArticleMpRow[], error: countError };
  }

  const pageCount = Math.max(1, Math.ceil((count ?? 0) / pageSize));

  const pages = await Promise.all(
    Array.from({ length: pageCount }, (_, index) => {
      const from = index * pageSize;
      return supabaseServer
        .from("articles_matiere_premiere")
        .select(colonnes)
        .order("nom_article", { ascending: true })
        .range(from, from + pageSize - 1);
    })
  );

  const rows: ArticleMpRow[] = [];
  for (const page of pages) {
    if (page.error) {
      return { rows, error: page.error };
    }
    rows.push(...((page.data as unknown as ArticleMpRow[] | null) ?? []));
  }

  return { rows, error: null };
}

type SearchParams = Promise<{
  page?: string;
  q?: string;
  categorie?: string;
  gamme?: string;
}>;

export default async function ArticlesMatierePremierePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  noStore();
  const params = await searchParams;
  const currentStockUser = await getCurrentStockUser();
  const canWriteArticles = await canWritePageUser(currentStockUser, "articlesMatierePremiereNouvelle");
  const canEditArticles = await canWritePageUser(currentStockUser, "articlesMatierePremiere");
  const canDeleteArticles = await canDeletePageUser(currentStockUser, "articlesMatierePremiere");
  const currentPage = Math.max(1, Number(params.page || "1") || 1);
  const q = (params.q || "").trim();
  const categorie = (params.categorie || "").trim();
  const gamme = (params.gamme || "").trim();
  const from = (currentPage - 1) * PAGE_SIZE;
  const to = from + PAGE_SIZE - 1;

  const [avecContenance, avecType] = await Promise.all([contenanceMpDisponible(), conditionnementMpDisponible()]);
  const [{ rows: allArticles, error: fetchError }, depotsResult] = await Promise.all([
    fetchAllArticlesMp(avecContenance, avecType),
    supabaseServer.from("depots").select("id, nom").order("nom", { ascending: true }),
  ]);
  const depots = ((depotsResult.data ?? []) as { id: number; nom: string }[]).map((d) => ({
    id: d.id,
    label: d.nom,
  }));
  const depotNomById = new Map(depots.map((d) => [d.id, d.label]));

  const qLower = q.toLowerCase();
  const categorieLower = categorie.toLowerCase();
  const gammeLower = gamme.toLowerCase();

  const filteredArticles = allArticles.filter((article) => {
    if (qLower && !matchesArticleSearch(article.nom_article, qLower)) return false;
    if (
      categorieLower &&
      !String(article.categorie ?? "").toLowerCase().includes(categorieLower)
    )
      return false;
    if (gammeLower && !String(article.gamme ?? "").toLowerCase().includes(gammeLower)) return false;
    return true;
  });

  // Export Excel : les 3 dimensions et le volume d'un colis en litres (vide quand les dimensions ne sont pas toutes renseignees)
  const lignesExport = filteredArticles.map((article) => ({
    ...article,
    volume_colis_litres: volumeColisLitres(article.longueur, article.largeur, article.hauteur),
  }));

  const totalArticles = filteredArticles.length;
  const totalPages = Math.max(1, Math.ceil(totalArticles / PAGE_SIZE));
  const articles = filteredArticles.slice(from, to + 1);
  const categorieOptions = (
    [...new Set(allArticles.map((article) => article.categorie).filter(Boolean))] as string[]
  ).map((label, index) => ({ id: index, label }));
  const gammeOptions = (
    [...new Set(allArticles.map((article) => article.gamme).filter(Boolean))] as string[]
  ).map((label, index) => ({ id: index, label }));
  const articleOptions = [...new Set(allArticles.map((article) => article.nom_article))].map(
    (label, index) => ({ id: index, label })
  );

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#f4efe5_0%,#fbf8f2_45%,#ffffff_100%)] px-6 py-8 text-slate-900 lg:px-10">
      <div className="mx-auto w-full space-y-6">
        <div className="flex flex-col gap-4 rounded-[2rem] border border-black/5 bg-white/85 p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)] backdrop-blur sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.18em] text-amber-700">
              ERP Rodis
            </p>
            <h1 className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">
              Articles Matiere Premiere
            </h1>
            <p className="mt-2 text-sm leading-6 text-slate-600 sm:text-base">
              Article, categorie et unite viennent du fichier Excel. Gamme n&apos;existe pas dans
              le fichier - tu peux la remplir ici.
            </p>
          </div>

          <div className="flex flex-wrap gap-3">
            <BackButton href="/stock/matiere-premiere" label="Retour gestion stock MP" />
            <ExportExcelButton
              rows={lignesExport}
              columns={[
                ...EXPORT_COLUMNS,
                ...(avecContenance ? [{ label: "Contenance (kg ou pièces)", key: "contenance" }] : []),
                ...(avecType ? [{ label: "Type de contenance", key: "conditionnement" }] : []),
                { label: "Longueur colis (cm)", key: "longueur" },
                { label: "Largeur colis (cm)", key: "largeur" },
                { label: "Hauteur colis (cm)", key: "hauteur" },
                { label: "Volume colis (L)", key: "volume_colis_litres" },
              ]}
              filename={`articles-matiere-premiere-${new Date().toISOString().slice(0, 10)}.xlsx`}
            />
            <RefreshButton />
            {canWriteArticles ? (
              <Link
                href="/articles/matiere-premiere/nouvelle"
                className="rounded-full bg-amber-500 px-5 py-2 text-sm font-semibold text-white transition hover:bg-amber-400"
              >
                Ajouter article
              </Link>
            ) : null}
          </div>
        </div>

        {(!avecContenance || !avecType) && canEditArticles ? (
          <p className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-900">
            Pour saisir la contenance des articles (Sac, Fût, Barrique, Carton, Bidon, Colis, en kg), exécutez d&apos;abord le SQL{" "}
            <code className="rounded bg-white px-1.5 py-0.5 text-xs">{avecContenance ? SQL_CONDITIONNEMENT : SQL_CONTENANCE}</code>{" "}
            dans Supabase (SQL Editor).
          </p>
        ) : null}

        <section className="overflow-hidden rounded-[2rem] border border-black/5 bg-white shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
          <form className="grid gap-3 border-b border-slate-100 p-6 md:grid-cols-4">
            <SearchableFilterInput
              name="q"
              defaultValue={q}
              options={articleOptions}
              placeholder="Rechercher un article..."
            />
            <SearchableFilterInput
              name="categorie"
              defaultValue={categorie}
              options={categorieOptions}
              placeholder="Categorie..."
            />
            <SearchableFilterInput
              name="gamme"
              defaultValue={gamme}
              options={gammeOptions}
              placeholder="Gamme..."
            />
            <button
              type="submit"
              className="rounded-2xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white transition hover:bg-slate-800"
            >
              Filtrer
            </button>
          </form>

          {fetchError ? (
            <div className="px-6 py-8">
              <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                {fetchError.message}
              </p>
            </div>
          ) : articles.length === 0 ? (
            <div className="px-6 py-8 text-sm text-slate-500">
              Aucun article trouve pour le moment.
            </div>
          ) : (
            <>
              <div className="max-h-[75vh] overflow-auto">
                <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
                  <thead className="bg-slate-50 text-slate-950">
                    <tr>
                      <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Article</th>
                      <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Categorie</th>
                      <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Sous Famille</th>
                      <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Unite</th>
                      {avecContenance ? (
                        <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Contenance</th>
                      ) : null}
                      <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Dimensions colis (cm)</th>
                      <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Volume colis</th>
                      <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Gamme</th>
                      <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Gamme Statistique</th>
                      <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Utilisation</th>
                      <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Stock min</th>
                      <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Stock max</th>
                      <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Depot</th>
                      {canEditArticles ? <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Modifier</th> : null}
                      {canDeleteArticles ? (
                        <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Supprimer</th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {articles.map((article) => (
                      <tr key={article.id} className="border-t border-slate-100 align-top">
                        <td className="px-6 py-4 font-medium text-slate-900">{article.nom_article}</td>
                        <td className="px-6 py-4 text-slate-600">{article.categorie || "-"}</td>
                        <td className="px-6 py-4 text-slate-600">{article.sous_famille || "-"}</td>
                        <td className="px-6 py-4 text-slate-600">{article.unite || "-"}</td>
                        {avecContenance ? (
                          <td className="px-6 py-4 text-slate-600">{formaterContenance(article.contenance, article.conditionnement, article.unite)}</td>
                        ) : null}
                        <td className="px-6 py-4 text-slate-600">
                          {formaterDimensions(article.longueur, article.largeur, article.hauteur)}
                        </td>
                        <td className="px-6 py-4 text-slate-600">
                          {(() => {
                            const litres = volumeColisLitres(article.longueur, article.largeur, article.hauteur);
                            return litres === null ? (
                              "-"
                            ) : (
                              <>
                                <span className="font-semibold text-slate-900">{formaterLitres(litres)}</span>
                                <span className="block text-xs text-slate-400">{formaterM3(litres / 1000)}</span>
                              </>
                            );
                          })()}
                        </td>
                        <td className="px-6 py-4 text-slate-600">{article.gamme || "-"}</td>
                        <td className="px-6 py-4 text-slate-600">{article.gamme_statistique || "-"}</td>
                        <td className="px-6 py-4 text-slate-600">{article.utilisation || "-"}</td>
                        <td className="px-6 py-4 text-slate-600">{article.min_stock ?? "-"}</td>
                        <td className="px-6 py-4 text-slate-600">{article.max_stock ?? "-"}</td>
                        <td className="px-6 py-4 text-slate-600">
                          {article.depot_id ? depotNomById.get(article.depot_id) ?? `Depot #${article.depot_id}` : "-"}
                        </td>
                        {canEditArticles ? (
                          <td className="px-6 py-4">
                            <details className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
                              <summary className="cursor-pointer text-sm font-semibold text-slate-800">
                                Modifier
                              </summary>

                              <form action={updateArticleMpAction} className="mt-4 grid gap-3">
                                <input type="hidden" name="article_id" value={article.id} />
                                <input
                                  type="text"
                                  name="nom_article"
                                  defaultValue={article.nom_article}
                                  className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
                                  required
                                />
                                <input
                                  type="text"
                                  name="categorie"
                                  defaultValue={article.categorie || ""}
                                  placeholder="Categorie"
                                  className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
                                />
                                <input
                                  type="text"
                                  name="sous_famille"
                                  defaultValue={article.sous_famille || ""}
                                  placeholder="Sous Famille"
                                  className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
                                />
                                <input
                                  type="text"
                                  name="unite"
                                  defaultValue={article.unite || ""}
                                  placeholder="Unite"
                                  className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
                                />
                                {avecContenance ? (
                                  <ChampsContenance
                                    contenance={article.contenance}
                                    conditionnement={article.conditionnement}
                                    unite={article.unite}
                                    avecType={avecType}
                                    classeChamp="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
                                  />
                                ) : null}
                                <input
                                  type="text"
                                  name="gamme"
                                  defaultValue={article.gamme || ""}
                                  placeholder="Gamme"
                                  className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
                                />
                                <input
                                  type="text"
                                  name="gamme_statistique"
                                  defaultValue={article.gamme_statistique || ""}
                                  placeholder="Gamme Statistique"
                                  className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
                                />
                                <input
                                  type="text"
                                  name="utilisation"
                                  defaultValue={article.utilisation || ""}
                                  placeholder="Utilisation"
                                  className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
                                />
                                <div className="grid gap-3 sm:grid-cols-2">
                                  <input
                                    type="number"
                                    step="0.01"
                                    name="min_stock"
                                    defaultValue={article.min_stock ?? ""}
                                    placeholder="Stock min"
                                    className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
                                  />
                                  <input
                                    type="number"
                                    step="0.01"
                                    name="max_stock"
                                    defaultValue={article.max_stock ?? ""}
                                    placeholder="Stock max"
                                    className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
                                  />
                                </div>
                                <select
                                  name="depot_id"
                                  defaultValue={article.depot_id ? String(article.depot_id) : ""}
                                  className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
                                >
                                  <option value="">Sans depot</option>
                                  {depots.map((depot) => (
                                    <option key={depot.id} value={depot.id}>
                                      {depot.label}
                                    </option>
                                  ))}
                                </select>

                                <div>
                                  <SubmitButton
                                    pendingLabel="Enregistrement..."
                                    className="rounded-full bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-800"
                                  >
                                    Enregistrer
                                  </SubmitButton>
                                </div>
                              </form>
                            </details>
                          </td>
                        ) : null}
                        {canDeleteArticles ? (
                          <td className="px-6 py-4">
                            <form action={deleteArticleMpAction}>
                              <input type="hidden" name="article_id" value={article.id} />
                              <DeleteIconButton label="Supprimer article" />
                            </form>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between border-t border-slate-100 px-6 py-4 text-sm">
                <p className="text-slate-500">
                  Lignes {from + 1} a {Math.min(from + PAGE_SIZE, totalArticles)} sur {totalArticles}
                </p>

                <div className="flex gap-3">
                  <Link
                    href={`/articles/matiere-premiere?page=1&q=${encodeURIComponent(q)}&categorie=${encodeURIComponent(categorie)}&gamme=${encodeURIComponent(gamme)}`}
                    className={`rounded-full px-4 py-2 font-semibold ${
                      currentPage === 1
                        ? "pointer-events-none bg-slate-100 text-slate-400"
                        : "bg-white text-slate-900 ring-1 ring-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    Premiere
                  </Link>
                  <Link
                    href={`/articles/matiere-premiere?page=${Math.max(1, currentPage - 1)}&q=${encodeURIComponent(q)}&categorie=${encodeURIComponent(categorie)}&gamme=${encodeURIComponent(gamme)}`}
                    className={`rounded-full px-4 py-2 font-semibold ${
                      currentPage === 1
                        ? "pointer-events-none bg-slate-100 text-slate-400"
                        : "bg-slate-900 text-white hover:bg-slate-800"
                    }`}
                  >
                    Precedent
                  </Link>
                  <Link
                    href={`/articles/matiere-premiere?page=${Math.min(totalPages, currentPage + 1)}&q=${encodeURIComponent(q)}&categorie=${encodeURIComponent(categorie)}&gamme=${encodeURIComponent(gamme)}`}
                    className={`rounded-full px-4 py-2 font-semibold ${
                      currentPage >= totalPages
                        ? "pointer-events-none bg-slate-100 text-slate-400"
                        : "bg-slate-900 text-white hover:bg-slate-800"
                    }`}
                  >
                    Suivant
                  </Link>
                  <Link
                    href={`/articles/matiere-premiere?page=${totalPages}&q=${encodeURIComponent(q)}&categorie=${encodeURIComponent(categorie)}&gamme=${encodeURIComponent(gamme)}`}
                    className={`rounded-full px-4 py-2 font-semibold ${
                      currentPage >= totalPages
                        ? "pointer-events-none bg-slate-100 text-slate-400"
                        : "bg-white text-slate-900 ring-1 ring-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    Derniere
                  </Link>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
