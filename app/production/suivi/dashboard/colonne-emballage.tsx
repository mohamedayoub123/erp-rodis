// Tableau de bord : la colonne Emballage.
import Link from "next/link";
import { DeleteIconButton } from "@/app/_components/delete-icon-button";
import type { DashboardProductionPermissions } from "@/lib/stock-auth";
import { deleteCodeProgressAction } from "../../suivi-production/actions-suppression";
import { markEmballageTermineAction } from "../actions-fin-programme";
import { formatDate } from "../calcul";
import type { Colonnes } from "./calcul-dashboard";
import type { Cellules } from "./cellules-dashboard";
import { FinProgrammeButton, RestantBadge, TronquePar } from "./composants";

export function ColonneEmballage({
  colonnes: { emballageRows, totalEmballagePrevu, totalEmballageProduit, totalEmballageRestant },
  emballageRowsAffichees,
  hrefVoirTout,
  dash,
  isAdmin,
  hasFilters,
  renderCodeEmballage,
}: {
  colonnes: Colonnes;
  emballageRowsAffichees: Colonnes["emballageRows"];
  hrefVoirTout: (cle: string) => string;
  dash: DashboardProductionPermissions;
  isAdmin: boolean;
  hasFilters: boolean;
  renderCodeEmballage: Cellules["renderCodeEmballage"];
}) {
  return (
    <div className="rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
      <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-bold text-slate-900">Emballage</h2>
          {dash.ajouterFiche ? (
          <Link
            href="/production/suivi-production/emballage/nouveau"
            title="Nouvelle fiche Emballage (sans programme dispatche)"
            className="flex h-6 w-6 items-center justify-center rounded-full bg-sky-100 text-base font-bold leading-none text-sky-700 hover:bg-sky-200"
          >
            +
          </Link>
          ) : null}
        </div>
        <div className="flex flex-col items-end gap-1">
          <p className="text-right text-xs text-slate-500">
            <span className="block text-sm font-bold text-slate-900">{Math.round(totalEmballageRestant)} cartons a emballer</span>
            {Math.round(totalEmballageProduit)} / {Math.round(totalEmballagePrevu)} produit
          </p>
          {isAdmin ? (
            <Link
              href="/production/suivi/dashboard/historique-fin-programme-emballage"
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
              <th className="px-4 py-3 font-semibold">Produit</th>
              <th className="px-4 py-3 font-semibold">Code</th>
              <th className="px-4 py-3 font-semibold">Qt</th>
              <th className="px-4 py-3 font-semibold">Rapport</th>
              <th className="px-4 py-3 font-semibold">Action</th>
              {isAdmin ? <th className="px-4 py-3 font-semibold">Suppr.</th> : null}
            </tr>
          </thead>
          <tbody>
            {emballageRows.length === 0 ? (
              <tr>
                <td colSpan={isAdmin ? 7 : 6} className="px-4 py-6 text-center text-sm text-slate-500">
                  {hasFilters
                    ? "Aucun resultat pour ce filtre."
                    : "Rien a emballer pour le moment."}
                </td>
              </tr>
            ) : (
              emballageRowsAffichees.map((row) => (
                <tr key={`${row.ligne.id}-${row.code}`} className="border-t border-slate-100">
                  <td className="px-4 py-3 text-slate-600">{formatDate(row.ligne.date_jour)}</td>
                  <td className="px-4 py-3 text-slate-600">{row.ligne.produit || "-"}</td>
                  <td className="px-4 py-3 text-slate-700">
                    {renderCodeEmballage(row.ligne, row.code)}
                  </td>
                  <td className="px-4 py-3">
                    <RestantBadge restant={row.emballageRestant} />
                  </td>
                  <td className="px-4 py-3">
                    {dash.entrer ? (
                    <Link
                      href={`/production/suivi-production/emballage/${row.ligne.id}?code=${encodeURIComponent(row.code)}`}
                      className="rounded-full bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      Entrer
                    </Link>
                    ) : null}
                  </td>
                  <td className="px-4 py-3">
                    {dash.finProgramme ? (
                    <FinProgrammeButton ligneId={row.ligne.id} code={row.code} action={markEmballageTermineAction} />
                    ) : null}
                  </td>
                  {/* La SEULE poubelle de la colonne Emballage : le code revient au Conditionnement (les cartons deja emballes, la Fabrication
                      et le Test labo restent). Reservee aux admins (ayoub, mayoub). */}
                  {isAdmin ? (
                    <td className="px-4 py-3">
                      <form action={deleteCodeProgressAction}>
                        <input type="hidden" name="ligne_id" value={row.ligne.id} />
                        <input type="hidden" name="code" value={row.code} />
                        <DeleteIconButton
                          label={`Renvoyer ${row.code} au Conditionnement`}
                          confirmMessage={
                            Math.round(row.emballageProduit) > 0
                              ? `Renvoyer au Conditionnement les ${Math.round(row.emballageRestant)} cartons de ${row.code} pas encore emballes ? Les ${Math.round(row.emballageProduit)} cartons deja emballes restent. La Fabrication et le Test labo ne sont pas touches.`
                              : `Renvoyer au Conditionnement les ${Math.round(row.emballageRestant)} cartons de ${row.code} ? Leur saisie de Conditionnement est effacee. La Fabrication et le Test labo ne sont pas touches.`
                          }
                        />
                      </form>
                    </td>
                  ) : null}
                </tr>
              ))
            )}
          </tbody>
          {emballageRows.length > 0 ? (
            <tfoot className="sticky bottom-0 bg-slate-50 text-slate-900">
              <tr className="border-t border-slate-200 font-bold">
                <td colSpan={3} className="px-4 py-3">
                  Total ({emballageRows.length} codes)
                </td>
                <td className="px-4 py-3">{Math.round(totalEmballageRestant)} cartons</td>
                <td colSpan={isAdmin ? 3 : 2}></td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      <TronquePar affiche={emballageRowsAffichees.length} total={emballageRows.length} href={hrefVoirTout("emballage")} />
    </div>
  );
}
