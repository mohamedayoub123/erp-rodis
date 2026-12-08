// Ce que les inventaires matiere premiere et produit fini calculent et affichent de la meme facon.

// Total de lots dans le PERIMETRE d'une session (pas le nombre de lots deja
// distribues) - une session limitee a des categories/gammes doit afficher
// le total de CE perimetre, pas le total global du PF. Meme regle "OR"
// entre categorie et gamme que distribuerProchainLot (actions.ts) - meme
// fonction que cote MP.
export function scopeTotal(
  categoriesFiltre: string[] | null,
  gammesFiltre: string[] | null,
  categorieCounts: { categorie: string; count: number }[],
  gammeCounts: { gamme: string; count: number }[],
  totalLotsCount: number
): number {
  const hasCategorie = !!categoriesFiltre && categoriesFiltre.length > 0;
  const hasGamme = !!gammesFiltre && gammesFiltre.length > 0;
  if (!hasCategorie && !hasGamme) return totalLotsCount;
  const catSet = hasCategorie ? new Set(categoriesFiltre) : null;
  const gamSet = hasGamme ? new Set(gammesFiltre) : null;
  const fromCat = catSet
    ? categorieCounts.filter((c) => catSet.has(c.categorie)).reduce((sum, c) => sum + c.count, 0)
    : 0;
  const fromGamme = gamSet ? gammeCounts.filter((g) => gamSet.has(g.gamme)).reduce((sum, g) => sum + g.count, 0) : 0;
  // Pas d'intersection exacte calculee ici, juste un ordre de grandeur du
  // perimetre - suffisant pour "combien au total", la vraie liste distribuee
  // (distribuerProchainLot) fait le calcul exact par lot.
  if (catSet && gamSet) return Math.max(fromCat, fromGamme);
  return fromCat || fromGamme;
}

// % ecart = ecart / stock systeme - pas de % si le stock systeme est 0 (rien
// a rapporter, un ecart de +5 sur 0 n'a pas de sens en pourcentage).
export function formatEcartPct(ecart: number, stockSysteme: number): string | null {
  if (stockSysteme === 0) return null;
  const pct = (ecart / stockSysteme) * 100;
  return `${pct > 0 ? "+" : ""}${pct.toLocaleString("fr-FR", { maximumFractionDigits: 1 })}%`;
}

export function attemptLabel(nombreComptages: number) {
  if (nombreComptages === 0) return "1er comptage";
  if (nombreComptages === 1) return "2e comptage (ne correspondait pas)";
  return "3e et dernier comptage (ne correspondait toujours pas)";
}

type StatutLigne = "a_compter" | "bon" | "ecart_confirme" | "regularise" | "ecart_ignore";

export function StatutBadge({ statut }: { statut: StatutLigne }) {
  const config: Record<StatutLigne, { label: string; className: string }> = {
    a_compter: { label: "A compter", className: "bg-slate-100 text-slate-600" },
    bon: { label: "Bon", className: "bg-emerald-100 text-emerald-800" },
    ecart_confirme: { label: "Ecart confirme", className: "bg-red-100 text-red-800" },
    regularise: { label: "Regularise", className: "bg-sky-100 text-sky-800" },
    ecart_ignore: { label: "Laisse tel quel", className: "bg-amber-100 text-amber-800" },
  };
  const { label, className } = config[statut];
  return <span className={`rounded-full px-3 py-1 text-xs font-semibold ${className}`}>{label}</span>;
}
