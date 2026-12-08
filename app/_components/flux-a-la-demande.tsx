"use client";

import { useState, useTransition } from "react";
import { CodeFluxCard } from "@/app/_components/code-flux-card";
import type { ReponseFlux } from "@/lib/flux-des-codes";

// Bloc "Flux - matiere premiere et produit fini par code" (pages PL et PD) : replie par defaut, et son calcul (plusieurs secondes)
// ne se lance que quand on le deplie pour la premiere fois - la page du programme s'ouvre donc tout de suite.
export function FluxALaDemande({ nbCodes, chargerFlux }: { nbCodes: number; chargerFlux: () => Promise<ReponseFlux> }) {
  const [resultat, setResultat] = useState<Extract<ReponseFlux, { ok: true }> | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [chargement, demarrer] = useTransition();

  function charger() {
    if (resultat !== null || chargement) return;
    setErreur(null);
    demarrer(async () => {
      const reponse = await chargerFlux();
      if (reponse.ok) setResultat(reponse);
      else setErreur(reponse.message);
    });
  }

  return (
    <details
      onToggle={(event) => {
        if ((event.currentTarget as HTMLDetailsElement).open) charger();
      }}
      className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]"
    >
      <summary className="cursor-pointer px-6 py-4 text-sm font-bold text-slate-900">
        Flux - matiere premiere et produit fini par code
        <span className="ml-2 font-normal text-slate-500">
          ({nbCodes} code{nbCodes > 1 ? "s" : ""} - clique pour afficher)
        </span>
      </summary>
      <div className="space-y-3 border-t border-slate-100 px-6 py-4">
        {chargement ? <p className="text-sm text-slate-500">Chargement du flux...</p> : null}
        {erreur ? (
          <p className="text-sm font-semibold text-red-700">
            {erreur}{" "}
            <button type="button" onClick={charger} className="underline">
              Reessayer
            </button>
          </p>
        ) : null}
        {resultat !== null && resultat.flux.length === 0 ? <p className="text-sm text-slate-500">Aucun flux trouve pour ces codes.</p> : null}
        {resultat !== null && resultat.nonCalcules > 0 ? (
          <p className="text-xs text-slate-500">
            Flux calcule pour les {nbCodes - resultat.nonCalcules} premiers codes sur {nbCodes}. Pour un autre code, ouvre le Rapport
            &laquo;&nbsp;Flux par Code&nbsp;&raquo;.
          </p>
        ) : null}
        {resultat?.flux.map((element) => (
          <CodeFluxCard key={element.code} flux={element} />
        ))}
      </div>
    </details>
  );
}
