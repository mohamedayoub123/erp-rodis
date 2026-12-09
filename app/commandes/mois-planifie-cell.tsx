"use client";

import { useState, useTransition } from "react";
import { libelleMois } from "@/lib/pdp-calcul";
import { changerMoisPlanifieAction } from "@/app/production/pdp/actions";

// Mois pour lequel la commande est planifiee dans le PDP (Production > PDP). Sauvegarde des le choix, sans bouton.
export function MoisPlanifieCell({
  commandeId,
  valeur,
  mois,
  modifiable,
}: {
  commandeId: number;
  valeur: string | null;
  mois: string[];
  modifiable: boolean;
}) {
  const [choisi, setChoisi] = useState(valeur ?? "");
  const [message, setMessage] = useState("");
  const [enCours, demarrer] = useTransition();

  if (!modifiable) {
    return <div className="whitespace-nowrap text-xs text-slate-600">{choisi ? libelleMois(choisi) : "-"}</div>;
  }

  // Un mois deja passe reste affiche tel quel
  const options = choisi && !mois.includes(choisi) ? [choisi, ...mois] : mois;

  function changer(nouveau: string) {
    const ancien = choisi;
    setChoisi(nouveau);
    setMessage("");
    demarrer(async () => {
      const resultat = await changerMoisPlanifieAction(commandeId, nouveau || null);
      if (!resultat.ok) {
        setChoisi(ancien);
        setMessage(resultat.message);
      }
    });
  }

  return (
    <div className="flex flex-col gap-0.5">
      <select
        value={choisi}
        disabled={enCours}
        onChange={(event) => changer(event.target.value)}
        className="w-[170px] rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 outline-none disabled:opacity-60"
      >
        <option value="">Pas de mois</option>
        {options.map((m) => (
          <option key={m} value={m}>
            {libelleMois(m)}
          </option>
        ))}
      </select>
      {message ? <span className="text-[10px] font-semibold text-red-600">{message}</span> : null}
    </div>
  );
}
