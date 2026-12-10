"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { annulerDemandeAction, demanderAutorisationAction, repondreAutorisationAction } from "@/app/autorisations-actions";
import { attentionsDe, type Demande } from "@/lib/autorisations-regles";
import { sonnerDemande } from "./son-autorisation";

// Evenement envoye par un ecran qui vient d'etre bloque sans changer de page (choix du code vrac du Dashboard)
export const EVENEMENT_AUTORISATIONS = "autorisations:maj";

const INTERVALLE_MS = 20_000;

function heure(date: string | null) {
  if (!date) return "";
  return new Date(date).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

const BOUTON = "rounded-full px-4 py-2 text-xs font-bold transition disabled:opacity-50";

// Ecran plein qui s'ouvre quand l'admin appuie sur la notification de son telephone : la demande, ce qu'il faut savoir (les "Attention"),
// puis deux gros boutons en bas. Il ne repond jamais tout seul : rien n'est autorise sans un appui sur Autoriser.
function EcranDemande({
  demande,
  chargee,
  enCours,
  erreur,
  onRepondre,
  onFermer,
}: {
  demande: Demande | undefined;
  chargee: boolean;
  enCours: boolean;
  erreur: string | null;
  onRepondre: (accepter: boolean) => void;
  onFermer: () => void;
}) {
  const enAttente = demande?.statut === "demandee";
  return (
    <div role="dialog" aria-modal="true" aria-label="Demande d'autorisation" className="no-print fixed inset-0 z-[100] flex flex-col bg-white">
      <header className="bg-amber-500 px-5 py-4 text-white">
        <p className="text-xs font-bold uppercase tracking-wide">Demande d&apos;autorisation</p>
        {demande ? (
          <p className="mt-1 text-xl font-black">
            {demande.demandeur} <span className="text-sm font-semibold opacity-90">- {heure(demande.demande_le)}</span>
          </p>
        ) : null}
      </header>

      <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-5 py-5">
        {!chargee ? (
          <p className="text-base font-semibold text-slate-500">Chargement de la demande...</p>
        ) : !demande ? (
          <p className="text-base font-bold text-slate-800">Cette demande n&apos;est plus en attente : elle a déjà été traitée ou annulée.</p>
        ) : !enAttente ? (
          <p className="text-base font-bold text-slate-800">
            Cette demande a déjà été traitée{demande.decide_par ? ` par ${demande.decide_par}` : ""}.
          </p>
        ) : (
          <>
            <p className="text-2xl font-black leading-tight text-slate-900">{demande.resume}</p>
            <p className="text-sm text-slate-600">{demande.message}</p>
            {demande.motif ? <p className="rounded-2xl bg-slate-100 px-4 py-3 text-sm font-semibold text-slate-800">Son explication : {demande.motif}</p> : null}
            {attentionsDe(demande.types).map((attention) => (
              <p key={attention} className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-bold text-red-700">
                Attention : {attention}
              </p>
            ))}
          </>
        )}
      </div>

      {erreur ? <p className="bg-red-50 px-5 py-2 text-sm font-semibold text-red-700">{erreur}</p> : null}

      <footer className="grid grid-cols-2 gap-3 border-t border-slate-200 bg-white px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4">
        {enAttente ? (
          <>
            <button
              type="button"
              disabled={enCours}
              onClick={() => onRepondre(false)}
              className="h-16 rounded-2xl border-2 border-red-300 bg-white text-lg font-black text-red-700 transition active:bg-red-50 disabled:opacity-50"
            >
              Refuser
            </button>
            <button
              type="button"
              disabled={enCours}
              onClick={() => onRepondre(true)}
              className="h-16 rounded-2xl bg-emerald-600 text-lg font-black text-white transition active:bg-emerald-700 disabled:opacity-50"
            >
              Autoriser
            </button>
            <button type="button" disabled={enCours} onClick={onFermer} className="col-span-2 py-2 text-sm font-semibold text-slate-500">
              Plus tard
            </button>
          </>
        ) : (
          <button type="button" onClick={onFermer} className="col-span-2 h-14 rounded-2xl bg-slate-900 text-base font-bold text-white">
            Fermer
          </button>
        )}
      </footer>
    </div>
  );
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
  const [chargee, setChargee] = useState(false);
  // Demande ouverte en ecran plein (clic sur la notification du telephone : adresse "?demande=12" ou message du service worker)
  const [ouverte, setOuverte] = useState<number | null>(null);
  const ouverteRef = useRef<number | null>(null);
  // Un seul appui compte : un double appui rapide sur Autoriser / Refuser n'envoie qu'une reponse
  const reponseEnCours = useRef(false);
  const numeroDansLAdresse = Number(parametres.get("demande"));
  const demandeDansLAdresse = role === "decideur" && Number.isInteger(numeroDansLAdresse) && numeroDansLAdresse > 0 ? numeroDansLAdresse : null;

  const charger = useCallback(async () => {
    try {
      const reponse = await fetch("/api/autorisations", { cache: "no-store" });
      if (!reponse.ok) return;
      const recues = ((await reponse.json()) as { demandes?: Demande[] }).demandes ?? [];
      // Quelque chose de nouveau (demande, reponse, blocage) : le panneau se rouvre
      const nouveau = recues.some((d) => !dejaVues.current.has(`${d.id}:${d.statut}`));
      const nouvelles = recues.filter((d) => d.statut === "demandee" && !dejaVues.current.has(`${d.id}:${d.statut}`));
      if (role === "decideur" && nouvelles.length > 0) {
        sonnerDemande();
        if (ouverteRef.current === null && window.matchMedia("(max-width: 767px)").matches) {
          setOuverte(nouvelles.reduce((a, b) => (b.id > a.id ? b : a)).id);
        }
      }
      for (const d of recues) dejaVues.current.add(`${d.id}:${d.statut}`);
      setDemandes(recues);
      setChargee(true);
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
    ouverteRef.current = ouverte;
  }, [ouverte]);

  useEffect(() => {
    if (demandeDansLAdresse === null) return;
    const minuteur = window.setTimeout(() => setOuverte(demandeDansLAdresse), 0);
    return () => window.clearTimeout(minuteur);
  }, [demandeDansLAdresse]);

  // Le service worker previent quand une notification arrive (la liste se relit tout de suite et l'admin entend le son) ou quand on appuie
  // dessus alors que l'ERP est deja ouvert (la demande s'ouvre en ecran plein, sans changer la page en cours)
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const surMessage = (evenement: MessageEvent) => {
      const type = evenement.data?.type;
      if (type === "autorisations:ouvrir" && role === "decideur") {
        const numero = Number(evenement.data.id);
        if (Number.isInteger(numero) && numero > 0) setOuverte(numero);
        charger();
        return;
      }
      if (type !== "autorisations:maj") return;
      if (evenement.data.son && role === "decideur") sonnerDemande();
      charger();
    };
    navigator.serviceWorker.addEventListener("message", surMessage);
    return () => navigator.serviceWorker.removeEventListener("message", surMessage);
  }, [role, charger]);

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

  function fermerEcran() {
    setOuverte(null);
    if (parametres.get("demande")) {
      const reste = new URLSearchParams(parametres.toString());
      reste.delete("demande");
      const suite = reste.toString();
      router.replace(suite ? `${pathname}?${suite}` : pathname);
    }
  }

  function repondreDepuisEcran(id: number, accepter: boolean) {
    if (reponseEnCours.current) return;
    reponseEnCours.current = true;
    setErreur(null);
    demarrer(async () => {
      try {
        const reponse = await repondreAutorisationAction(id, accepter);
        if (reponse.ok) fermerEcran();
        else setErreur(reponse.message);
      } catch {
        setErreur("Impossible (session fermee ?). Recharge la page.");
      } finally {
        reponseEnCours.current = false;
      }
      await charger();
    });
  }

  function ouvrirLaSaisie(url: string) {
    setReplie(true);
    router.push(url);
    router.refresh();
  }

  const ecran =
    ouverte !== null && role === "decideur" ? (
      <EcranDemande
        demande={demandes.find((d) => d.id === ouverte)}
        chargee={chargee}
        enCours={enCours}
        erreur={erreur}
        onRepondre={(accepter) => repondreDepuisEcran(ouverte, accepter)}
        onFermer={fermerEcran}
      />
    ) : null;

  if (demandes.length === 0) return ecran;

  const titre =
    role === "decideur"
      ? `${demandes.length} demande${demandes.length > 1 ? "s" : ""} d'autorisation`
      : `Autorisations (${demandes.length})`;

  if (replie) {
    return (
      <>
        {ecran}
        <button
          type="button"
          onClick={() => setReplie(false)}
          className="no-print fixed bottom-24 right-3 z-[70] rounded-full bg-amber-500 px-5 py-3 text-sm font-bold text-white shadow-[0_12px_30px_rgba(15,23,42,0.25)] md:bottom-4"
        >
          {titre}
        </button>
      </>
    );
  }

  return (
    <>
    {ecran}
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
    </>
  );
}
