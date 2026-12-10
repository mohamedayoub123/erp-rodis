import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { calculerComposantsFamille } from "@/lib/composants-conditionnement";
import { type ComposantArticle } from "@/lib/composants-types";
import { ToutesFamillesExportButton } from "./export-toutes-familles-button";
import { LienParType } from "./lien-par-type";
import { LienListeClients } from "./lien-liste-clients";
import { FAMILY_ORDER, FAMILY_BUTTON_STYLES, fetchDynamicFamilies } from "./family-lib";
import { EMPTY_TABLE_FAMILIES, loadFamilyTableData, loadSharedFamilyData } from "./family-data";
import { loadManquantData } from "./manquant-data";
import { normalizeArticle } from "./stock-articles";
import { renderArticleManquantInsideTableau } from "./vue-article-manquant";
import { renderGenericFamilyTemplate } from "./vue-famille";

// Le bouton "Exporter toutes les familles" calcule tout le tableau (toutes les familles + la feuille
// Article manquant) dans une action serveur de cette page : on lui laisse le temps.
export const maxDuration = 60;

type SearchParams = Promise<{
  famille?: string;
  hideStand?: string;
  vue?: string;
  negatif?: string;
  // Colonnes de commande retirees de la vue "Article manquant" (une valeur par colonne).
  retirees?: string | string[];
}>;

export default async function TableauCommandesPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  noStore();
  const currentUser = await getCurrentStockUser();
  const canEditNote = await canWritePageUser(currentUser, "commandesDetail");
  const params = await searchParams;
  const familleQuery = String(params.famille || "").trim();
  const hideStand = String(params.hideStand || "").trim() === "1";
  const colonnesRetirees = (Array.isArray(params.retirees) ? params.retirees : params.retirees ? [params.retirees] : [])
    .map((key) => String(key))
    .filter(Boolean);
  // Bouton "Voir seulement les manques" - ne garde que les articles dont le
  // RESTE, une fois la quantite deja en cours de Conditionnement ajoutee,
  // reste negatif (demande explicite : le manque "brut" peut deja etre
  // couvert par ce qui est en train d'etre conditionne).
  const onlyNegatif = String(params.negatif || "").trim() === "1";
  const viewQuery = String(params.vue || "").trim().toLowerCase();
  const showMissingView = viewQuery === "manquant";

  if (showMissingView) {
    const selectedFamille = familleQuery || "";
    const families = [...FAMILY_ORDER, ...(await fetchDynamicFamilies())];

    // Calcul partage avec l'export "Toutes les familles" (feuille Article manquant) : voir manquant-data.ts
    const { sharedCommandColumns, sections, qtEnCoursConditionnementByArticle, articleIdsByKey, articlesGlobaux } =
      await loadManquantData(families, selectedFamille);

    // Colonnes articles de conditionnement (capsule, flacon, etiquette, sleeve, etui, dispenseur, carton) : seulement pour les
    // articles en manque (les seuls affiches : Supprimer stand ou une colonne retiree ne peuvent que les faire disparaitre).
    // Un souci de lecture ne doit pas bloquer le tableau : on le signale seulement.
    const idsManquants = new Map<string, number[]>();
    const stockPfManquants = new Map<string, number>();
    for (const { rows } of sections) {
      for (const row of rows) {
        if (!(row.reste < 0)) continue;
        const cle = normalizeArticle(row.article);
        const ids = articleIdsByKey.get(cle);
        if (!ids) continue;
        idsManquants.set(cle, ids);
        stockPfManquants.set(cle, row.stock);
      }
    }
    let composants = new Map<string, ComposantArticle[]>();
    let composantsIndisponibles = false;
    try {
      composants = await calculerComposantsFamille({
        articleIdsParCle: idsManquants,
        stockPfParNom: stockPfManquants,
        articlesGlobaux,
      });
    } catch {
      composantsIndisponibles = true;
    }

    return renderArticleManquantInsideTableau(
      families,
      families,
      selectedFamille,
      sharedCommandColumns,
      sections,
      qtEnCoursConditionnementByArticle,
      hideStand,
      onlyNegatif,
      canEditNote,
      colonnesRetirees,
      composants,
      composantsIndisponibles
    );
  }

  // famille_besoins (l'ancien mecanisme de planning par famille) est vide en
  // base et n'alimente plus rien d'affiche - la famille/l'article y etaient
  // resolus via 2 requetes supplementaires (familles, articles) pour ne
  // finalement jamais nourrir que ce chemin mort. Retire, ca economise une
  // requete reseau complete sur CHAQUE chargement de page famille.
  const families = [...FAMILY_ORDER, ...(await fetchDynamicFamilies())];
  const selectedFamille = familleQuery || "";

  // Page d'accueil (aucune famille choisie) : n'a besoin que de la liste des
  // familles - on sort avant de lancer les requetes lourdes ci-dessous, qui
  // ne servent a rien pour cet ecran.
  if (!selectedFamille) {
    return (
      <main className="min-h-screen bg-[#f4f6f8] px-4 py-6 text-slate-900 lg:px-6">
        <div className="mx-auto w-full space-y-5">
          <section className="rounded-[1.75rem] border border-slate-200 bg-white px-6 py-5 shadow-[0_12px_30px_rgba(15,23,42,0.06)]">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.22em] text-[#b95b16]">
                  ERP Rodis
                </p>
                <h1 className="mt-1 text-3xl font-medium tracking-tight">
                  Tableau de commande
                </h1>
                <p className="mt-2 text-sm text-slate-600">
                  Choisis d&apos;abord une famille pour ouvrir son tableau.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <BackButton href="/" />
                <RefreshButton />
                <Link
                  href="/tableau-commandes?vue=manquant"
                  className="rounded-full bg-red-700 px-4 py-2 text-[16px] font-medium text-white"
                >
                  Article manquant
                </Link>
                <Link
                  href="/tableau-commandes/articles-sans-gamme"
                  className="rounded-full bg-amber-600 px-4 py-2 text-[16px] font-medium text-white"
                >
                  Gerer les gammes
                </Link>
                <LienParType />
                <LienListeClients />
                <ToutesFamillesExportButton />
                <Link
                  href="/commandes"
                  className="rounded-full bg-slate-950 px-4 py-2 text-[16px] font-medium text-white"
                >
                  Commandes
                </Link>
              </div>
            </div>
          </section>

        <section className="rounded-[1.75rem] border border-slate-200 bg-white px-5 py-5 shadow-[0_12px_30px_rgba(15,23,42,0.06)]">
          <div className="flex flex-wrap gap-3">
            <Link
              href="/tableau-commandes?vue=manquant"
              className="rounded-xl bg-red-700 px-4 py-2 text-[16px] font-medium leading-none text-white shadow-sm transition hover:scale-[1.02] hover:opacity-90"
            >
              Article manquant
            </Link>
            {families.map((family) => {
              const buttonStyle =
                FAMILY_BUTTON_STYLES[family] || "bg-slate-200 text-slate-950";

              return (
                <Link
                  key={family}
                  href={`/tableau-commandes?famille=${encodeURIComponent(family)}`}
                  className={`rounded-xl px-4 py-2 text-[16px] font-medium leading-none shadow-sm transition hover:scale-[1.02] hover:opacity-90 ${buttonStyle}`}
                >
                  {family}
                </Link>
              );
            })}
          </div>
        </section>
        </div>
      </main>
    );
  }

  const shouldStayEmpty = EMPTY_TABLE_FAMILIES.has(selectedFamille);

  if (shouldStayEmpty) {
    return (
      <main className="min-h-screen bg-[#f4f6f8] px-4 py-6 text-slate-900 lg:px-6">
        <div className="mx-auto w-full space-y-5">
          <section className="rounded-[1.75rem] border border-slate-200 bg-white px-6 py-5 shadow-[0_12px_30px_rgba(15,23,42,0.06)]">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.22em] text-[#b95b16]">
                  ERP Rodis
                </p>
                <h1 className="mt-1 text-3xl font-medium tracking-tight">
                  {selectedFamille}
                </h1>
                <p className="mt-2 text-sm text-slate-600">
                  Cette famille est ouverte, mais le tableau est encore vide.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <BackButton href="/tableau-commandes" label="Retour aux boutons" />
              </div>
            </div>
          </section>

          <section className="rounded-[1.75rem] border border-slate-200 bg-white px-5 py-6 shadow-[0_12px_30px_rgba(15,23,42,0.06)]">
            <div className="mb-5 flex flex-wrap gap-2">
              <Link
                href="/tableau-commandes?vue=manquant"
                className="rounded-md bg-red-700 px-3 py-1.5 text-sm font-bold leading-none text-white shadow-sm transition hover:opacity-90"
              >
                Article manquant
              </Link>
              {families.map((family) => {
                const isActive = family === selectedFamille;
                const buttonStyle =
                  FAMILY_BUTTON_STYLES[family] || "bg-slate-200 text-slate-950";

                return (
                  <Link
                    key={family}
                    href={`/tableau-commandes?famille=${encodeURIComponent(family)}`}
                    className={`rounded-md px-3 py-1.5 text-sm font-bold leading-none shadow-sm transition hover:opacity-90 ${buttonStyle} ${
                      isActive ? "ring-2 ring-slate-950/30" : ""
                    }`}
                  >
                    {family}
                  </Link>
                );
              })}
            </div>

            <div className="min-h-[360px] rounded-[1.5rem] border border-slate-200 bg-white" />
          </section>
        </div>
      </main>
    );
  }

  // Donnees de la famille (White Secret ou famille generique) : meme code que
  // l'export Excel de toutes les familles (voir family-data.ts et family-view.ts).
  const shared = await loadSharedFamilyData();
  const tableData = await loadFamilyTableData(selectedFamille, shared);

  // Colonnes articles de conditionnement (capsule, flacon, etiquette, sleeve, etui, dispenseur, carton) : stock du Depot E et
  // besoin pour toutes les commandes ouvertes. Un souci de lecture ne doit pas bloquer le tableau : on le signale seulement.
  let composants = new Map<string, ComposantArticle[]>();
  let composantsIndisponibles = false;
  try {
    composants = await calculerComposantsFamille({
      articleIdsParCle: tableData.articleIdsByKey,
      stockPfParNom: tableData.stockByArticle,
      articlesGlobaux: shared.articles,
    });
  } catch {
    composantsIndisponibles = true;
  }

  return renderGenericFamilyTemplate(
    families,
    selectedFamille,
    tableData.articleRows,
    tableData.commandColumns,
    tableData.quantitiesByArticle,
    tableData.stockByArticle,
    tableData.qtEnCoursByArticleKey,
    tableData.subGammeByArticleKey,
    hideStand,
    onlyNegatif,
    canEditNote,
    colonnesRetirees,
    composants,
    composantsIndisponibles
  );
}
