// Entete commune aux ecrans « une zone » et « toutes les zones » : dates, PL, remarques, nombre de programmes par
// chaine, et le rappel des lignes restees sans code.
import { formatDate } from "@/app/production/suivi/calcul";

export function ResumeProgrammes({
  dates,
  plCodes,
  remarques,
  programmesByChaine,
}: {
  dates: string[];
  plCodes: string[];
  remarques: string[];
  programmesByChaine: [string, number][];
}) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm font-semibold text-slate-600">
      {dates.length > 0 ? (
        <span>
          Date{dates.length > 1 ? "s" : ""} : {dates.map((date) => formatDate(date)).join(", ")}
        </span>
      ) : null}
      {plCodes.length > 0 ? <span>PL : {plCodes.join(", ")}</span> : null}
      {remarques.length > 0 ? <span>Remarque : {remarques.join(", ")}</span> : null}
      {programmesByChaine.map(([chaine, count]) => (
        <span key={chaine}>
          {chaine} : {count} programme{count > 1 ? "s" : ""}
        </span>
      ))}
    </div>
  );
}

export function AlerteSansCode({ lignes }: { lignes: { code: string | null }[] }) {
  const missingCodeCount = lignes.filter((row) => !row.code || !row.code.trim()).length;
  if (missingCodeCount === 0) return null;

  return (
    <section className="no-print rounded-[1.75rem] border border-red-200 bg-red-50 px-5 py-4 text-sm font-semibold text-red-800">
      {missingCodeCount} ligne{missingCodeCount > 1 ? "s" : ""} sans code (surlignee
      {missingCodeCount > 1 ? "s" : ""} en rouge ci-dessous) - le systeme n&apos;a jamais vu de
      code pour cette famille de produit, tape le 1er code toi-meme dans la case CODE.
    </section>
  );
}
