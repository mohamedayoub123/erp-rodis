"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { EVENEMENT_AUTORISATIONS } from "@/app/_components/panneau-autorisations";
import { estJourValide, type ChampDateListe } from "@/lib/commandes";
import { dateDispositionAction, dateListeAction } from "./actions";

// Date a ecrire sur une ligne de la liste. Une date pas finie n'efface pas celle deja enregistree.
//  * Sans "confirmer" (planification du chargement) : enregistree toute seule, peu apres la saisie et quand on quitte la case.
//  * Avec "confirmer" (disponibilite du camion) : rien n'est enregistre sans le bouton "Valider", car une date ecrite ne se change plus sans
//    l'autorisation d'un admin.
export function DateListe({
  cle,
  champ,
  valeur,
  libelle,
  confirmer = false,
  delai = 900,
}: {
  cle: string;
  // "disposition" : la date de mise a disposition, qui s'ecrit dans la Note du Tableau de commande
  champ: ChampDateListe | "disposition";
  valeur: string;
  libelle: string;
  confirmer?: boolean;
  // Temps sans frappe avant l'enregistrement automatique
  delai?: number;
}) {
  const saisie = useRef<HTMLInputElement>(null);
  const derniere = useRef(valeur);
  const attente = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [erreur, setErreur] = useState("");
  const [aValider, setAValider] = useState(false);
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

  // La date ecrite dans la case, si elle est finie et differente de celle enregistree (null sinon)
  function nouvelleDate() {
    const champDate = saisie.current;
    if (!champDate || champDate.validity.badInput) return null;
    const jour = champDate.value;
    return jour === derniere.current || (jour && !estJourValide(jour)) ? null : jour;
  }

  function enregistrer() {
    clearTimeout(attente.current);
    const jour = nouvelleDate();
    if (jour === null) return;

    const avant = derniere.current;
    derniere.current = jour;
    setErreur("");
    setAValider(false);
    setVientDEnregistrer(false);
    demarrer(async () => {
      try {
        const reponse: { ok: boolean; message: string; demande?: boolean } =
          champ === "disposition" ? await dateDispositionAction(cle, jour) : await dateListeAction(cle, champ, jour);
        if (reponse.ok) {
          setVientDEnregistrer(true);
          return;
        }
        derniere.current = avant;
        setErreur(reponse.message);
        setAValider(confirmer);
        // Bloquee : le panneau "Demander l'autorisation" se relit tout de suite
        if (reponse.demande) window.dispatchEvent(new Event(EVENEMENT_AUTORISATIONS));
      } catch {
        derniere.current = avant;
        setAValider(confirmer);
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
            if (confirmer) {
              setErreur("");
              setAValider(nouvelleDate() !== null);
              return;
            }
            clearTimeout(attente.current);
            attente.current = setTimeout(enregistrer, delai);
          }}
          onBlur={confirmer ? undefined : enregistrer}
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
      {aValider ? (
        <button
          type="button"
          onClick={enregistrer}
          disabled={enCours}
          className="mt-1 rounded-full bg-sky-700 px-3 py-1 text-xs font-black text-white hover:bg-sky-600 disabled:opacity-50"
        >
          Valider
        </button>
      ) : null}
      {erreur ? <span className="mt-1 max-w-[10rem] text-xs font-semibold text-red-700">{erreur}</span> : null}
    </span>
  );
}
