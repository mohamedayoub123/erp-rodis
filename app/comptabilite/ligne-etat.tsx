// Une ligne d'un etat financier (Bilan, Compte de resultat) : libelle et montant, en gras pour les totaux.
import type { LigneEtat } from "@/lib/syscohada";

export function formatMontant(value: number | null) {
  if (value === null) return "-";
  return value.toLocaleString("fr-FR", { maximumFractionDigits: 2 });
}

export function LigneRow({ ligne }: { ligne: LigneEtat }) {
  return (
    <tr className={ligne.isTotal || ligne.isSousTotal ? "border-t border-slate-200 bg-slate-50" : "border-t border-slate-100"}>
      <td
        className={`px-6 py-3 ${ligne.indent ? "pl-10 text-slate-600" : ""} ${
          ligne.isTotal || ligne.isSousTotal ? "font-bold text-slate-900" : "text-slate-700"
        }`}
      >
        {ligne.libelle}
      </td>
      <td
        className={`px-6 py-3 text-right tabular-nums ${
          ligne.isTotal || ligne.isSousTotal ? "font-bold text-slate-900" : "text-slate-700"
        } ${ligne.montant !== null && ligne.montant < 0 ? "text-red-700" : ""}`}
      >
        {formatMontant(ligne.montant)}
      </td>
    </tr>
  );
}
