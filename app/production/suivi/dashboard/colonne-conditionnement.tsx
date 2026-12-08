// Tableau de bord : la colonne Conditionnement.
import Link from "next/link";
import type { DashboardProductionPermissions } from "@/lib/stock-auth";
import { markCartonTermineAction } from "../actions-fin-programme";
import { deleteProgrammeLigneDashboardAction } from "../actions-suppression-programme";
import { formatDate } from "../calcul";
import type { Colonnes } from "./calcul-dashboard";
import type { Cellules } from "./cellules-dashboard";
import { FinProgrammeButton, RestantBadge, TronquePar } from "./composants";
import { DeleteProgrammeLigneButton } from "./delete-programme-ligne-button";
import type { EtatsBoutons } from "./etats-boutons";
import { SEUIL_FIN_PROGRAMME_CARTONS } from "./quantites-fin-programme";

export function ColonneConditionnement({
  colonnes: { cartonRows, totalCartonPrevu, totalCartonProduit },
  cartonRowsAffichees,
  hrefVoirTout,
  dash,
  isAdmin,
  canDeleteLigne,
  peutDemander,
  hasFilters,
  renderProduitConditionnement,
  renderCodeConditionnement,
  classeEntrerConditionnement,
  classeParLigne,
  titreEntrerConditionnement,
}: {
  colonnes: Colonnes;
  cartonRowsAffichees: Colonnes["cartonRows"];
  hrefVoirTout: (cle: string) => string;
  dash: DashboardProductionPermissions;
  isAdmin: boolean;
  canDeleteLigne: boolean;
  peutDemander: boolean;
  hasFilters: boolean;
  renderProduitConditionnement: Cellules["renderProduitConditionnement"];
  renderCodeConditionnement: Cellules["renderCodeConditionnement"];
  classeEntrerConditionnement: EtatsBoutons["classeEntrerConditionnement"];
  classeParLigne: EtatsBoutons["classeParLigne"];
  titreEntrerConditionnement: EtatsBoutons["titreEntrerConditionnement"];
}) {
  return (
    <div className="rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
      <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-bold text-slate-900">Conditionnement</h2>
          {dash.ajouterFiche ? (
          <Link
            href="/production/suivi-production/conditionnement/nouveau"
            title="Nouvelle fiche Conditionnement (sans programme dispatche)"
            className="flex h-6 w-6 items-center justify-center rounded-full bg-sky-100 text-base font-bold leading-none text-sky-700 hover:bg-sky-200"
          >
            +
          </Link>
          ) : null}
        </div>
        <div className="flex items-center gap-3">
          <p className="text-xs text-slate-500">
            {Math.round(totalCartonProduit)} / {Math.round(totalCartonPrevu)} produit
          </p>
          {isAdmin ? (
            <Link
              href="/production/suivi/dashboard/historique-fin-programme"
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
              <th className="px-4 py-3 font-semibold">Produit</th>
              <th className="px-4 py-3 font-semibold">N Lot</th>
              <th className="px-4 py-3 font-semibold">PD</th>
              <th className="px-4 py-3 font-semibold">Carton prevu</th>
              <th className="px-4 py-3 font-semibold">Restant</th>
              <th className="px-4 py-3 font-semibold">Rapport</th>
              <th className="px-4 py-3 font-semibold">Action</th>
              {canDeleteLigne ? <th className="px-4 py-3 font-semibold">Suppr.</th> : null}
            </tr>
          </thead>
          <tbody>
            {cartonRows.length === 0 ? (
              <tr>
                <td colSpan={canDeleteLigne ? 10 : 9} className="px-4 py-6 text-center text-sm text-slate-500">
                  {hasFilters
                    ? "Aucun resultat pour ce filtre."
                    : "Rien en cours (tout est termine ou vide)."}
                </td>
              </tr>
            ) : (
              cartonRowsAffichees.map((row) => (
                <tr key={`${row.ligne.id}-${row.code}`} className="border-t border-slate-100">
                  <td className="px-4 py-3 text-slate-600">{formatDate(row.ligne.date_jour)}</td>
                  <td className="px-4 py-3 font-medium text-slate-900">
                    {row.ligne.zone} / {row.ligne.chaine}
                  </td>
                  <td className="px-4 py-3 text-slate-600">{renderProduitConditionnement(row.ligne, row.code)}</td>
                  <td className="px-4 py-3 text-slate-700">
                    {renderCodeConditionnement(row.ligne, row.code)}
                  </td>
                  <td className="px-4 py-3 text-slate-700">{row.pdLabel}</td>
                  <td className="px-4 py-3 text-slate-900">
                    {row.cartonPrevuIsNull ? "-" : Math.round(row.cartonPrevu)}
                  </td>
                  <td className="px-4 py-3">
                    <RestantBadge restant={row.cartonRestant} prevuIsNull={row.cartonPrevuIsNull} />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      {dash.entrer ? (
                      <Link
                        href={`/production/suivi-production/conditionnement/${row.ligne.id}?code=${encodeURIComponent(row.code)}`}
                        title={titreEntrerConditionnement(row.ligne, row.code)}
                        className={classeEntrerConditionnement(row.ligne, row.code)}
                      >
                        Entrer
                      </Link>
                      ) : null}
                      {dash.entrerParLigne ? (
                      <Link
                        href={`/production/suivi-production/conditionnement/${row.ligne.id}/par-ligne?code=${encodeURIComponent(row.code)}`}
                        title={titreEntrerConditionnement(row.ligne, row.code)}
                        className={classeParLigne(row.ligne, row.code)}
                      >
                        Par ligne
                      </Link>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {dash.finProgramme ? (
                      !isAdmin &&
                      !dash.finProgrammeSansLimite &&
                      !peutDemander &&
                      !row.cartonPrevuIsNull &&
                      Math.abs(row.cartonRestant) > SEUIL_FIN_PROGRAMME_CARTONS ? (
                        <span
                          title={`Ecart de plus de ${SEUIL_FIN_PROGRAMME_CARTONS} cartons : seul Mayoub peut faire Fin programme`}
                          className="text-xs font-semibold text-slate-400"
                        >
                          Ecart &gt; {SEUIL_FIN_PROGRAMME_CARTONS} : Mayoub
                        </span>
                      ) : (
                        <FinProgrammeButton ligneId={row.ligne.id} code={row.code} action={markCartonTermineAction} />
                      )
                    ) : null}
                  </td>
                  {canDeleteLigne ? (
                    <td className="px-4 py-3">
                      <DeleteProgrammeLigneButton
                        ligneId={row.ligne.id}
                        produit={row.ligne.produit || row.code}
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
      <TronquePar affiche={cartonRowsAffichees.length} total={cartonRows.length} href={hrefVoirTout("carton")} />
    </div>
  );
}
