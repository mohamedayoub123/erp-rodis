import Link from "next/link";
import { readImportStatus } from "@/lib/import-status";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import {
  getCurrentStockUser,
  getUserPermissions,
  isAdminUser,
  listStockUsers,
} from "@/lib/stock-auth";
import { getWorkbookSourceLabel, resolveWorkbookPath } from "@/lib/workbook-path";
import { AccesReserve } from "./acces-reserve";
import { FichierExcel } from "./fichier-excel";
import { GestionUtilisateurs } from "./gestion-utilisateurs";
import { grouperPages } from "./groupes-pages";
import { ImportsExcel } from "./imports-excel";
import { fetchDistinctProcessus } from "./lire-processus";

type SearchParams = Promise<{
  upload?: string;
  detail?: string;
  user?: string;
}>;

export default async function AdminPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const uploadState = (params.upload || "").trim();
  const uploadDetail = (params.detail || "").trim();
  const userState = (params.user || "").trim();
  const workbookPath = resolveWorkbookPath();
  const workbookSource = getWorkbookSourceLabel();
  const importStatus = readImportStatus();
  const currentUser = await getCurrentStockUser();
  // "Gerer utilisateurs" doit donner acces a cette page comme mayoub -
  // avant ce garde-fou, la page ne verifiait que isAdminUser (mayoub
  // uniquement), donc cocher "Gerer utilisateurs" pour quelqu'un d'autre ne
  // le laissait jamais entrer sur /admin (voir aussi actions.ts, meme
  // correction sur les 3 actions de gestion des comptes).
  const isAdmin = isAdminUser(currentUser);
  const canManageUsers = isAdmin || (await getUserPermissions(currentUser)).manageUsers;

  if (!canManageUsers) {
    return <AccesReserve />;
  }

  const [stockUsers, distinctProcessus] = await Promise.all([listStockUsers(), fetchDistinctProcessus()]);
  const groupes = grouperPages();

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#f2f7ff_0%,#fbfdff_50%,#ffffff_100%)] px-6 py-8 text-slate-900 lg:px-10">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[2rem] border border-black/5 bg-white/85 p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)] backdrop-blur">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.18em] text-sky-700">
                ERP Rodis
              </p>
              <h1 className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">
                Administration rapide
              </h1>
              <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600 sm:text-base">
                Page legere pour envoyer le fichier Excel principal, la feuille Data,
                la feuille entrer, ou le fichier des commandes.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <Link
                href="/admin/historique"
                className="rounded-2xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm"
              >
                Historique
              </Link>
              {isAdmin ? (
                <Link
                  href="/admin/depense-ia"
                  className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-800 shadow-sm"
                >
                  Consommation ($)
                </Link>
              ) : null}
              <BackButton href="/" label="Retour accueil" />
              <RefreshButton />
            </div>
          </div>
        </section>

        <FichierExcel
          uploadState={uploadState}
          uploadDetail={uploadDetail}
          workbookSource={workbookSource}
          workbookPath={workbookPath}
          importStatus={importStatus}
        />

        <GestionUtilisateurs
          userState={userState}
          stockUsers={stockUsers}
          groupes={groupes}
          distinctProcessus={distinctProcessus}
        />

        <ImportsExcel uploadState={uploadState} uploadDetail={uploadDetail} />
      </div>
    </main>
  );
}
