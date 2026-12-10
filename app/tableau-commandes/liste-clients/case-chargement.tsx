"use client";

import { useOptimistic, useState, useTransition } from "react";
import { chargementAujourdhuiAction } from "./actions";

// Case a cocher a cote du numero de proforma (visible seulement pour David et les admins) : cochee = le chargement de ce camion est AUJOURD'HUI. La ligne
// affiche alors "Chargement aujourd'hui", et le lendemain elle part toute seule de la liste (comme livree). On peut decocher le meme jour pour annuler.
export function CaseChargement({ cle, libelle, coche }: { cle: string; libelle: string; coche: boolean }) {
  const [affichee, setAffichee] = useOptimistic(coche);
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, demarrer] = useTransition();

  function changer(valeur: boolean) {
    setErreur(null);
    demarrer(async () => {
      setAffichee(valeur);
      try {
        const reponse = await chargementAujourdhuiAction(cle, valeur);
        if (!reponse.ok) setErreur(reponse.message);
      } catch {
        setErreur("Impossible (session fermee ?). Recharge la page.");
      }
    });
  }

  return (
    <span className="inline-flex flex-col items-start">
      <input
        type="checkbox"
        checked={affichee}
        disabled={enCours}
        onChange={(evenement) => changer(evenement.target.checked)}
        aria-label={`Chargement aujourd'hui : ${libelle}`}
        title="Chargement aujourd'hui (la ligne part de la liste demain)"
        className="h-6 w-6 cursor-pointer accent-slate-900 disabled:opacity-50"
      />
      {erreur ? <span className="mt-1 max-w-[14rem] text-xs font-semibold text-red-700">{erreur}</span> : null}
    </span>
  );
}
