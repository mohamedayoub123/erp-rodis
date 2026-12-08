// Les petites briques d'affichage communes aux deux vues du Tableau de commandes.

import { type ComposantArticle, TYPES_COMPOSANTS } from "@/lib/composants-types";

export const WHITE_SECRET_TURQUOISE = "bg-[#1f9da5]";

export function formatDateCell(date: Date) {
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = date.getFullYear();
  return `${day}-${month}-${year}`;
}

export function formatQuantity(value: number) {
  return new Intl.NumberFormat("fr-FR", {
    maximumFractionDigits: 0,
  }).format(Number(value || 0));
}

export function formatTruckCount(value: number | null) {
  if (value === null || Number.isNaN(Number(value))) return "";
  const num = Number(value);
  return Number.isInteger(num) ? String(num) : String(num).replace(".", ",");
}

export function getStatusCellClass(statusValue: string | null | undefined) {
  const status = String(statusValue || "").toUpperCase();
  if (status === "STAND") return "bg-[#f59e0b] text-slate-950";
  if (status === "BL_TRANSFORME") return "bg-[#16a34a] text-slate-950";
  return "bg-[#fff200] text-slate-900";
}

// Colonnes articles de conditionnement d'une ligne article (vue famille et vue Article manquant) : pour chacun des 7 types, le stock du
// Depot E puis le besoin pour toutes les commandes ouvertes ; les deux cellules s'allument en VERT quand le besoin est inferieur ou egal
// au stock et en ROUGE quand il le depasse (un type avec deux articles : rouge des qu'un des deux manque), nom au survol
export function renderCellulesComposants(cleLigne: string, composantsArticle: ComposantArticle[], lineFillClass: string) {
  return TYPES_COMPOSANTS.flatMap((type) => {
    const liste = composantsArticle.filter((composant) => composant.type === type.cle);
    const noms = liste.map((composant) => composant.nom).join(" / ");
    const manque = liste.some((composant) => composant.besoin > composant.stock);
    // TI deja faits (Depot E vers Depot B) pour les programmes en cours : deja retires du besoin, rappeles au survol
    const tiDeduit = liste.reduce((somme, composant) => somme + composant.tiDeduit, 0);
    const classeCellule = `border border-slate-300 px-1 py-1 text-center font-medium leading-tight ${
      liste.length === 0 ? lineFillClass : manque ? "bg-red-600 text-white" : "bg-emerald-600 text-white"
    }`;
    return [
      <td
        key={`${cleLigne}-${type.cle}-stock`}
        title={noms ? `${noms} - stock du Depot E` : undefined}
        className={classeCellule}
      >
        {liste.map((composant) => (
          <div key={composant.mpId}>{formatQuantity(composant.stock)}</div>
        ))}
      </td>,
      <td
        key={`${cleLigne}-${type.cle}-besoin`}
        title={
          noms
            ? `${noms} - besoin pour toutes les commandes ouvertes${
                tiDeduit > 0 ? ` (apres deduction de ${formatQuantity(tiDeduit)} deja sortis vers le Depot B par TI pour les programmes en cours)` : ""
              }`
            : undefined
        }
        className={classeCellule}
      >
        {liste.map((composant) => (
          <div key={composant.mpId}>{formatQuantity(composant.besoin)}</div>
        ))}
      </td>,
    ];
  });
}

// Lien "Colonnes conditionnement" : fait defiler le tableau jusqu'aux colonnes capsule / flacon / etiquette... (tout a droite)
export function LienColonnesConditionnement() {
  return (
    <a
      href="#colonnes-conditionnement"
      className="rounded-full border border-sky-200 bg-sky-50 px-4 py-2 text-[16px] font-medium text-sky-800"
    >
      Colonnes conditionnement →
    </a>
  );
}
