"use client";

import { useState, useTransition } from "react";
import { livrerClientListeAction } from "./actions";

// Bouton "Livrer" d'une ligne de la Liste des clients (visible seulement pour David et les admins). Deux appuis : "Livrer" puis "Oui, livre" (pour qu'un
// doigt qui glisse ne fasse pas partir un client). Le client part de la liste, sa commande reste dans le Tableau de commande.
// En mode "livres", le bouton "Remettre dans la liste" annule (un seul appui, sans danger).
export function BoutonLivrer({ cle, client, remettre = false }: { cle: string; client: string; remettre?: boolean }) {
  const [confirmer, setConfirmer] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, demarrer] = useTransition();

  function envoyer(livre: boolean) {
    setErreur(null);
    demarrer(async () => {
      try {
        const reponse = await livrerClientListeAction(cle, livre);
        if (!reponse.ok) setErreur(reponse.message);
        setConfirmer(false);
      } catch {
        setErreur("Impossible (session fermee ?). Recharge la page.");
        setConfirmer(false);
      }
    });
  }

  if (remettre) {
    return (
      <div className="flex flex-col items-start gap-1">
        <button
          type="button"
          disabled={enCours}
          onClick={() => envoyer(false)}
          aria-label={`Remettre ${client} dans la liste`}
          className="rounded-full border border-slate-400 bg-white px-4 py-1.5 text-sm font-bold text-slate-800 transition hover:bg-slate-100 disabled:opacity-50"
        >
          {enCours ? "..." : "Remettre dans la liste"}
        </button>
        {erreur ? <span className="max-w-[16rem] text-xs font-semibold text-red-700">{erreur}</span> : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-start gap-1">
      {confirmer ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={enCours}
            onClick={() => envoyer(true)}
            aria-label={`Confirmer : ${client} est livre`}
            className="rounded-full bg-slate-950 px-4 py-1.5 text-sm font-bold text-white transition hover:bg-slate-800 disabled:opacity-50"
          >
            {enCours ? "..." : "Oui, livré"}
          </button>
          <button
            type="button"
            disabled={enCours}
            onClick={() => setConfirmer(false)}
            className="rounded-full border border-slate-400 bg-white px-3 py-1.5 text-sm font-bold text-slate-800 transition hover:bg-slate-100 disabled:opacity-50"
          >
            Non
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            setErreur(null);
            setConfirmer(true);
          }}
          aria-label={`Livrer ${client}`}
          className="rounded-full border-2 border-slate-900 bg-white px-4 py-1.5 text-sm font-black text-slate-950 transition hover:bg-slate-900 hover:text-white"
        >
          Livrer
        </button>
      )}
      {erreur ? <span className="max-w-[16rem] text-xs font-semibold text-red-700">{erreur}</span> : null}
    </div>
  );
}
