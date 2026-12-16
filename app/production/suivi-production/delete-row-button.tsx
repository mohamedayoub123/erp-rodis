"use client";

import { useState, useTransition } from "react";
import { deleteSuiviProductionRowAction } from "./actions-suppression";

export function DeleteRowButton({
  fabricationId,
  conditionnementId,
  emballageId,
  rapportId,
  ligneId,
  code,
  libelle = "Supprimer",
  marqueurs,
  avertissement,
}: {
  // texte du bouton, quand une ligne en a deux
  libelle?: string;
  // voir deleteSuiviProductionRowAction ; absent = tous
  marqueurs?: string[];
  avertissement?: string;
  fabricationId?: number | null;
  conditionnementId?: number | null;
  emballageId?: number | null;
  rapportId?: number | null;
  ligneId: number;
  code: string;
}) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState("");

  function handleClick() {
    const question = libelle === "Supprimer" ? "Supprimer cette ligne ?" : `${libelle} (code ${code}) ?`;
    if (!window.confirm(avertissement ? `${question}\n\n${avertissement}` : question)) return;
    setError("");
    startTransition(async () => {
      try {
        const resultat = await deleteSuiviProductionRowAction({
          fabricationId,
          conditionnementId,
          emballageId,
          rapportId,
          ligneId,
          code,
          marqueurs,
        });
        // Refus normal (ex : vrac mis en recuperation deja repris ailleurs) : renvoye avec son texte, un throw le perdrait en production
        if (resultat?.error) setError(resultat.error);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Erreur pendant la suppression.");
      }
    });
  }

  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        onClick={handleClick}
        disabled={isPending}
        className="rounded-xl border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 transition hover:bg-red-50 disabled:opacity-60"
      >
        {isPending ? "..." : libelle}
      </button>
      {error ? <span className="text-xs font-semibold text-red-700">{error}</span> : null}
    </div>
  );
}
