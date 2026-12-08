// Une carte « titre + grand chiffre ».

export function Carte({ titre, valeur, detail, classes }: { titre: string; valeur: string; detail?: string; classes: string }) {
  return (
    <div className={`rounded-2xl border-l-4 px-4 py-3 shadow-sm ${classes}`}>
      <p className="text-[11px] font-semibold uppercase tracking-wide opacity-70">{titre}</p>
      <p className="mt-1 text-2xl font-black">{valeur}</p>
      {detail ? <p className="mt-0.5 text-xs font-medium opacity-70">{detail}</p> : null}
    </div>
  );
}
