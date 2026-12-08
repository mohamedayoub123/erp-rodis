import { notFound } from "next/navigation";
import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { supabaseServer } from "@/lib/supabase-server";
import { canWritePageUser, getCurrentStockUser, isAdminUser } from "@/lib/stock-auth";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { LotStockCell } from "./lot-stock-cell";
import { DepotStockBatchForm } from "./stock-batch-form";
import { SyncStockButton } from "./sync-stock-button";
import { syncDepotStockToReserveAction } from "../actions";
import {
  fetchReservedByLotForDepot,
  type SourceReservation,
} from "./reservations";
import { SearchableFilterInput } from "@/app/_components/searchable-filter-input";
import { lireArticlesMpPourFormulaires } from "@/lib/articles-mp-liste";
import { lireArticlesPfListe } from "@/lib/articles-pf-liste";
import { lireStockDepot } from "./stock-depot";
import { planifierSynchroVrac } from "@/lib/vrac-stock-depot-b";
import { formaterQuantite } from "@/lib/formats";
import { preparerStockDepot } from "./preparer";

type DepotRow = { id: number; nom: string };
// Petit bouton deroulant "Reserve ou ?" : liste des Transfer Orders / codes de production qui reservent cette ligne.
function ReserveDetails({ sources, ouvert }: { sources: SourceReservation[]; ouvert: boolean }) {
  if (sources.length === 0) {
    return <p className="mt-1 text-xs text-slate-400">Origine non retrouvee</p>;
  }
  return (
    <details className="mt-1" open={ouvert}>
      <summary className="cursor-pointer text-xs font-semibold text-sky-700">Reserve ou ? ({sources.length})</summary>
      <ul className="mt-1 space-y-1 text-xs text-slate-700">
        {sources.map((source) => (
          <li key={`${source.type}-${source.code}`}>
            <Link href={source.href} className="font-semibold text-sky-700 underline">
              {source.code}
            </Link>{" "}
            - {source.detail} : <span className="font-semibold">{formaterQuantite(source.quantite)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

export default async function DepotDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ reserve?: string; article?: string }>;
}) {
  noStore();
  const { id } = await params;
  const parametres = await searchParams;
  // ?reserve=1 : n'afficher que les articles/lots reserves (le reste du stock reste compte pour l'alignement)
  const seulementReserves = parametres.reserve === "1";
  // ?article=... : n'afficher que cet article (voir plus bas)
  const articleFiltre = (parametres.article || "").trim();
  const depotId = Number(id);
  if (!depotId) {
    notFound();
  }

  const currentUser = await getCurrentStockUser();
  const canEdit = await canWritePageUser(currentUser, "depots");
  // "Mettre tout le stock = Reserve" remet a 0 tout ce qui n'est pas reserve : reserve aux admins.
  const peutAlignerSurReserve = canEdit && isAdminUser(currentUser);

  // Stock par lot de CE depot : calcule par la base (quelques centaines de lignes) au lieu de telecharger les
  // 90 000 mouvements a chaque ouverture / filtre. Articles : listes gardees en memoire (relues seulement si
  // un article est ajoute ou supprime). Reservations : lues en meme temps.
  const [{ data: depotData }, stockDepot, articlesPf, articlesMp, reservations] = await Promise.all([
    supabaseServer.from("depots").select("id, nom").eq("id", depotId).maybeSingle(),
    lireStockDepot(depotId),
    lireArticlesPfListe(),
    lireArticlesMpPourFormulaires(),
    fetchReservedByLotForDepot(depotId),
  ]);

  const depot = depotData as DepotRow | null;
  if (!depot) {
    notFound();
  }

  // Le Depot B porte le vrac fabrique : rattrapage du calcul (au plus un toutes les 10 minutes, apres la reponse)
  if (/^depot b$/i.test(depot.nom.trim())) planifierSynchroVrac(600_000);

  const {
    articlesPfOptions,
    articlesMpOptions,
    stockPf,
    stockMp,
    nbReservesPf,
    nbReservesMp,
    stockPfAffiche,
    stockMpAffiche,
    optionsArticles,
  } = await preparerStockDepot({ articlesPf, articlesMp, canEdit, stockDepot, reservations, depotId, articleFiltre, seulementReserves });
  const hrefFiltres = (reserve: boolean, avecArticle = true) => {
    const query = new URLSearchParams();
    if (reserve) query.set("reserve", "1");
    if (avecArticle && articleFiltre) query.set("article", articleFiltre);
    const texte = query.toString();
    return `/depots/${depotId}${texte ? `?${texte}` : ""}`;
  };

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#edf8ff_0%,#f8fcff_48%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">
                Entrepot
              </p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">{depot.nom}</h1>
              <p className="mt-2 text-sm text-slate-600">
                Stock reel actuellement dans ce depot. Le champ Depot d&apos;un article (
                <Link href="/articles/produit-fini" className="text-sky-700 underline">
                  Articles Produit Fini
                </Link>{" "}
                /{" "}
                <Link href="/articles/matiere-premiere" className="text-sky-700 underline">
                  Articles Matiere Premiere
                </Link>
                ) n&apos;est que le depot par defaut de son stock non encore transfere - utilise{" "}
                <Link href="/depots/transfer-order" className="text-sky-700 underline">
                  Transfer Order
                </Link>{" "}
                pour deplacer du stock d&apos;un depot vers un autre.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/depots" label="Retour" />
              <RefreshButton />
            </div>
          </div>
        </section>

        {peutAlignerSurReserve ? (
          <section className="rounded-[1.75rem] border border-amber-200 bg-amber-50/60 p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <p className="text-sm font-semibold text-amber-900">
              Aligner automatiquement tout le stock de ce depot sur ce qui est deja reserve
            </p>
            <p className="mt-1 text-xs text-amber-800">
              Chaque article/lot du depot est mis a jour pour que son Stock devienne exactement
              egal a son Reserve actuel (visible dans les tableaux ci-dessous) - ce qui n&apos;est
              pas du tout reserve tombe a 0.
            </p>
            <form action={syncDepotStockToReserveAction} className="mt-4">
              <input type="hidden" name="depot_id" value={depotId} />
              {stockPf.map((row) => (
                <span key={`pf-${row.id}`}>
                  <input type="hidden" name="article_type" value="PF" />
                  <input type="hidden" name="article_id" value={row.articleId} />
                  <input type="hidden" name="numero_lot" value={row.numeroLot} />
                  <input type="hidden" name="solde" value={row.solde} />
                  <input type="hidden" name="reserve" value={row.reserve} />
                </span>
              ))}
              {stockMp.map((row) => (
                <span key={`mp-${row.id}`}>
                  <input type="hidden" name="article_type" value="MP" />
                  <input type="hidden" name="article_id" value={row.articleId} />
                  <input type="hidden" name="numero_lot" value={row.numeroLot} />
                  <input type="hidden" name="solde" value={row.solde} />
                  <input type="hidden" name="reserve" value={row.reserve} />
                </span>
              ))}
              <SyncStockButton />
            </form>
          </section>
        ) : null}

        {canEdit ? (
          <details className="group overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <summary className="cursor-pointer list-none px-5 py-4 text-sm font-semibold text-sky-700 marker:content-none">
              + Corriger le stock (plusieurs articles/lots d&apos;un coup)
            </summary>
            <DepotStockBatchForm depotId={depotId} articlesMp={articlesMpOptions} articlesPf={articlesPfOptions} />
          </details>
        ) : null}

        <section className="space-y-3 rounded-[1.75rem] border border-black/5 bg-white p-4 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <form className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
            {seulementReserves ? <input type="hidden" name="reserve" value="1" /> : null}
            <SearchableFilterInput
              name="article"
              defaultValue={articleFiltre}
              options={optionsArticles}
              placeholder="Filtrer par article..."
            />
            <button
              type="submit"
              className="rounded-2xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white transition hover:bg-slate-800"
            >
              Filtrer
            </button>
            {articleFiltre ? (
              <Link
                href={hrefFiltres(seulementReserves, false)}
                className="rounded-2xl border border-slate-200 px-5 py-3 text-center text-sm font-semibold text-slate-700"
              >
                Effacer
              </Link>
            ) : null}
          </form>

          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm font-semibold text-slate-700">Afficher :</p>
            <Link
              href={hrefFiltres(false)}
              className={`rounded-full px-4 py-2 text-sm font-semibold ${
                seulementReserves ? "border border-slate-200 text-slate-700" : "bg-slate-950 text-white"
              }`}
            >
              Tout le stock
            </Link>
            <Link
              href={hrefFiltres(true)}
              className={`rounded-full px-4 py-2 text-sm font-semibold ${
                seulementReserves ? "bg-amber-600 text-white" : "border border-amber-200 bg-amber-50 text-amber-800"
              }`}
            >
              Seulement les articles reserves ({nbReservesPf + nbReservesMp})
            </Link>
            <p className="text-xs text-slate-500">
              Clique sur &laquo; Reserve ou ? &raquo; dans la colonne Reserve pour voir quel Transfer Order ou quel
              code de production reserve la ligne.
            </p>
          </div>
        </section>

        <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
          <h2 className="border-b border-slate-100 px-6 py-4 text-sm font-bold uppercase tracking-wide text-slate-500">
            Produit fini
          </h2>
          {stockPf.length === 0 ? (
            <p className="px-6 py-6 text-sm text-slate-500">Aucun stock produit fini dans ce depot.</p>
          ) : stockPfAffiche.length === 0 ? (
            <p className="px-6 py-6 text-sm text-slate-500">
              {articleFiltre || seulementReserves
                ? "Aucun article produit fini ne correspond a ce filtre dans ce depot."
                : "Aucun article produit fini dans ce depot."}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-6 py-4 font-semibold">Article</th>
                    <th className="px-6 py-4 font-semibold">Numero de lot</th>
                    <th className="px-6 py-4 font-semibold">Nature</th>
                    <th className="px-6 py-4 font-semibold">Statut</th>
                    <th className="px-6 py-4 font-semibold">Stock</th>
                    <th className="px-6 py-4 font-semibold">Reserve</th>
                    <th className="px-6 py-4 font-semibold">Disponible</th>
                  </tr>
                </thead>
                <tbody>
                  {stockPfAffiche.map((row) => (
                    <tr key={row.id} className="border-t border-slate-100">
                      <td className="px-6 py-4 font-medium text-slate-900">{row.nom}</td>
                      <td className="px-6 py-4 text-slate-600">{row.numeroLot || "-"}</td>
                      <td className="px-6 py-4 text-slate-600">{row.nature === "vrac" ? "Vrac" : "Fini"}</td>
                      <td className="px-6 py-4">
                        {row.statut === "A recuperer" ? (
                          <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
                            A recuperer
                          </span>
                        ) : row.statut === "Conforme" ? (
                          <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                            Conforme
                          </span>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>
                      <td className="px-6 py-4 text-slate-600">
                        <LotStockCell
                          depotId={depotId}
                          articleType="PF"
                          articleId={row.articleId}
                          numeroLot={row.numeroLot}
                          solde={row.solde}
                          reserve={row.reserve}
                          canEdit={canEdit}
                        />
                      </td>
                      <td className="px-6 py-4 text-slate-600">
                        {row.reserve > 1e-6 ? (
                          <div>
                            <span className="font-semibold text-amber-800">{formaterQuantite(row.reserve)}</span>
                            <ReserveDetails sources={row.sources} ouvert={seulementReserves} />
                          </div>
                        ) : (
                          "-"
                        )}
                      </td>
                      <td className="px-6 py-4 text-slate-600">{formaterQuantite(row.disponible)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
          <h2 className="border-b border-slate-100 px-6 py-4 text-sm font-bold uppercase tracking-wide text-slate-500">
            Matiere premiere
          </h2>
          {stockMp.length === 0 ? (
            <p className="px-6 py-6 text-sm text-slate-500">Aucun stock matiere premiere dans ce depot.</p>
          ) : stockMpAffiche.length === 0 ? (
            <p className="px-6 py-6 text-sm text-slate-500">
              {articleFiltre || seulementReserves
                ? "Aucune matiere premiere ne correspond a ce filtre dans ce depot."
                : "Aucune matiere premiere dans ce depot."}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-6 py-4 font-semibold">Article</th>
                    <th className="px-6 py-4 font-semibold">Numero de lot</th>
                    <th className="px-6 py-4 font-semibold">Unite</th>
                    <th className="px-6 py-4 font-semibold">Stock</th>
                    <th className="px-6 py-4 font-semibold">Reserve</th>
                    <th className="px-6 py-4 font-semibold">Disponible</th>
                  </tr>
                </thead>
                <tbody>
                  {stockMpAffiche.map((row) => (
                    <tr key={row.id} className="border-t border-slate-100">
                      <td className="px-6 py-4 font-medium text-slate-900">{row.nom}</td>
                      <td className="px-6 py-4 text-slate-600">{row.numeroLot || "-"}</td>
                      <td className="px-6 py-4 text-slate-600">{row.unite || "-"}</td>
                      <td className="px-6 py-4 text-slate-600">
                        <LotStockCell
                          depotId={depotId}
                          articleType="MP"
                          articleId={row.articleId}
                          numeroLot={row.numeroLot}
                          solde={row.solde}
                          reserve={row.reserve}
                          canEdit={canEdit}
                        />
                      </td>
                      <td className="px-6 py-4 text-slate-600">
                        {row.reserve > 1e-6 ? (
                          <div>
                            <span className="font-semibold text-amber-800">{formaterQuantite(row.reserve)}</span>
                            <ReserveDetails sources={row.sources} ouvert={seulementReserves} />
                          </div>
                        ) : (
                          "-"
                        )}
                      </td>
                      <td className="px-6 py-4 text-slate-600">{formaterQuantite(row.disponible)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
