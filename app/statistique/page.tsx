import Link from "next/link";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { getCurrentStockUser, getPageViewMap } from "@/lib/stock-auth";

export default async function StatistiquePage() {
  const currentUser = await getCurrentStockUser();
  const pageViewMap = await getPageViewMap(currentUser);

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#f5f9ff_0%,#fbfdff_50%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-6 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">
                ERP Rodis
              </p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">Statistique</h1>
              <p className="mt-2 text-sm text-slate-600">Choisis quelle statistique tu veux voir.</p>
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/" label="Retour accueil" />
              <RefreshButton />
            </div>
          </div>
        </section>

        <section className="grid gap-4 sm:grid-cols-3">
          {pageViewMap.historiqueMouvements ? (
            <Link
              href="/historique-mouvements"
              className="rounded-[1.75rem] border border-sky-200 bg-[linear-gradient(160deg,#eff8ff_0%,#ffffff_100%)] p-6 shadow-[0_18px_40px_rgba(14,165,233,0.12)] transition hover:-translate-y-0.5 hover:shadow-[0_22px_46px_rgba(14,165,233,0.22)]"
            >
              <span className="text-4xl">{"\u{1F4C8}"}</span>
              <p className="mt-4 text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">
                Mouvement Stock PF
              </p>
              <p className="mt-2 text-lg font-bold text-slate-900">Entrees et sorties par mois, par article</p>
            </Link>
          ) : null}

          {pageViewMap.statistiqueLivraison ? (
            <Link
              href="/statistique-livraison"
              className="rounded-[1.75rem] border border-emerald-200 bg-[linear-gradient(160deg,#ecfdf5_0%,#ffffff_100%)] p-6 shadow-[0_18px_40px_rgba(16,185,129,0.12)] transition hover:-translate-y-0.5 hover:shadow-[0_22px_46px_rgba(16,185,129,0.22)]"
            >
              <span className="text-4xl">{"\u{1F69A}"}</span>
              <p className="mt-4 text-sm font-semibold uppercase tracking-[0.16em] text-emerald-700">
                Statistique livraison
              </p>
              <p className="mt-2 text-lg font-bold text-slate-900">
                Commandes livrees par mois
              </p>
            </Link>
          ) : null}

          {pageViewMap.statistiqueLivraisonClient ? (
            <Link
              href="/statistique-livraison-client"
              className="rounded-[1.75rem] border border-fuchsia-200 bg-[linear-gradient(160deg,#fdf4ff_0%,#ffffff_100%)] p-6 shadow-[0_18px_40px_rgba(217,70,239,0.12)] transition hover:-translate-y-0.5 hover:shadow-[0_22px_46px_rgba(217,70,239,0.22)]"
            >
              <span className="text-4xl">{"\u{1F465}"}</span>
              <p className="mt-4 text-sm font-semibold uppercase tracking-[0.16em] text-fuchsia-700">
                Statistique livraison client
              </p>
              <p className="mt-2 text-lg font-bold text-slate-900">
                Commandes livrees par client
              </p>
            </Link>
          ) : null}

          {pageViewMap.statistiqueChargements ? (
            <Link
              href="/statistique-chargements"
              className="rounded-[1.75rem] border border-amber-200 bg-[linear-gradient(160deg,#fffbeb_0%,#ffffff_100%)] p-6 shadow-[0_18px_40px_rgba(245,158,11,0.12)] transition hover:-translate-y-0.5 hover:shadow-[0_22px_46px_rgba(245,158,11,0.22)]"
            >
              <span className="text-4xl">{"\u{1F69B}"}</span>
              <p className="mt-4 text-sm font-semibold uppercase tracking-[0.16em] text-amber-700">
                Camions et conteneurs
              </p>
              <p className="mt-2 text-lg font-bold text-slate-900">
                Camions, TC 20 et TC 40 livres par mois
              </p>
            </Link>
          ) : null}
        </section>
      </div>
    </main>
  );
}
