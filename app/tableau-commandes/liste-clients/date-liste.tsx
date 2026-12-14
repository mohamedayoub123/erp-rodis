"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { estJourValide, type ChampDateListe } from "@/lib/commandes";
import { dateListeAction } from "./actions";

// Date a ecrire sur une ligne de la liste (planification du chargement, disponibilite du camion) : enregistree toute seule, sans bouton, peu apres
// la saisie et quand on quitte la case. Une date pas finie n'efface pas celle deja enregistree.
export function DateListe({ cle, champ, valeur, libelle }: { cle: string; champ: ChampDateListe; valeur: string; libelle: string }) {
  const saisie = useRef<HTMLInputElement>(null);
  const derniere = useRef(valeur);
  const attente = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [erreur, setErreur] = useState("");
  const [vientDEnregistrer, setVientDEnregistrer] = useState(false);
  const [enCours, demarrer] = useTransition();

  // La liste est relue (Actualiser, date ecrite par quelqu'un d'autre) : reprendre la date, sauf pendant qu'on ecrit dans la case
  useEffect(() => {
    if (saisie.current && document.activeElement !== saisie.current) {
      saisie.current.value = valeur;
      derniere.current = valeur;
    }
  }, [valeur]);

  useEffect(() => () => clearTimeout(attente.current), []);

  function enregistrer() {
    clearTimeout(attente.current);
    const champDate = saisie.current;
    if (!champDate || champDate.validity.badInput) return;
    const jour = champDate.value;
    if (jour === derniere.current || (jour && !estJourValide(jour))) return;

    const avant = derniere.current;
    derniere.current = jour;
    setErreur("");
    setVientDEnregistrer(false);
    demarrer(async () => {
      try {
        const reponse = await dateListeAction(cle, champ, jour);
        if (reponse.ok) {
          setVientDEnregistrer(true);
          return;
        }
        derniere.current = avant;
        setErreur(reponse.message);
      } catch {
        derniere.current = avant;
        setErreur("Pas enregistré (session fermée ?). Recharge la page.");
      }
    });
  }

  return (
    <span className="inline-flex flex-col items-start">
      <span className="inline-flex items-center gap-1">
        <input
          ref={saisie}
          type="date"
          min="2020-01-01"
          max="2099-12-31"
          defaultValue={valeur}
          onChange={() => {
            setVientDEnregistrer(false);
            clearTimeout(attente.current);
            attente.current = setTimeout(enregistrer, 900);
          }}
          onBlur={enregistrer}
          onKeyDown={(evenement) => {
            if (evenement.key === "Enter") enregistrer();
          }}
          aria-label={libelle}
          className={`w-[8rem] rounded-lg border bg-white px-2 py-1.5 text-sm font-bold tabular-nums text-slate-900 outline-none focus:border-sky-600 ${erreur ? "border-red-500" : "border-slate-400"}`}
        />
        <span className="w-3 text-sm font-black text-emerald-700" aria-live="polite">
          {enCours ? "…" : erreur ? <span className="text-red-700">!</span> : vientDEnregistrer ? "✓" : ""}
        </span>
      </span>
      {erreur ? <span className="mt-1 max-w-[10rem] text-xs font-semibold text-red-700">{erreur}</span> : null}
    </span>
  );
}
