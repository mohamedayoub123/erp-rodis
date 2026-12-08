import Link from "next/link";
import type { ReactNode } from "react";
import { PersistPageFilters } from "@/app/_components/persist-page-filters";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { filtrerLignes, optionsFiltres, type DormantRow } from "@/lib/stock-dormant";
import { ConditionsDormant } from "./conditions-dormant";
import { DormantTable } from "./dormant-table";
import { DormantFilterForm } from "./filter-form";

// Ecran commun aux deux pages du stock dormant des produits finis ("Stock dormant" et "Sans commande").

// Assez grand pour afficher tout le dormant sur une seule page (quelques
// centaines de lignes typiquement) - la pagination servait a cacher des
// lignes que l'utilisateur pensait manquantes, pas a limiter volontairement
// l'affichage.
const PAGE_SIZE = 5000;

export type DormantSearchParams = {
  page?: string;
  article?: string;
  gamme?: string;
  type?: string | string[];
  couleur?: string;
};

export function lireFiltres(params: DormantSearchParams) {
  return {
    currentPage: Math.max(1, Number(params.page || "1") || 1),
    article: (params.article || "").trim(),
    gamme: (params.gamme || "").trim(),
    types: (Array.isArray(params.type) ? params.type : params.type ? [params.type] : [])
      .map((value) => value.trim())
      .filter(Boolean),
    couleur: (params.couleur || "").trim(),
  };
}

function buildPageHref(
  chemin: string,
  page: number,
  article: string,
  gamme: string,
  types: string | string[],
  couleur: string
) {
  const params = new URLSearchParams();
  params.set("page", String(page));
  if (article) params.set("article", article);
  if (gamme) params.set("gamme", gamme);
  for (const value of Array.isArray(types) ? types : types ? [types] : []) {
    if (value) params.append("type", value);
  }
  if (couleur) params.set("couleur", couleur);
  return `${chemin}?${params.toString()}`;
}

function colorBadgeClasses(couleur: string) {
  switch (couleur) {
    case "ROUGE":
      return "bg-red-100 text-red-900";
    case "ORANGE":
      return "bg-orange-100 text-orange-900";
    case "JAUNE":
      return "bg-amber-100 text-amber-900";
    default:
      return "bg-slate-100 text-slate-700";
  }
}

const BOUTON_INACTIF = "pointer-events-none bg-slate-100 text-slate-400";
const BOUTON_BLANC = "bg-white text-slate-900 ring-1 ring-slate-200 hover:bg-slate-50";
const BOUTON_NOIR = "bg-slate-900 text-white hover:bg-slate-800";

export function VueStockDormant({
  chemin,
  classeFond,
  titre,
  description,
  titreSection,
  libelleTotal,
  messageVide,
  autreVue,
  boutonExport,
  rows,
  error,
  filtres,
}: {
  // adresse de la page, pour les liens de pagination et de filtres rapides
  chemin: string;
  classeFond: string;
  titre: string;
  description: string;
  titreSection: string;
  // ecrit apres le nombre : "lot(s) dormants" ou "lot(s)"
  libelleTotal: string;
  messageVide: string;
  autreVue: { href: string; label: string };
  // recoit les lignes filtrees (toutes les pages) pour l'export Excel
  boutonExport: (lignesFiltrees: DormantRow[]) => ReactNode;
  rows: DormantRow[];
  error: { message: string } | null;
  filtres: ReturnType<typeof lireFiltres>;
}) {
  const { currentPage, article, gamme, types, couleur } = filtres;
  const { allTypeOptions, articleOptions, gammeOptions, couleurOptions } = optionsFiltres(rows);
  const filteredRows = filtrerLignes(rows, filtres);

  const totalLignes = filteredRows.length;
  const totalPages = Math.max(1, Math.ceil(totalLignes / PAGE_SIZE));
  const from = (currentPage - 1) * PAGE_SIZE;
  const to = from + PAGE_SIZE;
  const lignes = filteredRows.slice(from, to);
  const typeSuggestions = [...new Set(lignes.map((ligne) => ligne.type_article).filter(Boolean))].slice(
    0,
    8
  );

  const lienPage = (page: number) => buildPageHref(chemin, page, article, gamme, types, couleur);

  return (
    <main className={`min-h-screen ${classeFond} px-6 py-8 text-slate-900 lg:px-10`}>
      <PersistPageFilters />
      <div className="mx-auto w-full space-y-6">
        <div className="flex flex-col gap-4 rounded-[2rem] border border-black/5 bg-white/85 p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)] backdrop-blur sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.18em] text-amber-700">
              ERP Rodis
            </p>
            <h1 className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">{titre}</h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600 sm:text-base">{description}</p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <BackButton href="/" label="Retour accueil" />
            {boutonExport(filteredRows)}
            <RefreshButton />
            <Link
              href="/stock"
              className="rounded-full bg-slate-950 px-5 py-2 text-sm font-semibold text-white transition hover:bg-slate-800"
            >
              Voir Stock
            </Link>
            <Link
              href={autreVue.href}
              className="rounded-full bg-amber-500 px-5 py-2 text-sm font-semibold text-white transition hover:bg-amber-400"
            >
              {autreVue.label}
            </Link>
          </div>
        </div>

        <section className="overflow-hidden rounded-[2rem] border border-black/5 bg-white shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
          <div className="flex flex-col gap-3 border-b border-slate-100 px-6 py-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-xl font-bold">{titreSection}</h2>
              <p className="mt-1 text-sm text-slate-500">
                Total : {totalLignes} {libelleTotal}. Page {currentPage} sur {totalPages}.
              </p>
            </div>

            <div className="flex flex-wrap gap-2 text-sm">
              <span className="rounded-full bg-amber-100 px-4 py-2 font-semibold text-amber-900">
                Jaune / Orange / Rouge
              </span>
            </div>
          </div>

          <DormantFilterForm
            defaultArticle={article}
            defaultGamme={gamme}
            defaultCouleur={couleur}
            articleOptions={articleOptions}
            gammeOptions={gammeOptions}
            couleurOptions={couleurOptions}
            allTypeOptions={allTypeOptions}
            selectedTypes={types}
          />

          <div className="grid gap-4 border-b border-slate-100 px-6 py-5 md:grid-cols-2">
            <ConditionsDormant />

            <div className="rounded-[1.75rem] border border-slate-100 bg-slate-50 p-5">
              <p className="text-sm font-semibold uppercase tracking-[0.18em] text-slate-500">
                Filtres rapides
              </p>

              <div className="mt-4 space-y-4 text-sm">
                <div>
                  <p className="font-semibold text-slate-900">Types visibles</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {typeSuggestions.length === 0 ? (
                      <span className="rounded-full bg-white px-3 py-1 text-slate-500">Aucun</span>
                    ) : (
                      typeSuggestions.map((item) => (
                        <Link
                          key={item}
                          href={buildPageHref(chemin, 1, article, gamme, String(item || ""), couleur)}
                          className="rounded-full bg-white px-3 py-1 font-semibold text-slate-700 transition hover:bg-slate-200"
                        >
                          {item}
                        </Link>
                      ))
                    )}
                  </div>
                </div>

                <div>
                  <p className="font-semibold text-slate-900">Couleurs</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {["ROUGE", "ORANGE", "JAUNE"].map((item) => (
                      <Link
                        key={item}
                        href={buildPageHref(chemin, 1, article, gamme, types, item)}
                        className={`rounded-full px-3 py-1 font-semibold transition hover:opacity-90 ${colorBadgeClasses(
                          item
                        )}`}
                      >
                        {item}
                      </Link>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {error ? (
            <div className="px-6 py-8">
              <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                {error.message}
              </p>
            </div>
          ) : lignes.length === 0 ? (
            <div className="px-6 py-8 text-sm text-slate-500">{messageVide}</div>
          ) : (
            <>
              <DormantTable rows={lignes} />

              <div className="flex items-center justify-between border-t border-slate-100 px-6 py-4 text-sm">
                <p className="text-slate-500">
                  Lignes {from + 1} a {Math.min(from + PAGE_SIZE, totalLignes)} sur{" "}
                  {totalLignes}
                </p>

                <div className="flex gap-3">
                  <Link
                    href={lienPage(1)}
                    className={`rounded-full px-4 py-2 font-semibold ${currentPage === 1 ? BOUTON_INACTIF : BOUTON_BLANC}`}
                  >
                    Premiere
                  </Link>
                  <Link
                    href={lienPage(Math.max(1, currentPage - 1))}
                    className={`rounded-full px-4 py-2 font-semibold ${currentPage === 1 ? BOUTON_INACTIF : BOUTON_NOIR}`}
                  >
                    Precedent
                  </Link>
                  <Link
                    href={lienPage(Math.min(totalPages, currentPage + 1))}
                    className={`rounded-full px-4 py-2 font-semibold ${
                      currentPage >= totalPages ? BOUTON_INACTIF : BOUTON_NOIR
                    }`}
                  >
                    Suivant
                  </Link>
                  <Link
                    href={lienPage(totalPages)}
                    className={`rounded-full px-4 py-2 font-semibold ${
                      currentPage >= totalPages ? BOUTON_INACTIF : BOUTON_BLANC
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
