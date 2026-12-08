import { notFound } from "next/navigation";
import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { DeleteIconButton } from "@/app/_components/delete-icon-button";
import { formatDate } from "@/lib/format-date";
import { canDeletePageUser, canWritePageUser, getCurrentStockUser, isAdminUser } from "@/lib/stock-auth";
import { DispatcherRowEditor } from "@/app/_components/dispatcher-row-editor";
import { ZonePrintButton } from "@/app/_components/zone-print-button";
import { TableauDispatcher, type ColonneDeTete } from "@/app/_components/tableau-dispatcher";
import { lireInfosArticles } from "@/app/ravitailleur-par-ligne/lectures";
import { uniqueDatesFrom } from "@/app/ravitailleur-par-ligne/calcul";
import { deleteProgrammeDispatchByGroupAction } from "./actions";
import { DispatchSaveButton } from "./dispatch-save-button";
import {
  lireGroupeDuProgramme,
  lireLignesDuDispatch,
  lireMachineFabricationParArticle,
  type DispatcherRow,
} from "./lectures";

export default async function ProgrammeDispatchPage({
  params,
}: {
  params: Promise<{ numero: string }>;
}) {
  noStore();
  const { numero } = await params;
  const numeroProgramme = Number(numero);
  if (!numeroProgramme) {
    notFound();
  }

  const currentUser = await getCurrentStockUser();
  // Porte depuis V2, reserve au compte admin pour le moment - meme si
  // quelqu'un devine l'URL directement, pas seulement le lien cache sur la
  // page Programme.
  if (!isAdminUser(currentUser)) notFound();
  const canDelete = await canDeletePageUser(currentUser, "programme");
  const canEdit = await canWritePageUser(currentUser, "programme");

  const groupeId = await lireGroupeDuProgramme(numeroProgramme);

  const [dataRows, machineFabricationByArticleId] = await Promise.all([
    groupeId ? lireLignesDuDispatch(groupeId) : Promise.resolve([]),
    lireMachineFabricationParArticle(numeroProgramme),
  ]);

  const articleIds = [...new Set(dataRows.map((row) => row.article_id).filter((id): id is number => !!id))];
  const articlesInfo = await lireInfosArticles(articleIds);
  const dates = uniqueDatesFrom(dataRows);
  const missingCodeCount = dataRows.filter((row) => !row.code || !row.code.trim()).length;

  // Groupe par zone (une section par zone, comme Ravitailleur "Toutes les
  // zones") - seulement les zones reellement touchees par ce programme, pas
  // les 6 zones fixes (contrairement a "tout", qui est un tableau de bord
  // permanent voulant toujours tout montrer).
  const zonesInView = [...new Set(dataRows.map((row) => row.zone))].sort((a, b) =>
    a.localeCompare(b, "fr", { numeric: true })
  );
  const rowsByZone = new Map<string, DispatcherRow[]>();
  for (const zone of zonesInView) rowsByZone.set(zone, []);
  for (const row of dataRows) {
    rowsByZone.get(row.zone)?.push(row);
  }

  const colonnesDeTete: ColonneDeTete<DispatcherRow>[] = [
    { titre: "DATE", valeur: (row) => (row.date_jour ? formatDate(row.date_jour) : "") },
    { titre: "CHAINE", valeur: (row) => row.chaine || "" },
    { titre: "MACHINE FAB", valeur: (row) => (row.article_id ? machineFabricationByArticleId.get(row.article_id) : undefined) || "-" },
    { titre: "PRODUIT", valeur: (row) => row.produit || "" },
  ];

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#edf8ff_0%,#f8fcff_48%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="no-print rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">
                ERP Rodis
              </p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">
                Dispatch - MB.{(dates[0] || "").slice(0, 4) || "----"}.{numeroProgramme}
              </h1>
              <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm font-semibold text-slate-600">
                {dates.length > 0 ? (
                  <span>
                    Date{dates.length > 1 ? "s" : ""} : {dates.map((date) => formatDate(date)).join(", ")}
                  </span>
                ) : null}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <BackButton href={`/production/programme/${numeroProgramme}`} label="Retour" />
              <RefreshButton />
              {canDelete && dataRows.length > 0 ? (
                <form action={deleteProgrammeDispatchByGroupAction}>
                  <input type="hidden" name="numero_programme" value={numeroProgramme} />
                  <DeleteIconButton label="Supprimer tout" />
                </form>
              ) : null}
            </div>
          </div>
        </section>

        {missingCodeCount > 0 ? (
          <section className="no-print rounded-[1.75rem] border border-red-200 bg-red-50 px-5 py-4 text-sm font-semibold text-red-800">
            {missingCodeCount} ligne{missingCodeCount > 1 ? "s" : ""} sans code (surlignee
            {missingCodeCount > 1 ? "s" : ""} en rouge ci-dessous) - tape le 1er code toi-meme dans la
            case CODE.
          </section>
        ) : null}

        {zonesInView.length === 0 ? (
          <section className="rounded-[1.75rem] border border-black/5 bg-white px-5 py-8 text-center text-sm text-slate-400 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            Aucune ligne dispatchee - clique &quot;Dispatch&quot; depuis la page du programme.
          </section>
        ) : (
          zonesInView.map((zone) => (
            <section
              key={zone}
              data-print-zone={zone}
              className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]"
            >
              <div className="no-print flex items-center justify-between border-b border-slate-100 px-5 py-3">
                <h2 className="text-lg font-bold text-slate-900">{zone}</h2>
                <ZonePrintButton zone={zone} />
              </div>

              <TableauDispatcher
                zone={zone}
                lignes={rowsByZone.get(zone) ?? []}
                articlesInfo={articlesInfo}
                colonnesDeTete={colonnesDeTete}
                Editeur={DispatcherRowEditor}
                canEdit={canEdit}
              />
            </section>
          ))
        )}

        {dataRows.length > 0 ? <DispatchSaveButton numeroProgramme={numeroProgramme} /> : null}
      </div>
    </main>
  );
}
