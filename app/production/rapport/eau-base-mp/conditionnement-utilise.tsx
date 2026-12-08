import Link from "next/link";
import { ExportExcelButton } from "@/app/_components/export-excel-button";
import type { ConditionnementUtilise } from "@/lib/conditionnement-utilise";

// Partie "Articles de conditionnement utilises" du rapport : un total par type, sans le detail des articles.

function formater(valeur: number): string {
  return valeur.toLocaleString("fr-FR", { maximumFractionDigits: 0 });
}

const CADRE = "rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]";

export function SectionConditionnementUtilise({
  donnees,
  erreur,
  nomFichier,
}: {
  donnees: ConditionnementUtilise | null;
  erreur: string | null;
  nomFichier: string;
}) {
  if (!donnees) {
    return (
      <section id="conditionnement" className="rounded-[1.75rem] border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-800">
        Les articles de conditionnement utilises n&apos;ont pas pu etre calcules ({erreur}). Recharge la page.
      </section>
    );
  }

  const groupes = [...new Set(donnees.lignes.map((l) => l.groupe))].map((groupe) => {
    const lignes = donnees.lignes.filter((l) => l.groupe === groupe);
    return { groupe, lignes, total: lignes.reduce((somme, l) => somme + l.quantite, 0) };
  });
  const exportRows = [
    ...donnees.lignes.map((l) => ({ groupe: l.groupe, type: l.libelle, quantite: Math.round(l.quantite) })),
    { groupe: "", type: "TOTAL", quantite: Math.round(donnees.total) },
  ];
  const cartonsSansFormule = donnees.sansFormule.reduce((somme, p) => somme + p.cartons, 0);
  const enTrop = donnees.formulesAVerifier.reduce((somme, f) => somme + f.enTrop, 0);

  return (
    <section id="conditionnement" className="space-y-4">
      <div className={`${CADRE} flex flex-wrap items-center justify-between gap-4 p-5`}>
        <div>
          <h2 className="text-2xl font-black tracking-tight text-slate-900">Articles de conditionnement utilisés</h2>
          <p className="mt-1 text-sm text-slate-600">
            Cartons fabriqués au Conditionnement sur la période x la formule (Recette Conditionnement) de chaque produit. Sans les déchets.
          </p>
        </div>
        <div className="flex flex-wrap gap-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">Cartons fabriqués</p>
            <p className="text-2xl font-black tabular-nums text-slate-900">{formater(donnees.cartons)}</p>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">Pièces (cartons x pièces)</p>
            <p className="text-2xl font-black tabular-nums text-slate-900">{formater(donnees.pieces)}</p>
            {donnees.cartonsSansPieces > 0 ? (
              <p className="text-xs text-orange-700">sans {formater(donnees.cartonsSansPieces)} cartons (pièces par carton vides)</p>
            ) : null}
          </div>
        </div>
      </div>

      {donnees.formulesAVerifier.length > 0 ? (
        <div className="rounded-[1.75rem] border border-orange-200 bg-orange-50 px-5 py-4 text-sm text-orange-900">
          <p>
            <span className="font-semibold">
              {donnees.formulesAVerifier.length} formule{donnees.formulesAVerifier.length > 1 ? "s" : ""} à vérifier : le total « Dispenseur »
              compte environ {formater(enTrop)} dispenseurs en trop.
            </span>{" "}
            Un dispenseur contient 12 pièces, mais la formule en met un par pièce. Corrige la Recette Conditionnement : le total se recalcule
            tout seul.
          </p>
          <ul className="mt-2 space-y-0.5">
            {donnees.formulesAVerifier.map((f, rang) => (
              <li key={`${f.articleId}-${rang}`}>
                <Link href={`/production/recette-conditionnement/${f.articleId}`} className="font-semibold underline">
                  {f.produit}
                </Link>{" "}
                : {f.parCarton.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} par carton au lieu de{" "}
                {f.attendu.toLocaleString("fr-FR", { maximumFractionDigits: 2 })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {donnees.sansFormule.length > 0 ? (
        <details className="rounded-[1.75rem] border border-orange-200 bg-orange-50 px-5 py-4 text-sm text-orange-900">
          <summary className="cursor-pointer font-semibold">
            {formater(cartonsSansFormule)} cartons sans formule : leurs articles de conditionnement ne sont pas comptés (
            {donnees.sansFormule.length} produit{donnees.sansFormule.length > 1 ? "s" : ""})
          </summary>
          <ul className="mt-2 space-y-0.5">
            {donnees.sansFormule.map((p) => (
              <li key={p.nom}>
                {p.nom} : {formater(p.cartons)} cartons
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <div className={`${CADRE} overflow-hidden`}>
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
          <p className="text-sm text-slate-600">Total par type, en pièces.</p>
          <ExportExcelButton
            rows={exportRows}
            columns={[
              { label: "Groupe", key: "groupe" },
              { label: "Article de conditionnement", key: "type" },
              { label: "Quantite utilisee (pieces)", key: "quantite" },
            ]}
            filename={nomFichier}
          />
        </div>
        {donnees.lignes.length === 0 ? (
          <p className="px-5 py-6 text-center text-sm text-slate-500">Aucun carton avec une formule sur cette période.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
              <thead className="text-slate-950">
                <tr>
                  <th className="bg-slate-50 px-4 py-3 font-semibold">Article de conditionnement</th>
                  <th className="bg-slate-50 px-4 py-3 text-right font-semibold">Quantité utilisée</th>
                </tr>
              </thead>
              {groupes.map((g) => (
                <tbody key={g.groupe}>
                  <tr className="bg-sky-50 text-sky-900">
                    <td className="border-t border-slate-200 px-4 py-2 text-xs font-semibold uppercase tracking-[0.12em]">{g.groupe}</td>
                    <td className="border-t border-slate-200 px-4 py-2 text-right text-xs font-semibold tabular-nums">{formater(g.total)}</td>
                  </tr>
                  {g.lignes.map((l) => (
                    <tr key={l.cle}>
                      <td className="border-t border-slate-100 px-4 py-2 font-semibold">{l.libelle}</td>
                      <td className="border-t border-slate-100 px-4 py-2 text-right text-base tabular-nums">{formater(l.quantite)}</td>
                    </tr>
                  ))}
                </tbody>
              ))}
              <tfoot className="font-bold text-slate-950">
                <tr>
                  <td className="border-t border-slate-300 bg-slate-100 px-4 py-3">TOTAL</td>
                  <td className="border-t border-slate-300 bg-slate-100 px-4 py-3 text-right text-base tabular-nums">{formater(donnees.total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
