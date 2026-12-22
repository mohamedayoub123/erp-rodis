"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { monthLabel } from "@/lib/mois";

// Un clic ajoute ou enleve un mois ; le calcul prend quelques secondes, on le dit pendant l'attente.
export function FiltreMois({ disponibles, choisis }: { disponibles: string[]; choisis: string[] }) {
  const router = useRouter();
  const [enCours, demarrer] = useTransition();

  function aller(mois: string[]) {
    const recherche = [...mois].sort().map((m) => `months=${m}`).join("&");
    demarrer(() => router.push(`/production/rapport/cout-reel${recherche ? `?${recherche}` : ""}`));
  }

  const bouton = (actif: boolean) =>
    `rounded-2xl border px-4 py-2 text-sm font-semibold transition ${
      actif ? "border-slate-950 bg-slate-950 text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-sky-50"
    }`;

  return (
    <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
      <p className="mb-3 text-xs font-semibold uppercase tracking-[0.1em] text-slate-500">Mois</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={enCours} onClick={() => aller([])} className={bouton(choisis.length === 0)}>
          Tous les mois
        </button>
        {disponibles.map((mois) => {
          const actif = choisis.includes(mois);
          return (
            <button
              key={mois}
              type="button"
              disabled={enCours}
              aria-pressed={actif}
              onClick={() => aller(actif ? choisis.filter((m) => m !== mois) : [...choisis, mois])}
              className={bouton(actif)}
            >
              {monthLabel(mois)}
            </button>
          );
        })}
        {enCours ? <span className="text-sm text-slate-500">Calcul en cours...</span> : null}
      </div>
    </section>
  );
}
