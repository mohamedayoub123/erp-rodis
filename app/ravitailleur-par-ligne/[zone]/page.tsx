import { notFound } from "next/navigation";
import { BackButton } from "@/app/_components/back-button";
import { unstable_noStore as noStore } from "next/cache";
import { deleteAllDispatcherLignesAction } from "../dispatcher-actions";
import { canDeletePageUser, canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { RefreshButton } from "@/app/_components/refresh-button";
import { DeleteIconButton } from "@/app/_components/delete-icon-button";
import { formatDate } from "../../production/suivi/calcul";
import { ZonePrintButton } from "@/app/_components/zone-print-button";
import { DispatcherRowEditor } from "../dispatcher-row-editor";
import { fetchConditionnementZones } from "@/lib/machines-conditionnement";
import { TableauDispatcher, type ColonneDeTete } from "@/app/_components/tableau-dispatcher";
import { lireContexteDesLignes, lireLignesDispatcher, type DispatcherRow } from "../lectures";
import { AlerteSansCode, ResumeProgrammes } from "../resume";

export default async function RavitailleurParLigneZonePage({
  params,
}: {
  params: Promise<{ zone: string }>;
}) {
  noStore();
  const { zone } = await params;
  const zoneDemandee = decodeURIComponent(zone);
  const currentUser = await getCurrentStockUser();
  const canDelete = await canDeletePageUser(currentUser, "ravitailleurParLigne");
  const canEdit = await canWritePageUser(currentUser, "ravitailleurParLigne");

  // Nom EXACT de la zone, casse comprise (la zone "plastique" mise en majuscules n'existait pas : page introuvable) ; une zone
  // ecrite a la main dans l'URL en autre casse (b1z1) retrouve quand meme la bonne.
  const validZones = await fetchConditionnementZones();
  const zoneNom =
    validZones.find((item) => item === zoneDemandee) ??
    validZones.find((item) => item.toUpperCase() === zoneDemandee.toUpperCase());
  if (!zoneNom) {
    notFound();
  }

  const dataRows = await lireLignesDispatcher(zoneNom);
  const { pdLabelByCode, articlesInfo, programmesByChaine, dates, plCodes, remarques } =
    await lireContexteDesLignes(dataRows);

  const colonnesDeTete: ColonneDeTete<DispatcherRow>[] = [
    { titre: "DATE", valeur: (row) => (row.date_jour ? formatDate(row.date_jour) : "") },
    { titre: "CHAINE", valeur: (row) => row.chaine || "" },
    { titre: "PRODUIT", valeur: (row) => row.produit || "" },
    {
      titre: "PD",
      gras: true,
      valeur: (row) => (row.code ? (pdLabelByCode.get(row.code) ?? pdLabelByCode.get(row.code.trim()) ?? "") : ""),
    },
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
                Programme Dispatcher {zoneNom}
              </h1>
              <ResumeProgrammes
                dates={dates}
                plCodes={plCodes}
                remarques={remarques}
                programmesByChaine={programmesByChaine}
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <BackButton href="/ravitailleur-par-ligne" />
              <RefreshButton />
              <ZonePrintButton zone={zoneNom} iconOnly />
              {canDelete ? (
                <form action={deleteAllDispatcherLignesAction}>
                  <input type="hidden" name="zone" value={zoneNom} />
                  <DeleteIconButton label="Supprimer tout" />
                </form>
              ) : null}
            </div>
          </div>
        </section>

        <AlerteSansCode lignes={dataRows} />

        <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <TableauDispatcher
            zone={zoneNom}
            lignes={dataRows}
            articlesInfo={articlesInfo}
            colonnesDeTete={colonnesDeTete}
            Editeur={DispatcherRowEditor}
            canEdit={canEdit}
          />
        </section>
      </div>
    </main>
  );
}
