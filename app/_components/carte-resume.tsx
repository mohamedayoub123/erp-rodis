// Une carte de resume : titre, grande valeur, detail.

export function Carte({
  titre,
  valeur,
  detail,
  ton,
}: {
  titre: string;
  valeur: string | number;
  detail?: string;
  ton: "neutre" | "rouge" | "vert" | "ambre";
}) {
  const couleur =
    ton === "rouge" ? "text-red-700" : ton === "vert" ? "text-emerald-700" : ton === "ambre" ? "text-amber-700" : "text-slate-950";
  return (
    <div className="rounded-[1.5rem] border border-slate-200 bg-white px-5 py-4 shadow-[0_12px_30px_rgba(15,23,42,0.06)]">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">{titre}</p>
      <p className={`mt-2 text-3xl font-bold ${couleur}`}>{valeur}</p>
      {detail ? <p className="mt-1 text-xs text-slate-500">{detail}</p> : null}
    </div>
  );
}
