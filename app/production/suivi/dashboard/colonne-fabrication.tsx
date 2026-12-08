// Tableau de bord : la colonne Fabrication.
import Link from "next/link";
import { vracLabelFromName } from "@/lib/gamme-families";
import type { DashboardProductionPermissions } from "@/lib/stock-auth";
import { markVracTermineAction } from "../actions-fin-programme";
import { deleteProgrammeLigneDashboardAction } from "../actions-suppression-programme";
import { formatDate } from "../calcul";
import type { Colonnes } from "./calcul-dashboard";
import type { Cellules } from "./cellules-dashboard";
import { FinProgrammeButton, RestantBadge, TronquePar } from "./composants";
import type { DashboardData } from "./dashboard-data";
import { DeleteProgrammeLigneButton } from "./delete-programme-ligne-button";
import { DiviserCodeCell } from "./diviser-code-cell";
import type { EtatsBoutons } from "./etats-boutons";
import { QuantiteVracCell } from "./quantite-vrac-cell";

export function ColonneFabrication({
  colonnes: { vracRows, totalVracPrevu, totalVracProduit },
  vracRowsAffichees,
  hrefVoirTout,
  dash,
  isAdmin,
  canDeleteLigne,
  hasFilters,
  testLaboDoneKeys,
  renderLotCode,
  codeDivisible,
  classeEntrer,
  titreEntrer,
}: {
  colonnes: Colonnes;
  vracRowsAffichees: Colonnes["vracRows"];
  hrefVoirTout: (cle: string) => string;
  dash: DashboardProductionPermissions;
  isAdmin: boolean;
  canDeleteLigne: boolean;
  hasFilters: boolean;
  testLaboDoneKeys: DashboardData["testLaboDoneKeys"];
  renderLotCode: Cellules["renderLotCode"];
  codeDivisible: EtatsBoutons["codeDivisible"];
  classeEntrer: EtatsBoutons["classeEntrer"];
  titreEntrer: EtatsBoutons["titreEntrer"];
}) {
  const colSpanFabrication = canDeleteLigne ? 10 : 9;
  return (
    <div className="rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
      <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-bold text-slate-900">Fabrication</h2>
          {dash.ajouterFiche ? (
          <Link
            href="/production/suivi-production/fabrication/nouveau"
            title="Nouvelle fiche Fabrication (sans programme dispatche)"
            className="flex h-6 w-6 items-center justify-center rounded-full bg-sky-100 text-base font-bold leading-none text-sky-700 hover:bg-sky-200"
          >
            +
          </Link>
          ) : null}
        </div>
        <div className="flex items-center gap-3">
          <p className="text-xs text-slate-500">
            {Math.round(totalVracProduit)} / {Math.round(totalVracPrevu)} produit
          </p>
          {isAdmin ? (
            <Link
              href="/production/suivi/dashboard/historique-fin-programme-fabrication"
              className="text-xs font-semibold text-sky-700 underline"
            >
              Historique Fin programme
            </Link>
          ) : null}
        </div>
      </div>
      <div className="max-h-[70vh] overflow-y-auto">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-slate-50 text-slate-500">
            <tr>
              <th className="px-4 py-3 font-semibold">Date</th>
              <th className="px-4 py-3 font-semibold">Chaine</th>
              <th className="px-4 py-3 font-semibold">Vrac prevu</th>
              <th className="px-4 py-3 font-semibold">Produit</th>
              <th className="px-4 py-3 font-semibold">N Lot</th>
              <th className="px-4 py-3 font-semibold">PD</th>
              <th className="px-4 py-3 font-semibold">Restant</th>
              <th className="px-4 py-3 font-semibold">Rapport</th>
              <th className="px-4 py-3 font-semibold">Action</th>
              {canDeleteLigne ? <th className="px-4 py-3 font-semibold">Suppr.</th> : null}
            </tr>
          </thead>
          <tbody>
            {vracRows.length === 0 ? (
              <tr>
                <td colSpan={colSpanFabrication} className="px-4 py-6 text-center text-sm text-slate-500">
                  {hasFilters
                    ? "Aucun resultat pour ce filtre."
                    : "Rien en cours (tout est termine ou vide)."}
                </td>
              </tr>
            ) : (
              vracRowsAffichees.map((row) => (
                <tr key={`${row.ligne.id}-${row.code}`} className="border-t border-slate-100">
                  <td className="px-4 py-3 text-slate-600">{formatDate(row.ligne.date_jour)}</td>
                  <td className="px-4 py-3 font-medium text-slate-900">
                    {row.ligne.zone} / {row.ligne.chaine}
                  </td>
                  <td className="px-4 py-3 text-slate-900">
                    {row.vracPrevuIsNull ? "-" : Math.round(row.vracPrevu)}
                    {isAdmin && row.ligne.groupe_id && row.code !== "-" ? (
                      <QuantiteVracCell key={`${row.ligne.id}-${row.code}`} ligneId={row.ligne.id} code={row.code} />
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {vracLabelFromName(row.ligne.produit) || "-"}
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    {renderLotCode(row.ligne.id, row.code)}
                    {codeDivisible(row) ? (
                      <DiviserCodeCell
                        ligneId={row.ligne.id}
                        code={row.code}
                        vracPrevu={row.vracPrevu}
                        autresCodes={(row.ligne.numero_lot_detail ?? [])
                          .filter((lot) => lot.code !== row.code)
                          .map((lot) => ({ code: lot.code, vrac: Number(lot.qt_vrac ?? 0) }))}
                      />
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-slate-700">{row.pdLabel}</td>
                  <td className="px-4 py-3">
                    <RestantBadge restant={row.vracRestant} prevuIsNull={row.vracPrevuIsNull} />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-start gap-2">
                      {dash.entrer ? (
                      <Link
                        href={`/production/suivi-production/fabrication/${row.ligne.id}?code=${encodeURIComponent(row.code)}`}
                        title={titreEntrer(row.ligne.id, row.code)}
                        className={classeEntrer(row.ligne.id, row.code)}
                      >
                        Entrer
                      </Link>
                      ) : null}
                      {dash.testLabo ? (
                      <div className="flex flex-col items-start gap-0.5">
                        <Link
                          href={`/production/suivi-production/fabrication/${row.ligne.id}/test-labo?code=${encodeURIComponent(row.code)}`}
                          className={`rounded-full px-3 py-1.5 text-xs font-semibold text-white ${
                            testLaboDoneKeys.has(`${row.ligne.id}::${row.code}`)
                              ? "bg-emerald-600"
                              : "bg-violet-700"
                          }`}
                        >
                          Test labo
                        </Link>
                        {testLaboDoneKeys.get(`${row.ligne.id}::${row.code}`) ? (
                          <span className="text-[0.65rem] text-slate-500">
                            {testLaboDoneKeys.get(`${row.ligne.id}::${row.code}`)}
                          </span>
                        ) : null}
                      </div>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {dash.finProgramme ? (
                    <FinProgrammeButton ligneId={row.ligne.id} code={row.code} action={markVracTermineAction} />
                    ) : null}
                  </td>
                  {canDeleteLigne ? (
                    <td className="px-4 py-3">
                      <DeleteProgrammeLigneButton
                        ligneId={row.ligne.id}
                        produit={vracLabelFromName(row.ligne.produit) || row.ligne.produit || row.code}
                        code={row.code}
                        deleteAction={deleteProgrammeLigneDashboardAction}
                      />
                    </td>
                  ) : null}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <TronquePar affiche={vracRowsAffichees.length} total={vracRows.length} href={hrefVoirTout("vrac")} />
    </div>
  );
}
