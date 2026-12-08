// Les petites briques d'affichage de la carte « Flux d'un code ».

import Link from "next/link";
import type { CodeFluxStatut } from "@/lib/production-code-flux";

// ---------------------------------------------------------------- couleurs
// Une couleur par rubrique du parcours, reprise telle quelle dans la legende de la page : le titre, le trait a gauche
// et les pastilles d'une meme rubrique ont toujours la meme couleur. Les classes sont ecrites en entier (jamais
// construites) pour que Tailwind les trouve.
export type Couleur = "sky" | "indigo" | "amber" | "orange" | "slate" | "fuchsia" | "emerald" | "blue" | "cyan" | "teal";

type StyleCouleur = {
  accent: string;
  entete: string;
  titre: string;
  texte: string;
  puce: string;
  fond: string;
  bordure: string;
  bande: string;
  barre: string;
  pastille: string;
  lien: string;
};

export const STYLES: Record<Couleur, StyleCouleur> = {
  sky: {
    accent: "border-l-sky-500",
    entete: "bg-sky-50",
    titre: "text-sky-900",
    texte: "text-sky-700",
    puce: "bg-sky-500",
    fond: "bg-sky-50",
    bordure: "border-sky-200",
    bande: "bg-sky-600 text-white",
    barre: "bg-sky-500",
    pastille: "bg-sky-100 text-sky-900",
    lien: "bg-sky-100 text-sky-800 hover:bg-sky-200",
  },
  indigo: {
    accent: "border-l-indigo-500",
    entete: "bg-indigo-50",
    titre: "text-indigo-900",
    texte: "text-indigo-700",
    puce: "bg-indigo-500",
    fond: "bg-indigo-50",
    bordure: "border-indigo-200",
    bande: "bg-indigo-600 text-white",
    barre: "bg-indigo-500",
    pastille: "bg-indigo-100 text-indigo-900",
    lien: "bg-indigo-100 text-indigo-800 hover:bg-indigo-200",
  },
  amber: {
    accent: "border-l-amber-500",
    entete: "bg-amber-50",
    titre: "text-amber-900",
    texte: "text-amber-700",
    puce: "bg-amber-500",
    fond: "bg-amber-50",
    bordure: "border-amber-200",
    bande: "bg-amber-600 text-white",
    barre: "bg-amber-500",
    pastille: "bg-amber-100 text-amber-900",
    lien: "bg-amber-100 text-amber-800 hover:bg-amber-200",
  },
  orange: {
    accent: "border-l-orange-500",
    entete: "bg-orange-50",
    titre: "text-orange-900",
    texte: "text-orange-700",
    puce: "bg-orange-500",
    fond: "bg-orange-50",
    bordure: "border-orange-200",
    bande: "bg-orange-600 text-white",
    barre: "bg-orange-500",
    pastille: "bg-orange-100 text-orange-900",
    lien: "bg-orange-100 text-orange-800 hover:bg-orange-200",
  },
  slate: {
    accent: "border-l-slate-500",
    entete: "bg-slate-100",
    titre: "text-slate-900",
    texte: "text-slate-700",
    puce: "bg-slate-500",
    fond: "bg-slate-50",
    bordure: "border-slate-200",
    bande: "bg-slate-700 text-white",
    barre: "bg-slate-500",
    pastille: "bg-slate-100 text-slate-800",
    lien: "bg-slate-100 text-slate-800 hover:bg-slate-200",
  },
  fuchsia: {
    accent: "border-l-fuchsia-500",
    entete: "bg-fuchsia-50",
    titre: "text-fuchsia-900",
    texte: "text-fuchsia-700",
    puce: "bg-fuchsia-500",
    fond: "bg-fuchsia-50",
    bordure: "border-fuchsia-200",
    bande: "bg-fuchsia-600 text-white",
    barre: "bg-fuchsia-500",
    pastille: "bg-fuchsia-100 text-fuchsia-900",
    lien: "bg-fuchsia-100 text-fuchsia-800 hover:bg-fuchsia-200",
  },
  emerald: {
    accent: "border-l-emerald-500",
    entete: "bg-emerald-50",
    titre: "text-emerald-900",
    texte: "text-emerald-700",
    puce: "bg-emerald-500",
    fond: "bg-emerald-50",
    bordure: "border-emerald-200",
    bande: "bg-emerald-600 text-white",
    barre: "bg-emerald-500",
    pastille: "bg-emerald-100 text-emerald-900",
    lien: "bg-emerald-100 text-emerald-800 hover:bg-emerald-200",
  },
  blue: {
    accent: "border-l-blue-500",
    entete: "bg-blue-50",
    titre: "text-blue-900",
    texte: "text-blue-700",
    puce: "bg-blue-500",
    fond: "bg-blue-50",
    bordure: "border-blue-200",
    bande: "bg-blue-600 text-white",
    barre: "bg-blue-500",
    pastille: "bg-blue-100 text-blue-900",
    lien: "bg-blue-100 text-blue-800 hover:bg-blue-200",
  },
  cyan: {
    accent: "border-l-cyan-500",
    entete: "bg-cyan-50",
    titre: "text-cyan-900",
    texte: "text-cyan-700",
    puce: "bg-cyan-500",
    fond: "bg-cyan-50",
    bordure: "border-cyan-200",
    bande: "bg-cyan-600 text-white",
    barre: "bg-cyan-500",
    pastille: "bg-cyan-100 text-cyan-900",
    lien: "bg-cyan-100 text-cyan-800 hover:bg-cyan-200",
  },
  teal: {
    accent: "border-l-teal-500",
    entete: "bg-teal-50",
    titre: "text-teal-900",
    texte: "text-teal-700",
    puce: "bg-teal-500",
    fond: "bg-teal-50",
    bordure: "border-teal-200",
    bande: "bg-teal-600 text-white",
    barre: "bg-teal-500",
    pastille: "bg-teal-100 text-teal-900",
    lien: "bg-teal-100 text-teal-800 hover:bg-teal-200",
  },
};

// Legende de la page "Flux par Code" : une pastille par rubrique, de la couleur de la rubrique dans la carte
export const LEGENDE_FLUX: { label: string; classe: string }[] = [
  { label: "Avancement", classe: STYLES.sky.pastille },
  { label: "Programme (PL) et dispatch (PD)", classe: STYLES.indigo.pastille },
  { label: "Matiere premiere", classe: STYLES.amber.pastille },
  { label: "Articles de conditionnement", classe: STYLES.orange.pastille },
  { label: "Fabrication", classe: STYLES.blue.pastille },
  { label: "Conditionnement", classe: STYLES.cyan.pastille },
  { label: "Emballage", classe: STYLES.teal.pastille },
  { label: "Test labo", classe: STYLES.fuchsia.pastille },
  { label: "Produit fini et livraisons", classe: STYLES.emerald.pastille },
];

// ---------------------------------------------------------------- petits composants
export function Section({
  titre,
  detail,
  couleur,
  insecable,
  children,
}: {
  titre: string;
  detail?: string;
  couleur: Couleur;
  // rubrique courte : jamais coupee entre 2 pages du PDF (les longues, comme la production, peuvent l'etre)
  insecable?: boolean;
  children: React.ReactNode;
}) {
  const s = STYLES[couleur];
  // <div role="region"> et non <section> : a l'impression (PDF), les regles globales de l'ERP aplatissent les <section>
  // (plus de bordure ni de marge) et cachent les <header> - les couleurs de la rubrique disparaitraient.
  return (
    <div
      role="region"
      aria-label={titre}
      className={`overflow-hidden rounded-2xl border border-l-8 border-slate-200 bg-white shadow-sm print:shadow-none ${
        insecable ? "print:break-inside-avoid" : ""
      } ${s.accent}`}
    >
      {/* print:break-after-avoid : le titre d'une rubrique ne reste jamais seul en bas d'une page du PDF */}
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-4 print:break-after-avoid ${s.entete}`}>
        <span className={`h-4 w-4 shrink-0 rounded-full ${s.puce}`} />
        <h3 className={`text-2xl font-black tracking-tight ${s.titre}`}>{titre}</h3>
        {detail ? <span className="text-base font-semibold text-slate-500">{detail}</span> : null}
      </div>
      <div className="p-4 sm:p-5">{children}</div>
    </div>
  );
}

export function Pastille({ couleur, children }: { couleur: Couleur; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded-full px-3 py-1 text-base font-bold ${STYLES[couleur].pastille}`}>
      {children}
    </span>
  );
}

export function LienPastille({ href, couleur, children }: { href: string; couleur: Couleur; children: React.ReactNode }) {
  return (
    <Link href={href} className={`inline-flex items-center rounded-full px-4 py-1.5 text-base font-bold transition ${STYLES[couleur].lien}`}>
      {children}
    </Link>
  );
}

export function Vide({ children = "-" }: { children?: React.ReactNode }) {
  return <p className="text-lg font-semibold text-slate-400">{children}</p>;
}

function fieldOrDash(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === "") return "-";
  return String(value);
}

export function DetailField({ label, value }: { label: string; value: string | number | null | undefined }) {
  const texte = fieldOrDash(value);
  return (
    <div className="rounded-xl border border-fuchsia-100 bg-fuchsia-50 px-4 py-3 print:break-inside-avoid">
      <p className="text-xs font-bold uppercase tracking-wide text-fuchsia-700">{label}</p>
      <p className={`mt-1 text-xl font-black ${texte === "-" ? "text-slate-300" : "text-slate-900"}`}>{texte}</p>
    </div>
  );
}

// Carte d'affichage du flux complet d'un code de dispatch (PL, PD, TO
// d'origine de la matiere, entree stock du produit fini, sortie/proforma si
// deja livre) - partagee entre le Rapport "Flux par Code", la page PL
// (Historique programme) et la page PD (Historique Programme Dispatcher),
// pour ne jamais desynchroniser 3 affichages du meme calcul.
export function classeStatut(statut: CodeFluxStatut | "Pas commence" | "En cours" | "Termine") {
  if (statut === "Termine") return "bg-emerald-100 text-emerald-800";
  if (statut === "Termine manuel") return "bg-violet-100 text-violet-800";
  if (statut === "En cours") return "bg-amber-100 text-amber-800";
  return "bg-slate-200 text-slate-600";
}

export function formaterNombre(valeur: number) {
  return (Math.round(valeur * 100) / 100).toLocaleString("fr-FR", { maximumFractionDigits: 2 });
}

export function Repere({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-indigo-100 bg-indigo-50 p-4 print:break-inside-avoid">
      <p className="text-sm font-black uppercase tracking-wide text-indigo-700">{label}</p>
      <div className="mt-2">{children}</div>
    </div>
  );
}
