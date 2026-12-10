"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { annulerDemandeAction, demanderAutorisationAction, repondreAutorisationAction } from "@/app/autorisations-actions";
import { attentionsDe, type Demande } from "@/lib/autorisations-regles";

// Evenement envoye par un ecran qui vient d'etre bloque sans changer de page (choix du code vrac du Dashboard)
export const EVENEMENT_AUTORISATIONS = "autorisations:maj";

const INTERVALLE_MS = 20_000;

function heure(date: string | null) {
  if (!date) return "";
  return new Date(date).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

const BOUTON = "rounded-full px-4 py-2 text-xs font-bold transition disabled:opacity-50";

// 3 petits bips quand une nouvelle demande arrive chez l'admin (ERP ouvert). Le navigateur peut refuser le son tant qu'on n'a pas touche
// la page : sans gravite, la notification du telephone (public/sw.js) sonne de toute facon.
function biper() {
  try {
    const Contexte = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Contexte) return;
    const contexte = new Contexte();
    [880, 660, 880].forEach((frequence, rang) => {
      const oscillateur = contexte.createOscillator();
      const volume = contexte.createGain();
      const debut = contexte.currentTime + rang * 0.25;
      oscillateur.frequency.value = frequence;
      volume.gain.setValueAtTime(0.25, debut);
      volume.gain.exponentialRampToValueAtTime(0.001, debut + 0.2);
      oscillateur.connect(volume).connect(contexte.destination);
      oscillateur.start(debut);
      oscillateur.stop(debut + 0.22);
    });
    window.setTimeout(() => void contexte.close(), 1500);
  } catch {
    // Pas de son possible ici
  }
}

// Panneau en bas de l'ecran, sur toutes les pages :
//  * celui qui est bloque : "Demander l'autorisation", puis la reponse ;
//  * l'admin : les demandes en attente, avec Autoriser / Refuser.
export function PanneauAutorisations({ role }: { role: "decideur" | "demandeur" }) {
  const router = useRouter();
  const pathname = usePathname();
  const parametres = useSearchParams();
  const adresse = `${pathname}?${parametres.toString()}`;
  const [demandes, setDemandes] = useState<Demande[]>([]);
  const [replie, setReplie] = useState(false);
  const [motifs, setMotifs] = useState<Record<number, string>>({});
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, demarrer] = useTransition();
  const dejaVues = useRef(new Set<string>());

  const charger = useCallback(async () => {
    try {
      const reponse = await fetch("/api/autorisations", { cache: "no-store" });
      if (!reponse.ok) return;
      const recues = ((await reponse.json()) as { demandes?: Demande[] }).demandes ?? [];
      // Quelque chose de nouveau (demande, reponse, blocage) : le panneau se rouvre
      const nouveau = recues.some((d) => !dejaVues.current.has(`${d.id}:${d.statut}`));
      if (role === "decideur" && recues.some((d) => d.statut === "demandee" && !dejaVues.current.has(`${d.id}:${d.statut}`))) biper();
      for (const d of recues) dejaVues.current.add(`${d.id}:${d.statut}`);
      setDemandes(recues);
      if (nouveau) setReplie(false);
    } catch {
      // Reseau coupe : on reessaiera au prochain tour
    }
  }, [role]);

  useEffect(() => {
    const minuteur = window.setTimeout(charger, 0);
    return () => window.clearTimeout(minuteur);
  }, [adresse, charger]);

  useEffect(() => {
    const apresEnvoi: number[] = [];
    const siVisible = () => {
      if (document.visibilityState === "visible") charger();
    };
    // Apres un Enregistrer, le refus peut revenir sur la meme adresse : on relit un peu apres
    const surEnvoi = () => {
      if (role !== "demandeur") return;
      apresEnvoi.push(window.setTimeout(charger, 2500), window.setTimeout(charger, 7000));
    };
    const intervalle = window.setInterval(siVisible, INTERVALLE_MS);
    window.addEventListener("focus", siVisible);
    window.addEventListener(EVENEMENT_AUTORISATIONS, siVisible);
    document.addEventListener("visibilitychange", siVisible);
    document.addEventListener("submit", surEnvoi, true);
    return () => {
      window.clearInterval(intervalle);
      for (const minuteur of apresEnvoi) window.clearTimeout(minuteur);
      window.removeEventListener("focus", siVisible);
      window.removeEventListener(EVENEMENT_AUTORISATIONS, siVisible);
      document.removeEventListener("visibilitychange", siVisible);
      document.removeEventListener("submit", surEnvoi, true);
    };
  }, [role, charger]);

  function agir(action: () => Promise<{ ok: boolean; message: string }>) {
    setErreur(null);
    demarrer(async () => {
      try {
        const reponse = await action();
        if (!reponse.ok) setErreur(reponse.message);
      } catch {
        setErreur("Impossible (session fermee ?). Recharge la page.");
      }
      await charger();
    });
  }

  function ouvrirLaSaisie(url: string) {
    setReplie(true);
    router.push(url);
    router.refresh();
  }

  if (demandes.length === 0) return null;

  const titre =
    role === "decideur"
      ? `${demandes.length} demande${demandes.length > 1 ? "s" : ""} d'autorisation`
      : `Autorisations (${demandes.length})`;

  if (replie) {
    return (
      <button
        type="button"
        onClick={() => setReplie(false)}
        className="no-print fixed bottom-24 right-3 z-[70] rounded-full bg-amber-500 px-5 py-3 text-sm font-bold text-white shadow-[0_12px_30px_rgba(15,23,42,0.25)] md:bottom-4"
      >
        {titre}
      </button>
    );
  }

  return (
    <section
      aria-label="Autorisations"
      className="no-print fixed bottom-24 left-3 right-3 z-[70] flex max-h-[60vh] flex-col overflow-hidden rounded-[1.5rem] border-2 border-amber-400 bg-white shadow-[0_22px_60px_rgba(15,23,42,0.3)] md:bottom-4 md:left-auto md:w-[27rem]"
    >
      <header className="flex items-center justify-between gap-3 bg-amber-50 px-4 py-3">
        <p className="text-sm font-black text-amber-900">{titre}</p>
        <button type="button" onClick={() => setReplie(true)} className="rounded-full px-3 py-1 text-xs font-bold text-amber-900 hover:bg-amber-100">
          Reduire
        </button>
      </header>

      {erreur ? <p className="bg-red-50 px-4 py-2 text-xs font-semibold text-red-700">{erreur}</p> : null}

      <ul className="flex flex-col divide-y divide-slate-100 overflow-y-auto">
        {demandes.map((demande) => (
          <li key={demande.id} className="flex flex-col gap-2 px-4 py-3 text-sm text-slate-800">
            {role === "decideur" ? (
              <p className="text-xs font-semibold text-slate-500">
                {demande.demandeur} - {heure(demande.demande_le)}
              </p>
            ) : demande.statut === "demandee" ? (
              <p className="text-xs font-bold text-amber-700">Demande envoyee : attends la reponse.</p>
            ) : demande.statut === "autorisee" ? (
              <p className="text-xs font-bold text-emerald-700">
                Autorise par {demande.decide_par} : refais ta saisie et enregistre (une seule fois).
              </p>
            ) : demande.statut === "refusee" ? (
              <p className="text-xs font-bold text-red-700">Refuse par {demande.decide_par}.</p>
            ) : (
              <p className="text-xs font-bold text-red-700">Bloque : tu peux demander l&apos;autorisation.</p>
            )}

            <p className="font-bold text-slate-900">{demande.resume}</p>
            <p className="text-xs text-slate-600">{demande.message}</p>

            {role === "decideur" ? (
              <>
                {demande.motif ? <p className="text-xs font-semibold text-slate-800">Son explication : {demande.motif}</p> : null}
                {attentionsDe(demande.types).map((attention) => (
                  <p key={attention} className="rounded-xl bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700">
                    Attention : {attention}
                  </p>
                ))}
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={enCours}
                    onClick={() => agir(() => repondreAutorisationAction(demande.id, true))}
                    className={`${BOUTON} bg-emerald-600 text-white hover:bg-emerald-700`}
                  >
                    Autoriser
                  </button>
                  <button
                    type="button"
                    disabled={enCours}
                    onClick={() => agir(() => repondreAutorisationAction(demande.id, false))}
                    className={`${BOUTON} border border-red-200 bg-white text-red-700 hover:bg-red-50`}
                  >
                    Refuser
                  </button>
                </div>
              </>
            ) : (
              <>
                {demande.statut === "bloquee" || demande.statut === "refusee" ? (
                  <input
                    type="text"
                    value={motifs[demande.id] ?? ""}
                    onChange={(evenement) => setMotifs((avant) => ({ ...avant, [demande.id]: evenement.target.value }))}
                    placeholder="Pourquoi ? (pas obligatoire)"
                    maxLength={300}
                    className="rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-amber-500"
                  />
                ) : null}
                <div className="flex flex-wrap gap-2">
                  {demande.statut === "bloquee" || demande.statut === "refusee" ? (
                    <button
                      type="button"
                      disabled={enCours}
                      onClick={() => agir(() => demanderAutorisationAction(demande.id, motifs[demande.id] ?? ""))}
                      className={`${BOUTON} bg-amber-500 text-white hover:bg-amber-600`}
                    >
                      {demande.statut === "refusee" ? "Redemander" : "Demander l'autorisation"}
                    </button>
                  ) : null}
                  {demande.statut === "autorisee" && demande.url ? (
                    <button
                      type="button"
                      onClick={() => ouvrirLaSaisie(demande.url as string)}
                      className={`${BOUTON} bg-emerald-600 text-white hover:bg-emerald-700`}
                    >
                      Ouvrir la saisie
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={enCours}
                    onClick={() => agir(() => annulerDemandeAction(demande.id))}
                    className={`${BOUTON} border border-slate-200 bg-white text-slate-600 hover:bg-slate-50`}
                  >
                    {demande.statut === "demandee" ? "Annuler la demande" : "Fermer"}
                  </button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
