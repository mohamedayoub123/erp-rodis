import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { ExportManqueButton } from "./export-manque-button";
import {
  cleGamme,
} from "./donnees";
import { ManqueSection, SansFormuleSection } from "./sections";
import { preparerManque } from "./preparer";

type SearchParams = Promise<{ sousFamille?: string | string[]; gamme?: string | string[] }>;

export default async function ManqueArticlesPage({ searchParams }: { searchParams: SearchParams }) {
  noStore();
  const params = await searchParams;
  const sousFamilleFilter = new Set(
    Array.isArray(params.sousFamille) ? params.sousFamille : params.sousFamille ? [params.sousFamille] : []
  );
  // Filtre Gamme : le besoin ne compte que les commandes des articles finis de ces gammes (le stock Depot E reste le meme) ; sans filtre, toutes
  const gammeFilter = new Set(
    (Array.isArray(params.gamme) ? params.gamme : params.gamme ? [params.gamme] : []).map((gamme) => cleGamme(gamme))
  );
  const gammeActive = gammeFilter.size > 0;

  // Meme calcul que les colonnes "articles de conditionnement" du Tableau de commande (lib/composants-conditionnement.ts) : toutes les
  // commandes non livrees (En cours, Stand, BL transforme), cartons A PRODUIRE = commande - stock produit fini ("comme la page Stock", les
  // articles du meme nom partagent leur stock) - programmes deja en cours (Qt en cours de Conditionnement : emballe pas encore en stock + reste
  // a conditionner / emballer), puis recette x cartons a produire / quantite de recette de base. Avant, cette page avait son propre calcul (stock
  // PF et programmes lus autrement, article par article) et ne montrait pas des manques que le Tableau de commande montrait.
  const {
    gammeOptions,
    tiIndisponible,
    arrivagesIndisponibles,
    sansFormuleAvecCommande,
    sansFormuleSansCommande,
    sousFamilleOptions,
    manqueMp,
    manqueConditionnement,
    errorMessage,
    aucunManqueDuTout,
    aucunManqueApresFiltre,
    dateDuJour,
    filtresTexte,
    sectionsExcel,
    excelDisponible,
  } = await preparerManque({ gammeActive, gammeFilter, sousFamilleFilter });

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#edf8ff_0%,#f8fcff_48%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">ERP Rodis</p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">Manque Articles</h1>
              <p className="mt-2 text-sm text-slate-600">
                Meme calcul que le Tableau de commande : toutes les commandes en cours, BL transforme ou stand, cartons encore a produire passes
                dans les recettes de fabrication et de conditionnement, compares au stock actuel Depot E. Pour les articles de conditionnement
                (flacon, capsule, etiquette...), un programme en cours ne fait pas disparaitre le besoin : seuls le stock produit fini, les
                cartons deja emballes et les TI deja faits de Depot E vers Depot B pour les programmes en cours (retrouves par le numero MB du
                programme, dans la remarque du TO) sont deduits de la demande. Seuls les articles en manque sont affiches, avec les commandes (BC) et les imports
                en cours (quantite, date du BC, date de reception prevue). Avec un filtre Gamme, le besoin ne compte que les commandes des
                articles de ces gammes (le stock Depot E reste le meme). L&apos;icone Excel exporte les deux tableaux dans un seul fichier. Les
                articles sans formule de conditionnement sont listes en bas de page.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/production/rapport" label="Retour rapport" />
              <RefreshButton />
              {excelDisponible ? (
                <ExportManqueButton
                  donnees={{ titre: "Manque Articles", filtres: filtresTexte, sections: sectionsExcel }}
                  nomFichier={`manque-articles-${dateDuJour}.xlsx`}
                />
              ) : null}
            </div>
          </div>
        </section>

        {sousFamilleOptions.length > 0 || gammeOptions.length > 0 ? (
          <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <form className="grid gap-3">
              {gammeOptions.length > 0 ? (
                <>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Gamme</p>
                  <div className="flex flex-wrap gap-3">
                    {gammeOptions.map((option) => (
                      <label
                        key={option}
                        className="flex items-center gap-2 rounded-2xl border border-slate-200 px-4 py-2 text-sm text-slate-700"
                      >
                        <input type="checkbox" name="gamme" value={option} defaultChecked={gammeFilter.has(option)} />
                        {option}
                      </label>
                    ))}
                  </div>
                </>
              ) : null}
              {sousFamilleOptions.length > 0 ? (
                <>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Sous famille</p>
                  <div className="flex flex-wrap gap-3">
                    {sousFamilleOptions.map((option) => (
                      <label
                        key={option}
                        className="flex items-center gap-2 rounded-2xl border border-slate-200 px-4 py-2 text-sm text-slate-700"
                      >
                        <input
                          type="checkbox"
                          name="sousFamille"
                          value={option}
                          defaultChecked={sousFamilleFilter.has(option)}
                        />
                        {option}
                      </label>
                    ))}
                  </div>
                </>
              ) : null}
              <div className="flex items-center gap-3">
                <button
                  type="submit"
                  className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white"
                >
                  Filtrer
                </button>
                {sousFamilleFilter.size > 0 || gammeActive ? (
                  <Link
                    href="/production/rapport/manque-articles"
                    className="rounded-2xl border border-slate-200 px-5 py-3 text-center text-sm font-semibold text-slate-700"
                  >
                    Effacer
                  </Link>
                ) : null}
              </div>
            </form>
          </section>
        ) : null}

        {errorMessage ? (
          <div className="rounded-[1.75rem] border border-red-200 bg-red-50 px-6 py-4 text-sm font-medium text-red-700">
            {errorMessage}
          </div>
        ) : aucunManqueDuTout ? (
          <div className="rounded-[1.75rem] border border-emerald-200 bg-emerald-50 px-6 py-4 text-sm font-semibold text-emerald-800">
            Aucun manque - le stock Depot E couvre tout le besoin des commandes en cours.
          </div>
        ) : aucunManqueApresFiltre ? (
          <div className="rounded-[1.75rem] border border-amber-200 bg-amber-50 px-6 py-4 text-sm font-semibold text-amber-800">
            Aucun manque pour les filtres selectionnes.
          </div>
        ) : (
          <>
            {arrivagesIndisponibles ? (
              <div className="rounded-[1.75rem] border border-amber-200 bg-amber-50 px-6 py-4 text-sm font-medium text-amber-800">
                Les commandes (BC) et les imports en cours n&apos;ont pas pu etre lus : les colonnes BC / Import sont vides. Recharge la page.
              </div>
            ) : null}
            {tiIndisponible ? (
              <div className="rounded-[1.75rem] border border-amber-200 bg-amber-50 px-6 py-4 text-sm font-medium text-amber-800">
                Les TI deja faits pour les programmes n&apos;ont pas pu etre lus : le besoin est montre sans les deduire (le manque peut etre trop
                grand). Recharge la page.
              </div>
            ) : null}
            <ManqueSection title="Manque - Matiere Premiere" rows={manqueMp} />
            <ManqueSection title="Manque - Conditionnement" rows={manqueConditionnement} />
          </>
        )}

        {!errorMessage ? (
          <SansFormuleSection
            avecCommande={sansFormuleAvecCommande}
            sansCommande={sansFormuleSansCommande}
            fichier={`articles-sans-formule-conditionnement-${dateDuJour}.xlsx`}
          />
        ) : null}
      </div>
    </main>
  );
}
