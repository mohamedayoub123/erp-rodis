import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { ExportExcelButton } from "@/app/_components/export-excel-button";
import { canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { Pr4ManuelForm } from "./manuel-form";
import { chargerMoisPr4 } from "./calculs";
import { preparerIndicateurs } from "./preparer";

const EXPORT_COLUMNS = [
  { label: "Mois", key: "moisLabel" },
  { label: "1 - Nb carton fabrique", key: "cartonFabrique" },
  { label: "2 - Carton commande", key: "cartonCommande" },
  { label: "2 - % programme fait dans les temps (cible 98%)", key: "pctProgrammeLabel" },
  { label: "3 - % capacite machines conditionnement", key: "capaciteLabel" },
  { label: "5/6 - Preparations Test Labo", key: "preparations" },
  { label: "5 - % non conforme detruit (cible < 0,5%)", key: "pctADetruireLabel" },
  { label: "6 - % sous derogation (cible < 10%)", key: "pctSousDerogationLabel" },
  { label: "7 - Vrac commande (kg)", key: "vracFabriqueKgLabel" },
  { label: "7 - Carton fabrique (kg)", key: "cartonFabriqueKgLabel" },
  { label: "7 - % ecart balance matiere (cible -0,5% a +0,5%)", key: "pctEcartLabel" },
  { label: "8 - Temps arret (h)", key: "arretHeures" },
  { label: "8 - Temps travail (h)", key: "travailHeures" },
  { label: "8 - % taux arret (cible < 5%)", key: "pctArretLabel" },
  { label: "10 - Pieces fabriquees", key: "piecesLabel" },
  { label: "10 - Dechets (pieces)", key: "dechetLabel" },
  { label: "10 - % dechets (cible < 1%)", key: "pctDechetsLabel" },
  { label: "13 - Prix de revient 1 carton (FCFA)", key: "prixCartonLabel" },
  { label: "4 - % heures supplementaires (cible 2%)", key: "heuresSupplementairesLabel" },
  { label: "9 - Nb formation a faire", key: "formationAFaire" },
  { label: "9 - Nb formation realisee", key: "formationRealisee" },
  { label: "9 - % formation realisee (cible 90%)", key: "pctFormationLabel" },
  { label: "11 - Qt retournee non conforme", key: "qtRetourneeNc" },
  { label: "11 - % reclamation NC (cible < 0,2%)", key: "pctReclamationNcLabel" },
  { label: "12 - Qt commande", key: "qtCommandeLivraison" },
  { label: "12 - Qt livree a temps", key: "qtLivreeATemps" },
  { label: "12 - % delai livraison (cible 90%)", key: "pctLivraisonLabel" },
];

export default async function Pr4Page() {
  noStore();

  const currentUser = await getCurrentStockUser();
  const canEdit = await canWritePageUser(currentUser, "qualiteRevueProcessus");

  const currentYear = new Date().getFullYear();
  const yearOptions = Array.from({ length: 6 }, (_, i) => currentYear - 4 + i);

  const { monthRows, manuel, currentMoisKey } = await chargerMoisPr4();

  // ExportExcelButton attend des valeurs scalaires - isManuel (objet) n'a
  // pas sa place dans l'export, seules les colonnes listees dans
  // EXPORT_COLUMNS comptent de toute facon.
  const exportRows = monthRows.map(({ isManuel: _isManuel, ...row }) => ({
    ...row,
    // Temps d'arret / de travail exportes en HEURES (les minutes restent la valeur de calcul)
    arretHeures: Math.round((row.arretMinutes / 60) * 100) / 100,
    travailHeures: Math.round((row.travailMinutes / 60) * 100) / 100,
  }));

  // Valeurs ACTUELLEMENT affichees (auto ou deja manuel) par mois, pour
  // pre-remplir le formulaire "Saisir un mois ancien" au lieu de le montrer
  // vide - demande explicite : voir ce qui a deja ete calcule pour pouvoir
  // le garder tel quel ou le corriger, plutot que de saisir a l'aveugle.
  const {
    computedByMonth,
    INDICATEUR_ROWS,
    quarters,
    quartersDescending,
    quarterValueLabel,
  } = preparerIndicateurs({ monthRows, currentMoisKey });

  function ManuelBadge() {
    return (
      <span className="ml-1 rounded-full bg-violet-100 px-1.5 py-0.5 text-[9px] font-semibold text-violet-700">
        manuel
      </span>
    );
  }

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#f5f0ff_0%,#faf8ff_50%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-violet-700">ERP Rodis</p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">PR4 - Indicateurs Cosmetique</h1>
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/qualite/revue-processus/pr4" label="Retour PR4" />
              <ExportExcelButton
                rows={exportRows}
                columns={EXPORT_COLUMNS}
                filename={`pr4-indicateurs-${new Date().toISOString().slice(0, 10)}.xlsx`}
              />
              <RefreshButton />
            </div>
          </div>
        </section>


        {canEdit ? (
          <Pr4ManuelForm
            rows={manuel.rows}
            yearOptions={yearOptions}
            currentYear={currentYear}
            computedByMonth={computedByMonth}
          />
        ) : null}

        {monthRows.length === 0 ? (
          <div className="rounded-[1.75rem] border border-black/5 bg-white p-8 text-center text-sm text-slate-500 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            Aucune donnee pour le moment.
          </div>
        ) : (
          <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <div className="border-b border-slate-100 px-5 py-4">
              <h2 className="text-sm font-bold text-slate-900">Tableau des indicateurs</h2>
            </div>
            <div className="max-h-[75vh] overflow-auto">
              <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
                <thead className="sticky top-0 z-20 bg-slate-100 text-slate-950">
                  <tr>
                    <th className="sticky left-0 z-30 w-[56px] min-w-[56px] max-w-[56px] border border-slate-200 bg-slate-100 px-3 py-2 font-semibold">
                      #
                    </th>
                    <th className="sticky left-[56px] z-30 w-[200px] min-w-[200px] max-w-[200px] border border-slate-200 bg-slate-100 px-3 py-2 font-semibold">
                      Indicateur
                    </th>
                    <th className="sticky left-[256px] z-30 w-[110px] min-w-[110px] max-w-[110px] border border-slate-200 bg-slate-100 px-3 py-2 font-semibold">
                      Cible
                    </th>
                    <th className="sticky left-[366px] z-30 w-[90px] min-w-[90px] max-w-[90px] border border-slate-200 bg-slate-100 px-3 py-2 font-semibold">
                      Action ({monthRows[0] ? monthRows[0].moisLabel : "-"})
                    </th>
                    <th className="sticky left-[456px] z-30 w-[220px] min-w-[220px] max-w-[220px] border border-slate-200 bg-slate-100 px-3 py-2 font-semibold">
                      Methode de calcul
                    </th>
                    {monthRows.map((row) => (
                      <th key={row.mois} className="border border-slate-200 px-3 py-2 text-center font-semibold">
                        {row.moisLabel}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {INDICATEUR_ROWS.map((indicateur) => {
                    const lastSubRow = indicateur.subRows[indicateur.subRows.length - 1];
                    const action = monthRows[0] ? lastSubRow.getValue(monthRows[0]) : "-";
                    // Colonnes fixes (sticky) : fond OPAQUE obligatoire (rowBgSolid),
                    // sinon le contenu des colonnes mois qui defilent en dessous
                    // transparait a travers (rowBg reste volontairement translucide
                    // "/60" pour les cellules non-sticky plus loin).
                    const rowBgSolid = indicateur.rowBgSolid;
                    return indicateur.subRows.map((subRow, subIndex) => (
                      <tr key={`${indicateur.numero}-${subIndex}`} className="border-t border-slate-100">
                        {subIndex === 0 ? (
                          <>
                            <td
                              rowSpan={indicateur.subRows.length}
                              className={`sticky left-0 z-10 w-[56px] min-w-[56px] max-w-[56px] border border-slate-200 ${rowBgSolid} px-3 py-2 align-top font-semibold text-slate-500`}
                            >
                              {indicateur.numero}
                            </td>
                            <td
                              rowSpan={indicateur.subRows.length}
                              className={`sticky left-[56px] z-10 w-[200px] min-w-[200px] max-w-[200px] border border-slate-200 ${rowBgSolid} px-3 py-2 align-top text-slate-900`}
                            >
                              {indicateur.label}
                            </td>
                            <td
                              rowSpan={indicateur.subRows.length}
                              className={`sticky left-[256px] z-10 w-[110px] min-w-[110px] max-w-[110px] border border-slate-200 ${rowBgSolid} px-3 py-2 align-top text-slate-600`}
                            >
                              {indicateur.cible}
                            </td>
                            <td
                              rowSpan={indicateur.subRows.length}
                              className={`sticky left-[366px] z-10 w-[90px] min-w-[90px] max-w-[90px] border border-slate-200 ${rowBgSolid} px-3 py-2 align-top font-semibold text-slate-900`}
                            >
                              {action}
                            </td>
                          </>
                        ) : null}
                        <td
                          className={`sticky left-[456px] z-10 w-[220px] min-w-[220px] max-w-[220px] border border-slate-200 ${rowBgSolid} px-3 py-2 text-xs text-slate-500`}
                        >
                          {subRow.label}
                          {subIndex === 0 && indicateur.manuelKey ? (
                            <span className="ml-1 text-[9px] text-violet-500">(m)</span>
                          ) : null}
                        </td>
                        {monthRows.map((row) => (
                          <td
                            key={row.mois}
                            className={`border border-slate-200 ${indicateur.rowBg} px-3 py-2 text-right text-slate-700`}
                          >
                            {subRow.getValue(row)}
                            {subIndex === 0 && indicateur.manuelKey && row.isManuel[indicateur.manuelKey] ? (
                              <ManuelBadge />
                            ) : null}
                          </td>
                        ))}
                      </tr>
                    ));
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {quarters.length === 0 ? null : (
          <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <div className="border-b border-slate-100 px-5 py-4">
              <h2 className="text-sm font-bold text-slate-900">Vue trimestrielle</h2>
            </div>
            <div className="max-h-[75vh] overflow-auto">
              <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
                <thead className="sticky top-0 z-20 bg-slate-100 text-slate-950">
                  <tr>
                    <th className="sticky left-0 z-30 w-[56px] min-w-[56px] max-w-[56px] border border-slate-200 bg-slate-100 px-3 py-2 font-semibold">
                      #
                    </th>
                    <th className="sticky left-[56px] z-30 w-[280px] min-w-[280px] max-w-[280px] border border-slate-200 bg-slate-100 px-3 py-2 font-semibold">
                      Indicateur
                    </th>
                    <th className="sticky left-[336px] z-30 w-[130px] min-w-[130px] max-w-[130px] border border-slate-200 bg-slate-100 px-3 py-2 font-semibold">
                      Cible
                    </th>
                    {quartersDescending.map((quarter) => (
                      <th key={quarter.key} className="border border-slate-200 px-3 py-2 text-center font-semibold">
                        {quarter.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {INDICATEUR_ROWS.map((indicateur) => (
                    <tr key={indicateur.numero} className="border-t border-slate-100">
                      <td
                        className={`sticky left-0 z-10 w-[56px] min-w-[56px] max-w-[56px] border border-slate-200 ${indicateur.rowBgSolid} px-3 py-2 font-semibold text-slate-500`}
                      >
                        {indicateur.numero}
                      </td>
                      <td
                        className={`sticky left-[56px] z-10 w-[280px] min-w-[280px] max-w-[280px] border border-slate-200 ${indicateur.rowBgSolid} px-3 py-2 text-slate-900`}
                      >
                        {indicateur.label}
                      </td>
                      <td
                        className={`sticky left-[336px] z-10 w-[130px] min-w-[130px] max-w-[130px] border border-slate-200 ${indicateur.rowBgSolid} px-3 py-2 text-slate-600`}
                      >
                        {indicateur.cible}
                      </td>
                      {quartersDescending.map((quarter) => (
                        <td
                          key={quarter.key}
                          className={`border border-slate-200 ${indicateur.rowBg} px-3 py-2 text-right font-semibold text-slate-700`}
                        >
                          {quarterValueLabel(indicateur, quarter)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
