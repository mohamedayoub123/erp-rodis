// En bas du rapport : le detail de l'energie et des salaires, dont le resume ne montre que les totaux.

import Link from "next/link";
import { ExportExcelButton } from "@/app/_components/export-excel-button";
import type { ChargesPeriode } from "@/lib/charges-periode";
import { detailDesCharges } from "@/lib/resume-couts";

const formater = (valeur: number) => valeur.toLocaleString("fr-FR", { maximumFractionDigits: 0 });

const ENTETE = "px-4 py-3 font-semibold";
const CASE = "border-t border-slate-100 px-4 py-3";
const CASE_CHIFFRE = `${CASE} text-right text-base tabular-nums`;

export function DetailCharges({ charges, nomFichier }: { charges: ChargesPeriode; nomFichier: string }) {
  const groupes = detailDesCharges(charges);
  const vide = <span className="text-slate-300">—</span>;
  const arrondi = (valeur: number | null) => (valeur === null ? "" : Math.round(valeur));

  const colonnes = [
    { label: "Groupe", key: "groupe" },
    { label: "Poste", key: "poste" },
    { label: "Litres", key: "litres" },
    { label: "Prix du litre (FCFA)", key: "prix" },
    { label: "Cout (FCFA)", key: "cout" },
  ];
  const lignesExport = groupes.flatMap((groupe) => [
    ...groupe.lignes.map((l) => ({ groupe: groupe.titre, poste: l.poste, litres: arrondi(l.litres), prix: arrondi(l.prix), cout: arrondi(l.cout) })),
    { groupe: groupe.titre, poste: "TOTAL", litres: "", prix: "", cout: arrondi(groupe.total) },
  ]);

  return (
    <section id="detail-charges" className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <div>
          <h2 className="text-2xl font-black tracking-tight text-slate-900">Détail de l&apos;énergie et des salaires</h2>
          <p className="mt-1 text-sm text-slate-600">
            Repris de{" "}
            <Link href="/charges" className="font-semibold text-sky-700 underline">
              Charges mensuelles
            </Link>
            {charges.moisSaisis.length > 0 ? ` : ${charges.moisSaisis.join(", ")}.` : " : aucun mois de cette période n'est saisi."}
          </p>
        </div>
        <ExportExcelButton rows={lignesExport} columns={colonnes} filename={nomFichier} />
      </div>

      <div className="overflow-x-auto">
        <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
          <thead className="text-slate-950">
            <tr>
              <th className={`bg-slate-50 ${ENTETE}`}>Poste</th>
              <th className={`bg-slate-50 text-right ${ENTETE}`}>Quantité</th>
              <th className={`bg-emerald-50 text-right text-emerald-900 ${ENTETE}`}>Prix du litre (FCFA)</th>
              <th className={`bg-emerald-50 text-right text-emerald-900 ${ENTETE}`}>Coût (FCFA)</th>
            </tr>
          </thead>
          {groupes.map((groupe) => (
            <tbody key={groupe.cle}>
              <tr className="bg-sky-100 text-sky-900">
                <th colSpan={3} className="border-t border-slate-200 px-4 py-2 text-left text-xs font-black uppercase tracking-[0.1em]">
                  {groupe.titre}
                </th>
                <th className="border-t border-slate-200 px-4 py-2 text-right text-base font-black tabular-nums">
                  {groupe.total === null ? "—" : formater(groupe.total)}
                </th>
              </tr>
              {groupe.lignes.map((ligne) => (
                <tr key={ligne.cle}>
                  <td className={`${CASE} font-semibold`}>
                    {ligne.poste}
                    {ligne.precision ? <p className="text-xs font-normal text-slate-500">{ligne.precision}</p> : null}
                  </td>
                  <td className={CASE_CHIFFRE}>{ligne.litres === null ? vide : `${formater(ligne.litres)} litres`}</td>
                  <td className={CASE_CHIFFRE}>{ligne.prix === null ? vide : formater(ligne.prix)}</td>
                  <td className={`${CASE_CHIFFRE} font-bold`}>{ligne.cout === null ? vide : formater(ligne.cout)}</td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </section>
  );
}
