"use client";

import { useState } from "react";

// Bouton "Télécharger en Excel" de la page Équipements : le serveur fabrique le fichier avec les données du moment (voir excel/route.ts).
export function BoutonExcelMachines() {
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState("");

  async function telecharger() {
    setEnCours(true);
    setErreur("");
    try {
      const reponse = await fetch("/production/machines/excel", { cache: "no-store" });
      if (!reponse.ok) throw new Error(reponse.status === 403 ? "Accès refusé : reconnecte-toi." : "Le fichier n'a pas pu être préparé.");
      const nom = /filename="([^"]+)"/.exec(reponse.headers.get("Content-Disposition") ?? "")?.[1] ?? "Machines.xlsx";
      const adresse = URL.createObjectURL(await reponse.blob());
      const lien = document.createElement("a");
      lien.href = adresse;
      lien.download = nom;
      document.body.appendChild(lien);
      lien.click();
      lien.remove();
      setTimeout(() => URL.revokeObjectURL(adresse), 60_000);
    } catch (cause) {
      setErreur(cause instanceof Error ? cause.message : "Le fichier n'a pas pu être préparé.");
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
        className="inline-flex items-center gap-2 rounded-full bg-emerald-600 px-5 py-3 text-sm font-bold text-white shadow-md transition hover:bg-emerald-500 disabled:opacity-60"
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
          <rect x="2" y="2" width="20" height="20" rx="3" fill="#ffffff" />
          <path d="M7 7.5 10.6 12 7 16.5h2.1L11.6 13l2.5 3.5h2.1L12.6 12l3.6-4.5h-2.1l-2.5 3.4-2.5-3.4H7Z" fill="#1D6F42" />
        </svg>
        {enCours ? "Préparation de l'Excel…" : "Télécharger en Excel"}
      </button>
      {erreur ? <p className="text-sm font-semibold text-red-700">{erreur}</p> : null}
    </>
  );
}
