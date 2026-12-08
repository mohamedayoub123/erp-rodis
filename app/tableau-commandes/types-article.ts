// Les types d'article tels que les montrent « Commandes par type » et « Stock restant par type ».

export const TOUS = "__tous__";

const SANS_TYPE = "__sans_type__";

// Une couleur par type (classes ecrites en entier : Tailwind ne detecte que les classes completes)
export const COULEURS_TYPE = [
  { actif: "border-sky-600 bg-sky-600 text-white", inactif: "border-sky-200 bg-sky-50 text-sky-900 hover:border-sky-500" },
  { actif: "border-emerald-600 bg-emerald-600 text-white", inactif: "border-emerald-200 bg-emerald-50 text-emerald-900 hover:border-emerald-500" },
  { actif: "border-amber-500 bg-amber-500 text-white", inactif: "border-amber-200 bg-amber-50 text-amber-900 hover:border-amber-500" },
  { actif: "border-violet-600 bg-violet-600 text-white", inactif: "border-violet-200 bg-violet-50 text-violet-900 hover:border-violet-500" },
  { actif: "border-rose-600 bg-rose-600 text-white", inactif: "border-rose-200 bg-rose-50 text-rose-900 hover:border-rose-500" },
  { actif: "border-teal-600 bg-teal-600 text-white", inactif: "border-teal-200 bg-teal-50 text-teal-900 hover:border-teal-500" },
  { actif: "border-orange-500 bg-orange-500 text-white", inactif: "border-orange-200 bg-orange-50 text-orange-900 hover:border-orange-500" },
  { actif: "border-indigo-600 bg-indigo-600 text-white", inactif: "border-indigo-200 bg-indigo-50 text-indigo-900 hover:border-indigo-500" },
];

export function cleType(typeArticle: string | null): string {
  const type = (typeArticle ?? "").trim().toLowerCase();
  return type || SANS_TYPE;
}

export function libelleType(cle: string, exemples: Map<string, string>): string {
  if (cle === SANS_TYPE) return "Sans type";
  const exemple = exemples.get(cle) ?? cle;
  return exemple.charAt(0).toUpperCase() + exemple.slice(1);
}
