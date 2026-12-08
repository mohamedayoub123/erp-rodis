"use client";

// "Telecharger en Excel" : tout le rapport dans un seul classeur, un onglet par tableau (lib/classeur-cout-production.ts).

import { useState } from "react";
import type { DonneesCoutProduction } from "@/lib/classeur-cout-production";

export function BoutonExcelRapport({ rapport, nomFichier }: { rapport: DonneesCoutProduction; nomFichier: string }) {
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState(false);

  async function telecharger() {
    setEnCours(true);
    setErreur(false);
    try {
      // Bibliotheque lourde : chargee seulement au clic
      const { construireClasseurCoutProduction } = await import("@/lib/classeur-cout-production");
      const contenu = await construireClasseurCoutProduction(rapport).xlsx.writeBuffer();
      const adresse = URL.createObjectURL(new Blob([contenu], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const lien = document.createElement("a");
      lien.href = adresse;
      lien.download = `${nomFichier}.xlsx`;
      document.body.appendChild(lien);
      lien.click();
      lien.remove();
      setTimeout(() => URL.revokeObjectURL(adresse), 60_000);
    } catch (cause) {
      console.error("Excel impossible :", cause);
      setErreur(true);
    } finally {
      setEnCours(false);
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={enCours}
        onClick={telecharger}
        className="inline-flex items-center justify-center gap-3 rounded-full border-2 border-emerald-600 bg-white px-7 py-3.5 text-lg font-black text-emerald-700 shadow-md transition hover:bg-emerald-50 disabled:opacity-60"
      >
        {enCours ? "Préparation de l'Excel…" : "Télécharger en Excel"}
      </button>
      {erreur ? <p className="text-sm font-semibold text-red-700">L&apos;Excel n&apos;a pas pu être fait : recharge la page et réessaie.</p> : null}
    </>
  );
}
