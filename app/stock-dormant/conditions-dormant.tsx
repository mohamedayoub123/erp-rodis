// Rappel a l'ecran des seuils d'age (les memes que getDormantThresholds dans lib/stock-dormant.ts).
const CELLULE_ENTETE = "border border-slate-300 bg-white px-4 py-3 font-bold text-slate-900";
const SEUILS = [
  { fond: "bg-amber-100", colonne: "JAUNE" },
  { fond: "bg-orange-200", colonne: "ORANGE" },
  { fond: "bg-red-200", colonne: "ROUGE" },
];

const LIGNES: { type: string; classeType: string; mois: [number, number, number] }[] = [
  { type: "clarifiant", classeType: "border border-slate-300 px-4 py-3", mois: [2, 4, 6] },
  { type: "hydratant", classeType: "border border-slate-300 px-4 py-3", mois: [4, 6, 9] },
  {
    type: "pommade / huile / serum / gel douche / savon / menthole / parfume / talc / gel / lave vitre / antiseptique",
    classeType: "whitespace-normal break-words border border-slate-300 px-4 py-3 text-xs leading-snug",
    mois: [6, 9, 12],
  },
];

export function ConditionsDormant() {
  return (
    <div>
      <p className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
        Conditions dormant (age depuis la date de fabrication)
      </p>
      <div className="overflow-hidden rounded-[1.25rem] border border-slate-300">
        <table className="border-collapse text-center text-sm table-fixed">
          <colgroup>
            <col style={{ width: "300px" }} />
            <col style={{ width: "120px" }} />
            <col style={{ width: "120px" }} />
            <col style={{ width: "120px" }} />
          </colgroup>
          <thead>
            <tr>
              <th className={CELLULE_ENTETE}>TYPE</th>
              {SEUILS.map((seuil) => (
                <th key={seuil.colonne} className={CELLULE_ENTETE}>
                  {seuil.colonne}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {LIGNES.map((ligne) => (
              <tr key={ligne.type}>
                <td className={ligne.classeType}>{ligne.type}</td>
                {SEUILS.map((seuil, index) => (
                  <td
                    key={seuil.colonne}
                    className={`border border-slate-300 ${seuil.fond} px-4 py-3 font-semibold text-slate-900`}
                  >
                    + {ligne.mois[index]} mois
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
