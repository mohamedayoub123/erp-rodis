// Rapport manque articles : les tableaux de la page.

import type { ManqueRow, SansFormuleRow } from "./donnees";
import { CellulesArrivagesMp } from "@/app/_components/besoin-arrivages-cellules";
import { ExportExcelButton } from "@/app/_components/export-excel-button";

export function ManqueSection({ title, rows }: { title: string; rows: ManqueRow[] }) {
  if (rows.length === 0) return null;

  return (
    <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-6 py-4">
        <h2 className="text-lg font-bold text-slate-900">{title}</h2>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="px-6 py-4 font-semibold">Article</th>
              <th className="px-6 py-4 font-semibold">Sous famille</th>
              <th className="px-6 py-4 font-semibold">Unite</th>
              <th className="px-6 py-4 font-semibold">Besoin</th>
              <th className="px-6 py-4 font-semibold">Stock Depot E</th>
              <th className="px-6 py-4 font-semibold">Manque</th>
              <th className="px-4 py-4 font-semibold">Commande (BC) en cours</th>
              <th className="px-4 py-4 font-semibold">Import en cours</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-slate-100 align-top">
                <td className="px-6 py-4 font-medium text-slate-900">{row.nom}</td>
                <td className="px-6 py-4 text-slate-600">{row.sousFamille}</td>
                <td className="px-6 py-4 text-slate-600">{row.unite}</td>
                <td className="px-6 py-4 text-slate-600">
                  {row.besoin.toLocaleString("fr-FR", { maximumFractionDigits: 3 })}
                </td>
                <td className="px-6 py-4 text-slate-600">
                  {row.stock.toLocaleString("fr-FR", { maximumFractionDigits: 3 })}
                </td>
                <td className="px-6 py-4">
                  <span className="rounded-full bg-red-50 px-3 py-1 text-xs font-semibold text-red-700">
                    {row.manque.toLocaleString("fr-FR", { maximumFractionDigits: 3 })}
                  </span>
                </td>
                <CellulesArrivagesMp
                  commandes={row.commandes}
                  commandeTotal={row.commandeTotal}
                  imports={row.imports}
                  importTotal={row.importTotal}
                />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function TableauSansFormule({ rows }: { rows: SansFormuleRow[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-left text-sm">
        <thead className="bg-slate-50 text-slate-500">
          <tr>
            <th className="px-6 py-3 font-semibold">Article</th>
            <th className="px-6 py-3 font-semibold">Gamme</th>
            <th className="px-6 py-3 font-semibold">Cartons commandes</th>
            <th className="px-6 py-3 font-semibold">Cartons a produire</th>
            <th className="px-6 py-3 font-semibold">Probleme</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-slate-100">
              <td className="px-6 py-3 font-medium text-slate-900">{row.nom}</td>
              <td className="px-6 py-3 text-slate-600">{row.gamme}</td>
              <td className="px-6 py-3 text-slate-600">{row.commande.toLocaleString("fr-FR", { maximumFractionDigits: 2 })}</td>
              <td className="px-6 py-3 text-slate-600">{row.aProduire.toLocaleString("fr-FR", { maximumFractionDigits: 2 })}</td>
              <td className="px-6 py-3">
                <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">{row.motif}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Articles finis sans formule de conditionnement : ceux qui ont des commandes en cours (leur besoin n'est PAS dans les manques) d'abord, les autres
// dans une liste repliee. L'export Excel contient tout.
export function SansFormuleSection({
  avecCommande,
  sansCommande,
  fichier,
}: {
  avecCommande: SansFormuleRow[];
  sansCommande: SansFormuleRow[];
  fichier: string;
}) {
  const colonnes = [
    { label: "Article", key: "nom" },
    { label: "Gamme", key: "gamme" },
    { label: "Cartons commandes (en cours)", key: "commande" },
    { label: "Cartons a produire", key: "aProduire" },
    { label: "Probleme", key: "motif" },
  ];
  const toutes = [...avecCommande, ...sansCommande];

  return (
    <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-6 py-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Articles sans formule de conditionnement</h2>
          <p className="mt-1 text-xs text-slate-500">
            {avecCommande.length} avec des commandes en cours (leur besoin en sleeve, capsule, etiquette... n&apos;est pas calcule), {sansCommande.length} sans
            commande. Ajoute leur Recette Conditionnement dans la fiche article.
          </p>
        </div>
        <ExportExcelButton rows={toutes.map((row) => ({ ...row }))} columns={colonnes} filename={fichier} />
      </div>
      {avecCommande.length > 0 ? (
        <TableauSansFormule rows={avecCommande} />
      ) : (
        <p className="px-6 py-4 text-sm font-medium text-emerald-700">Tous les articles qui ont des commandes en cours ont une formule.</p>
      )}
      {sansCommande.length > 0 ? (
        <details className="border-t border-slate-100">
          <summary className="cursor-pointer px-6 py-3 text-sm font-semibold text-sky-700">
            Autres articles sans formule, sans commande en cours ({sansCommande.length})
          </summary>
          <TableauSansFormule rows={sansCommande} />
        </details>
      ) : null}
    </section>
  );
}
