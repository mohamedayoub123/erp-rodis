"use client";

import { useState } from "react";

// Bouton PDF, deux facons de faire :
//  * par defaut : ouvre la fenetre d'impression du navigateur, ou il suffit de choisir "Enregistrer au format PDF" comme
//    imprimante (le PDF reprend la page telle qu'elle est a l'ecran, texte selectionnable, en couleurs). Le titre de la page
//    devient le nom de fichier propose par le navigateur ;
//  * avec "miseEnPage" (la page a sa propre mise en page PDF) : le fichier est telecharge directement, en A4 vertical, sans
//    fenetre d'impression - le resultat ne depend pas des reglages d'imprimante du poste.
export function BoutonExportPdf({
  nomFichier,
  label = "Exporter en PDF",
  miseEnPage,
}: {
  nomFichier: string;
  label?: string;
  // Selecteurs CSS du bloc qui contient la mise en page, et de chacune de ses pages
  miseEnPage?: { bloc: string; page: string };
}) {
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  function imprimer() {
    const titreAvant = document.title;
    document.title = nomFichier;
    // Les reglages d'impression des tableaux de l'ERP (globals.css) abimeraient une mise en page PDF a part
    if (!miseEnPage) document.documentElement.setAttribute("data-print-mode", "pdf");

    function nettoyer() {
      document.documentElement.removeAttribute("data-print-mode");
      document.title = titreAvant;
      window.removeEventListener("afterprint", nettoyer);
    }
    window.addEventListener("afterprint", nettoyer);
    window.print();
  }

  async function telecharger(selecteurs: { bloc: string; page: string }) {
    setEnCours(true);
    setErreur(null);
    try {
      const bloc = document.querySelector<HTMLElement>(selecteurs.bloc);
      if (!bloc) throw new Error("Mise en page PDF absente");
      const { pdfDesPages } = await import("@/lib/pdf-depuis-page");
      const adresse = URL.createObjectURL(await pdfDesPages(bloc, selecteurs.page));
      const lien = document.createElement("a");
      lien.href = adresse;
      lien.download = `${nomFichier}.pdf`;
      document.body.appendChild(lien);
      lien.click();
      lien.remove();
      setTimeout(() => URL.revokeObjectURL(adresse), 60_000);
    } catch (cause) {
      // Navigateur qui ne sait pas fabriquer le fichier : on revient a la fenetre d'impression
      console.error("PDF direct impossible :", cause);
      setErreur("Téléchargement direct impossible ici : choisis « Enregistrer au format PDF » et « Portrait ».");
      imprimer();
    } finally {
      setEnCours(false);
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={enCours}
        onClick={() => (miseEnPage ? telecharger(miseEnPage) : imprimer())}
        className="no-print inline-flex items-center justify-center gap-3 rounded-full bg-emerald-600 px-7 py-4 text-lg font-black text-white shadow-md transition hover:bg-emerald-500 disabled:opacity-60"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-6 w-6"
          aria-hidden="true"
        >
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
          <path d="M14 3v5h5" />
          <path d="M12 11v6" />
          <path d="m9.5 14.5 2.5 2.5 2.5-2.5" />
        </svg>
        {enCours ? "Préparation du PDF…" : label}
      </button>
      {erreur ? <p className="no-print text-sm font-semibold text-red-700">{erreur}</p> : null}
    </>
  );
}
