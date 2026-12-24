import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { ExportExcelButton } from "@/app/_components/export-excel-button";
import { SearchableFilterInput } from "@/app/_components/searchable-filter-input";
import {
  SEUIL_ROTATION_FAIBLE,
  SEUIL_ROTATION_FORTE,
  SEUIL_ROTATION_MOYENNE,
} from "@/lib/rotation-mp-article";
import { formaterNombre } from "@/lib/formats";
import { type NiveauRotation } from "./donnees";
import { preparerRotation, formatSeuil, CLASSIFICATIONS, type CleTri } from "./preparer";

function niveauLabel(niveau: NiveauRotation) {
  switch (niveau) {
    case "FORTE":
      return "Forte rotation";
    case "MOYENNE":
      return "Rotation moyenne";
    case "FAIBLE":
      return "Faible rotation";
    case "DORMANT":
      return "Dormant";
  }
}

function niveauBadgeClasses(niveau: NiveauRotation) {
  switch (niveau) {
    case "FORTE":
      return "bg-emerald-100 text-emerald-900";
    case "MOYENNE":
      return "bg-amber-100 text-amber-900";
    case "FAIBLE":
      return "bg-red-100 text-red-900";
    case "DORMANT":
      return "bg-slate-200 text-slate-800";
  }
}

type SearchParams = Promise<{
  article?: string;
  categorie?: string;
  gamme?: string;
  gamme_statistique?: string;
  niveau?: string;
  tout?: string;
  tri?: string;
  ordre?: string;
}>;
const TRIS: { cle: CleTri; label: string }[] = [
  { cle: "rotation", label: "Rotation" },
  { cle: "stock", label: "Stock actuel (quantite)" },
  { cle: "conso12", label: "Consommation 12 mois (quantite)" },
  { cle: "conso1", label: "Consommation dernier mois (quantite)" },
];

// Les ~1800 articles rendaient ~7,6 Mo de HTML a chaque ouverture : le tableau
// montre les plus forts de la liste triee, "Voir tout" affiche le reste (le
// filtre et l'export Excel portent toujours sur tout).
const LIMITE_LIGNES = 150;

export default async function RotationStockMpPage({ searchParams }: { searchParams: SearchParams }) {
  noStore();
  const params = await searchParams;
  const articleFilter = (params.article || "").trim();
  const categorieFilter = (params.categorie || "").trim().toLowerCase();
  const gammeFilter = (params.gamme || "").trim().toLowerCase();
  const gammeStatistiqueFilter = (params.gamme_statistique || "").trim().toLowerCase();
  const niveauFilter = (params.niveau || "").trim().toUpperCase() as NiveauRotation | "";
  const triParam = (params.tri || "").trim();
  const tri: CleTri = TRIS.some((option) => option.cle === triParam) ? (triParam as CleTri) : "rotation";
  const ordre: "desc" | "asc" = params.ordre === "asc" ? "asc" : "desc";
  const hasFilters = Boolean(
    articleFilter || categorieFilter || gammeFilter || gammeStatistiqueFilter || niveauFilter || params.tri || params.ordre
  );

  // Stock actuel = somme entree-sortie de tous les mouvements de l'article
  // (meme calcul que Stock Actuel MP / Stock Alert MP). Consommation 12 mois
  // = sortie des 12 derniers mois seulement (date_jour, meme convention
  // "AAAA-MM-JJ" que le reste de l'appli). Consommation dernier mois =
  // sortie reelle du dernier mois (pas le total 12 mois divise par 12 - une
  // vraie fenetre glissante d'un mois, meme logique que "Consommation
  // dernier mois" sur Stock Alert MP). Stock avant 12 mois = solde des
  // mouvements anterieurs au debut de la periode - sert a calculer un stock
  // moyen sur la periode plutot que le seul stock du jour.
  const {
    articles,
    depotEPret,
    error,
    nombreParClassification,
    nombreSansRotation,
    totalArticles,
    pourcentageDuTotal,
    seuilClassification,
    fondClassification,
    libelleClassification,
    rotationRows,
    articleOptions,
    categorieOptions,
    gammeOptions,
  } = await preparerRotation({ articleFilter, categorieFilter, gammeFilter, gammeStatistiqueFilter, niveauFilter, tri, ordre });
  const gammeStatistiqueOptions = (
    [...new Set(articles.map((article) => article.gamme_statistique).filter(Boolean))] as string[]
  )
    .sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }))
    .map((label, index) => ({ id: index, label }));

  const triParDefaut = tri === "rotation" && ordre === "desc";
  const baseParams = (extra: Record<string, string>) =>
    new URLSearchParams({
      ...(articleFilter ? { article: articleFilter } : {}),
      ...(categorieFilter ? { categorie: categorieFilter } : {}),
      ...(gammeFilter ? { gamme: gammeFilter } : {}),
      ...(gammeStatistiqueFilter ? { gamme_statistique: gammeStatistiqueFilter } : {}),
      ...(niveauFilter ? { niveau: niveauFilter } : {}),
      ...(triParDefaut ? {} : { tri, ordre }),
      ...extra,
    }).toString();
  // En-tete cliquable : 1er clic = du plus grand au plus petit, re-clic sur la meme colonne = ordre inverse
  const hrefTri = (cle: CleTri) =>
    `/stock/matiere-premiere/rotation?${baseParams({ tri: cle, ordre: tri === cle && ordre === "desc" ? "asc" : "desc" })}`;
  const fleche = (cle: CleTri) => (tri === cle ? (ordre === "desc" ? " ↓" : " ↑") : "");

  const toutAffiche = params.tout === "1";
  const rotationRowsAffichees = toutAffiche ? rotationRows : rotationRows.slice(0, LIMITE_LIGNES);
  const hrefVoirTout = `/stock/matiere-premiere/rotation?${baseParams({ tout: "1" })}`;

  const exportColumns = [
    { label: "Article", key: "article" },
    { label: "Categorie", key: "categorie" },
    { label: "Gamme", key: "gamme" },
    { label: "Gamme statistique", key: "gammeStatistique" },
    { label: "Utilisation", key: "utilisation" },
    { label: "Unite", key: "unite" },
    { label: "Stock actuel", key: "stockActuel" },
    { label: "Stock il y a 12 mois", key: "stockAvant12Mois" },
    { label: "Stock moyen (12 mois)", key: "stockMoyen" },
    { label: "Consommation (12 mois)", key: "consommation12Mois" },
    { label: "Consommation (dernier mois)", key: "consommationParMois" },
    { label: "Rotation", key: "rotation" },
    { label: "Classification", key: "niveau" },
    { label: "Jours de couverture", key: "joursCouverture" },
  ];

  const exportRows = rotationRows.map((row) => ({
    article: row.nom_article,
    categorie: row.categorie || "-",
    gamme: row.gamme || "-",
    gammeStatistique: row.gamme_statistique || "-",
    // une utilisation par ligne dans la cellule Excel (classeur mis en forme : texte a la ligne)
    utilisation: row.utilisations.length > 0 ? row.utilisations.join("\n") : "-",
    unite: row.unite || "-",
    stockActuel: row.stock_actuel,
    stockAvant12Mois: row.stock_avant_12_mois,
    stockMoyen: row.stock_moyen,
    consommation12Mois: row.consommation_12_mois,
    consommationParMois: row.consommation_par_mois,
    rotation: row.rotation === null ? "-" : row.rotation,
    niveau: row.niveau === null ? "-" : niveauLabel(row.niveau),
    joursCouverture: row.jours_couverture === null ? "-" : row.jours_couverture,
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
              Rotation de Stock MP
            </h1>
            <p className="mt-2 text-sm leading-6 text-slate-600 sm:text-base">
              Tout est calcule sur le Depot E seulement : le stock, le stock d&apos;il y a 12 mois et les sorties des autres depots ne
              comptent pas. Rotation = consommation des 12 derniers mois / stock moyen (moyenne entre le stock
              d&apos;il y a 12 mois et le stock actuel - combien de fois le stock a ete renouvele
              dans l&apos;annee). Jours de couverture = a la vitesse actuelle, combien de jours le
              stock restant tiendrait. Classification selon la rotation par an : Forte ({formatSeuil(SEUIL_ROTATION_FORTE)} ou plus), Moyenne (de{" "}
              {formatSeuil(SEUIL_ROTATION_MOYENNE)} a moins de {formatSeuil(SEUIL_ROTATION_FORTE)}), Faible (de{" "}
              {formatSeuil(SEUIL_ROTATION_FAIBLE)} a moins de {formatSeuil(SEUIL_ROTATION_MOYENNE)}), Dormant (moins de{" "}
              {formatSeuil(SEUIL_ROTATION_FAIBLE)}, sorties nulles comprises). La rotation est arrondie a 2 decimales avant de classer : la valeur affichee est celle qui compte. Tri par defaut : du plus rapide au plus lent ; avec &laquo; Trier par &raquo; (ou en cliquant sur une colonne) on classe par quantite, du plus grand au plus petit.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <BackButton href="/stock/matiere-premiere/rapport" label="Retour rapport" />
            <ExportExcelButton
              rows={exportRows}
              sheets={[{ name: "Export", rows: exportRows }]}
              columns={exportColumns}
              filename={`rotation-stock-mp-${new Date().toISOString().slice(0, 10)}.xlsx`}
            />
            <RefreshButton />
          </div>
        </div>

        {!error && !depotEPret ? (
          <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
            Le calcul sur le Depot E seulement n&apos;est pas encore actif : lance d&apos;abord le script SQL
            add_depot_rotation_stock_mp_agregats.sql dans Supabase (SQL Editor). En attendant, cette page compte TOUS les depots.
          </p>
        ) : null}

        <section className="rounded-[2rem] border border-black/5 bg-white p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
          <div className="mb-6 overflow-x-auto">
            <p className="text-sm font-black uppercase tracking-wide text-slate-700">Repartition par classification</p>
            <table className="mt-2 w-full min-w-[34rem] border-collapse text-center text-base">
              <thead>
                <tr className="bg-[#1f4e79] text-white">
                  <th className="border border-slate-300 px-4 py-2 font-semibold">Classification</th>
                  <th className="border border-slate-300 px-4 py-2 font-semibold">Nombre d&apos;articles</th>
                  <th className="border border-slate-300 px-4 py-2 font-semibold">% du total</th>
                  <th className="border border-slate-300 px-4 py-2 font-semibold">Seuil rotation / an</th>
                </tr>
              </thead>
              <tbody>
                {CLASSIFICATIONS.map((item) => (
                  <tr key={item} className={fondClassification[item]}>
                    <td className="border border-slate-300 px-4 py-2 font-semibold">
                      <a
                        href={`/stock/matiere-premiere/rotation?${baseParams({ niveau: niveauFilter === item ? "" : item })}`}
                        className={`hover:underline ${niveauFilter === item ? "underline" : ""}`}
                      >
                        {libelleClassification[item]}
                      </a>
                    </td>
                    <td className="border border-slate-300 px-4 py-2 tabular-nums">
                      {(nombreParClassification.get(item) ?? 0).toLocaleString("fr-FR")}
                    </td>
                    <td className="border border-slate-300 px-4 py-2 tabular-nums">
                      {pourcentageDuTotal(nombreParClassification.get(item) ?? 0)}
                    </td>
                    <td className="border border-slate-300 px-4 py-2 tabular-nums">{seuilClassification[item]}</td>
                  </tr>
                ))}
                {nombreSansRotation > 0 ? (
                  <tr className="bg-slate-100 text-slate-600">
                    <td className="border border-slate-300 px-4 py-2 font-semibold">Sans rotation</td>
                    <td className="border border-slate-300 px-4 py-2 tabular-nums">
                      {nombreSansRotation.toLocaleString("fr-FR")}
                    </td>
                    <td className="border border-slate-300 px-4 py-2 tabular-nums">{pourcentageDuTotal(nombreSansRotation)}</td>
                    <td className="border border-slate-300 px-4 py-2">stock moyen a 0 : pas de calcul</td>
                  </tr>
                ) : null}
                <tr className="font-black">
                  <td className="border border-slate-300 px-4 py-2 text-left">Total articles</td>
                  <td className="border border-slate-300 px-4 py-2 tabular-nums">{totalArticles.toLocaleString("fr-FR")}</td>
                  <td className="border border-slate-300 px-4 py-2" />
                  <td className="border border-slate-300 px-4 py-2" />
                </tr>
              </tbody>
            </table>
          </div>

          <div className="mb-5 flex flex-wrap gap-2">
            {(["FORTE", "MOYENNE", "FAIBLE", "DORMANT"] as NiveauRotation[]).map((item) => (
              <a
                key={item}
                href={`/stock/matiere-premiere/rotation?${baseParams({ niveau: niveauFilter === item ? "" : item })}`}
                className={`rounded-full px-4 py-2 text-sm font-semibold transition hover:opacity-90 ${
                  niveauFilter === item ? "ring-2 ring-slate-900" : ""
                } ${niveauBadgeClasses(item)}`}
              >
                {niveauLabel(item)}
              </a>
            ))}
          </div>

          <form className="grid gap-3 sm:grid-cols-4">
            <SearchableFilterInput
              name="article"
              defaultValue={articleFilter}
              options={articleOptions}
              placeholder="Article..."
            />
            <SearchableFilterInput
              name="categorie"
              defaultValue={params.categorie || ""}
              options={categorieOptions}
              placeholder="Categorie..."
            />
            <SearchableFilterInput
              name="gamme"
              defaultValue={params.gamme || ""}
              options={gammeOptions}
              placeholder="Gamme..."
            />
            <SearchableFilterInput
              name="gamme_statistique"
              defaultValue={params.gamme_statistique || ""}
              options={gammeStatistiqueOptions}
              placeholder="Gamme statistique..."
            />
            <input type="hidden" name="niveau" value={niveauFilter} />
            <label className="grid gap-1 text-xs font-semibold text-slate-500">
              Trier par
              <select
                name="tri"
                defaultValue={tri}
                className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
              >
                {TRIS.map((option) => (
                  <option key={option.cle} value={option.cle}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-xs font-semibold text-slate-500">
              Ordre
              <select
                name="ordre"
                defaultValue={ordre}
                className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
              >
                <option value="desc">Du plus grand au plus petit</option>
                <option value="asc">Du plus petit au plus grand</option>
              </select>
            </label>
            <div className="flex items-end gap-3">
              <button
                type="submit"
                className="rounded-2xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white transition hover:bg-slate-800"
              >
                Filtrer
              </button>
              {hasFilters ? (
                <a
                  href="/stock/matiere-premiere/rotation"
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
          ) : rotationRows.length === 0 ? (
            <div className="px-6 py-8 text-sm text-slate-500">
              {hasFilters ? "Aucun resultat pour ce filtre." : "Aucun article pour le moment."}
            </div>
          ) : (
            <div className="max-h-[75vh] overflow-auto">
              <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
                <thead className="bg-slate-50 text-slate-950">
                  <tr>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Article</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Categorie</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Gamme</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Gamme statistique</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Utilisation</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Unite</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">
                      <a href={hrefTri("stock")} className="underline decoration-dotted">Stock actuel{fleche("stock")}</a>
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Stock il y a 12 mois</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Stock moyen (12 mois)</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">
                      <a href={hrefTri("conso12")} className="underline decoration-dotted">Consommation (12 mois){fleche("conso12")}</a>
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">
                      <a href={hrefTri("conso1")} className="underline decoration-dotted">Consommation (dernier mois){fleche("conso1")}</a>
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">
                      <a href={hrefTri("rotation")} className="underline decoration-dotted">Rotation{fleche("rotation")}</a>
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Classification</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Jours de couverture</th>
                  </tr>
                </thead>
                <tbody>
                  {rotationRowsAffichees.map((row) => (
                    <tr key={row.article_id} className="border-t border-slate-100 align-top">
                      <td className="px-6 py-4 font-medium text-slate-900">{row.nom_article}</td>
                      <td className="px-6 py-4 text-slate-600">{row.categorie || "-"}</td>
                      <td className="px-6 py-4 text-slate-600">{row.gamme || "-"}</td>
                      <td className="px-6 py-4 text-slate-600">{row.gamme_statistique || "-"}</td>
                      {/* Une utilisation par ligne, chacune dans son cadre (jamais collees les unes aux autres) */}
                      <td className="min-w-[14rem] max-w-xs px-6 py-4 text-slate-600">
                        {row.utilisations.length === 0 ? (
                          "-"
                        ) : (
                          <ul className="space-y-1">
                            {row.utilisations.map((utilisation, index) => (
                              <li
                                key={`${index}-${utilisation}`}
                                className="rounded-md border border-slate-300 px-2 py-0.5 text-xs text-slate-700"
                              >
                                {utilisation}
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td className="px-6 py-4 text-slate-600">{row.unite || "-"}</td>
                      <td className="px-6 py-4 text-slate-600">{formaterNombre(row.stock_actuel)}</td>
                      <td className="px-6 py-4 text-slate-600">{formaterNombre(row.stock_avant_12_mois)}</td>
                      <td className="px-6 py-4 text-slate-600">{formaterNombre(row.stock_moyen)}</td>
                      <td className="px-6 py-4 font-semibold text-sky-700">
                        {formaterNombre(row.consommation_12_mois)}
                      </td>
                      <td className="px-6 py-4 text-slate-600">
                        {formaterNombre(row.consommation_par_mois)}
                      </td>
                      <td className="px-6 py-4">
                        {row.rotation === null ? (
                          <span className="text-slate-400">-</span>
                        ) : (
                          <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
                            {formaterNombre(row.rotation)}x / an
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        {row.niveau === null ? (
                          <span className="text-slate-400">-</span>
                        ) : (
                          <span
                            className={`rounded-full px-3 py-1 text-xs font-semibold ${niveauBadgeClasses(
                              row.niveau
                            )}`}
                          >
                            {niveauLabel(row.niveau)}
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4 text-slate-600">
                        {row.jours_couverture === null ? "-" : `${formaterNombre(row.jours_couverture)} j`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rotationRowsAffichees.length < rotationRows.length ? (
                <div className="flex items-center justify-between gap-3 border-t border-slate-100 bg-slate-50 px-6 py-4 text-sm text-slate-600">
                  <span>
                    {rotationRowsAffichees.length} premiers affiches sur {rotationRows.length}.
                  </span>
                  <a href={hrefVoirTout} className="font-semibold text-sky-700 underline">
                    Voir tout ({rotationRows.length})
                  </a>
                </div>
              ) : null}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
