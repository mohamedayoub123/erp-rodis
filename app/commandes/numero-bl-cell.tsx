"use client";

import { useState, useTransition } from "react";
import { enregistrerNumeroBlAction } from "./actions-numero-bl";

// Numero de BL d'un camion, saisi directement dans la liste des commandes : enregistre quand on quitte la case (ou Entree), sans bouton.
export function NumeroBlCell({ commandeId, valeur, modifiable }: { commandeId: number; valeur: string; modifiable: boolean }) {
  const [texte, setTexte] = useState(valeur);
  const [enregistre, setEnregistre] = useState(valeur);
  const [erreur, setErreur] = useState("");
  const [vientDEnregistrer, setVientDEnregistrer] = useState(false);
  const [enCours, demarrer] = useTransition();

  if (!modifiable) {
    return <div className="whitespace-nowrap py-1 text-xs font-semibold text-slate-700">{valeur || "-"}</div>;
  }

  function enregistrer() {
    const nouveau = texte.trim();
    if (nouveau === enregistre) return;
    setErreur("");
    demarrer(async () => {
      const resultat = await enregistrerNumeroBlAction(commandeId, nouveau);
      if (resultat.ok) {
        setEnregistre(resultat.numeroBl);
        setTexte(resultat.numeroBl);
        setVientDEnregistrer(true);
      } else {
        setErreur(resultat.message);
      }
    });
  }

  return (
    <div className="flex items-center gap-1">
      <input
        value={texte}
        onChange={(event) => {
          setTexte(event.target.value);
          setVientDEnregistrer(false);
        }}
        onBlur={enregistrer}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
        maxLength={40}
        placeholder="N° BL"
        aria-label="Numéro de BL"
        autoComplete="off"
        className={`w-[120px] rounded-full border bg-white px-3 py-1 text-xs font-semibold text-slate-800 outline-none focus:border-sky-500 ${erreur ? "border-red-400" : "border-slate-200"}`}
      />
      <span className="w-4 text-xs font-black text-emerald-600" title={erreur || undefined}>
        {enCours ? "…" : erreur ? <span className="text-red-600">!</span> : vientDEnregistrer ? "✓" : ""}
      </span>
    </div>
  );
}
