"use client";

import { useState } from "react";
import type { LigneAffichee } from "@/lib/liste-clients-commandes";

// Bouton "Télécharger en Excel" : le fichier est fabriqué dans le navigateur à partir des lignes affichées (voir lib/classeur-liste-clients.ts).
export function BoutonExcelListe({ nomFichier, titre, editeLe, lignes }: { nomFichier: string; titre: string; editeLe: string; lignes: LigneAffichee[] }) {
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState("");

  async function telecharger() {
    setEnCours(true);
    setErreur("");
    try {
      const { construireClasseurListeClients } = await import("@/lib/classeur-liste-clients");
      const contenu = await construireClasseurListeClients(lignes, titre, editeLe).xlsx.writeBuffer();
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
      setErreur("Le fichier Excel n'a pas pu être préparé : recharge la page et réessaie.");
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
        className="no-print inline-flex items-center justify-center gap-3 rounded-full border-2 border-emerald-600 bg-white px-7 py-4 text-lg font-black text-emerald-700 shadow-md transition hover:bg-emerald-50 disabled:opacity-60"
      >
        <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true">
          <rect x="2" y="2" width="20" height="20" rx="3" fill="#1D6F42" />
          <path d="M7 7.5 10.6 12 7 16.5h2.1L11.6 13l2.5 3.5h2.1L12.6 12l3.6-4.5h-2.1l-2.5 3.4-2.5-3.4H7Z" fill="#ffffff" />
        </svg>
        {enCours ? "Préparation de l'Excel…" : "Télécharger en Excel"}
      </button>
      {erreur ? <p className="no-print text-sm font-semibold text-red-700">{erreur}</p> : null}
    </>
  );
}
