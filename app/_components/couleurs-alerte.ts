// Les couleurs d'une alerte de stock (rouge, orange, jaune).

export function colorClasses(couleur: string | null) {
  switch (couleur) {
    case "ROUGE":
      return "bg-red-50 text-red-800 ring-1 ring-red-200";
    case "ORANGE":
      return "bg-orange-50 text-orange-800 ring-1 ring-orange-200";
    case "JAUNE":
      return "bg-amber-50 text-amber-900 ring-1 ring-amber-200";
    default:
      return "bg-slate-50 text-slate-700 ring-1 ring-slate-200";
  }
}
