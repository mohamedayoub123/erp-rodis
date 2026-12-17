"use client";

import { useOptimistic, useState, useTransition } from "react";
import type { CaseListe as ChampCase } from "@/lib/commandes";
import { caseListeAction } from "./actions";
import { SigneCamion, SigneDeclaration } from "./signes";

// Case "Camion" ou "Declaration" d'un camion (memes droits que le bouton Livrer) : la case, et a cote le resultat (OK / NOK, ou signe vert / croix rouge).
export function CaseListe({ cle, champ, coche, libelle }: { cle: string; champ: ChampCase; coche: boolean; libelle: string }) {
  const [affichee, setAffichee] = useOptimistic(coche);
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, demarrer] = useTransition();
  const Signe = champ === "camionOk" ? SigneCamion : SigneDeclaration;

  function changer(valeur: boolean) {
    setErreur(null);
    demarrer(async () => {
      setAffichee(valeur);
      try {
        const reponse = await caseListeAction(cle, champ, valeur);
        if (!reponse.ok) setErreur(reponse.message);
      } catch {
        setErreur("Impossible (session fermee ?). Recharge la page.");
      }
    });
  }

  return (
    <span className="inline-flex flex-col items-start sm:items-center">
      <label className="inline-flex cursor-pointer items-center gap-2 sm:flex-col sm:gap-0.5">
        <input
          type="checkbox"
          checked={affichee}
          disabled={enCours}
          onChange={(evenement) => changer(evenement.target.checked)}
          aria-label={libelle}
          className="h-6 w-6 cursor-pointer accent-slate-900 disabled:opacity-50"
        />
        <span className="inline-block w-9 text-base sm:w-auto sm:text-sm">
          <Signe ok={affichee} />
        </span>
      </label>
      {erreur ? <span className="mt-1 max-w-[10rem] text-left text-xs font-semibold text-red-700">{erreur}</span> : null}
    </span>
  );
}
