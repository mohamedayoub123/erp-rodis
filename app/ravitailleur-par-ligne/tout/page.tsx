import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { ZonePrintButton } from "@/app/_components/zone-print-button";
import { DispatcherSaveAllButton } from "../dispatcher-save-all-button";
import { formatDate } from "../../production/suivi/calcul";
import { canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { DispatcherRowEditor } from "../dispatcher-row-editor";
import { fetchConditionnementZones } from "@/lib/machines-conditionnement";
import { TableauDispatcher, type ColonneDeTete } from "@/app/_components/tableau-dispatcher";
import { lireContexteDesLignes, lireLignesDispatcher, type DispatcherRow } from "../lectures";
import { AlerteSansCode, ResumeProgrammes } from "../resume";

// PRODUIT (nom d'article, souvent long) a besoin de bien plus de place que
// les colonnes booleennes/numeriques etroites - sans ca, le tableau force
// en table-layout: fixed a l'impression repartit les 13 colonnes a peu pres
// egalement, et le nom de produit passe sur 3-4 lignes au lieu d'1-2.
// Largeur par NOM de colonne (pas par position) - une colonne "besoin"
// entierement vide pour une zone est retiree du tableau (voir
// visibleColumnsForZone), donc les colonnes reellement affichees varient
// d'une zone a l'autre.
const WIDTH_BY_COLUMN: Record<string, string> = {
  DATE: "6%",
  CHAINE: "7%",
  PRODUIT: "17%",
  PD: "5%",
  CODE: "8%",
  "QT CARTON": "7%",
  "QT VRAC": "7%",
  "FLACON/POT": "7%",
  "CAPSULE/POMPE": "7%",
  SLEEVE: "6%",
  CARTON: "6%",
  ETIQUETE: "6%",
  "NB ETUIT": "6%",
  DISPENSEUR: "7%",
};

export default async function RavitailleurToutesZonesPage() {
  noStore();

  const currentUser = await getCurrentStockUser();
  const canEdit = await canWritePageUser(currentUser, "ravitailleurParLigne");
  const validZones = await fetchConditionnementZones();
  const dataRows = await lireLignesDispatcher(null);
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
  const rowsByZone = new Map<string, DispatcherRow[]>();
  for (const zone of validZones) rowsByZone.set(zone, []);
  for (const row of dataRows) {
    // Ajoute la zone a la volee si elle n'est pas (encore) dans validZones
    // (ex: une ligne orpheline d'une machine depuis supprimee) - une ligne
    // ne doit jamais disparaitre silencieusement de cette vue.
    const zone = row.zone as string;
    const list = rowsByZone.get(zone) ?? [];
    list.push(row);
    rowsByZone.set(zone, list);
  }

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
                Ravitailleur - Toutes les zones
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
            </div>
          </div>
        </section>

        <AlerteSansCode lignes={dataRows} />

        {[...rowsByZone.keys()].map((zone) => (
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
              largeurs={WIDTH_BY_COLUMN}
              messageVide="Aucune ligne pour cette zone."
            />
          </section>
        ))}

        <DispatcherSaveAllButton />
      </div>
    </main>
  );
}
