// Tableau de bord : Salle de pesage et Salle de conditionnement (meme tableau).
import Link from "next/link";
import { formatDate } from "../calcul";
import type { LigneSalle } from "./calcul-dashboard";
import type { Cellules } from "./cellules-dashboard";
import { TronquePar } from "./composants";

export function TableauSalle({
  titre,
  aide,
  historique,
  colonneQuantite,
  cle,
  rows,
  rowsAffichees,
  hrefVoirTout,
  renderLotCode,
}: {
  titre: string;
  aide: string;
  historique: string;
  colonneQuantite: string;
  cle: string;
  rows: LigneSalle[];
  rowsAffichees: LigneSalle[];
  hrefVoirTout: (cle: string) => string;
  renderLotCode: Cellules["renderLotCode"];
}) {
  return (
    <div className="rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
      <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
        <h2 className="text-lg font-bold text-slate-900">{titre}</h2>
        <div className="flex items-center gap-3">
          <p className="text-xs text-slate-500">{aide}</p>
          <Link
            href={historique}
            className="text-xs font-semibold text-sky-700 underline"
          >
            Historique
          </Link>
        </div>
      </div>
      <div className="max-h-[50vh] overflow-y-auto">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-slate-50 text-slate-500">
            <tr>
              <th className="px-4 py-3 font-semibold">Date</th>
              <th className="px-4 py-3 font-semibold">Article</th>
              <th className="px-4 py-3 font-semibold">N lot</th>
              <th className="px-4 py-3 font-semibold">{colonneQuantite}</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-sm text-slate-500">
                  Rien en cours.
                </td>
              </tr>
            ) : (
              rowsAffichees.map((row) => (
                <tr key={row.key} className="border-t border-slate-100">
                  <td className="px-4 py-3 text-slate-600">{formatDate(row.date)}</td>
                  <td className="px-4 py-3">
                    <Link href={row.href} className="font-medium text-sky-700 underline">
                      {row.label}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    {renderLotCode(row.ligneId, row.code)}
                  </td>
                  <td className="px-4 py-3 text-slate-900">
                    {row.qtIsNull ? "-" : Math.round(row.qt)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <TronquePar affiche={rowsAffichees.length} total={rows.length} href={hrefVoirTout(cle)} />
    </div>
  );
}
