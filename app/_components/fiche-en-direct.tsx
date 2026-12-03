"use client";

import { useEffect, useRef, useState } from "react";
import { effacerBrouillon, nomsDesChamps, photographier, restaurer } from "./brouillon-formulaire";
import { ouvrirTransportSupabase } from "./fiche-en-direct-transport";
import {
  VersionsChamps,
  estPlusAncien,
  memesValeurs,
  type Champs,
  type Message,
  type OptionsTransport,
  type Presence,
  type Statut,
  type Transport,
} from "./fiche-en-direct-moteur";

// FICHE EN DIRECT : quand plusieurs personnes ouvrent la MEME fiche (meme ligne, meme code), ce que l'une remplit apparait tout de suite chez
// les autres, et inversement - sans appuyer sur Save. A placer comme element du <form> (comme BrouillonFormulaire) :
//   <FicheEnDirect {...configFicheDirect(...)} cleBrouillon="..." />
//
//  * Rien n'est enregistre dans la base : seuls les champs du formulaire passent d'un ecran a l'autre. L'enregistrement reste le Save habituel,
//    avec les valeurs que l'on voit.
//  * On reprend les champs comme le brouillon (brouillon-formulaire.tsx) : tout champ nomme, et les composants qui gardent leur valeur dans
//    leur etat (casiers, heures, noms, dates, arrets) la remettent par le meme evenement "brouillon-restaurer".
//  * Deux personnes changent le meme champ : le dernier changement gagne. Le champ ou l'on est en train d'ecrire n'est jamais ecrase.
//  * Celui qui ouvre la fiche apres les autres voit tout de suite ce qu'ils ont deja rempli (le plus ancien lui repond).
//  * Quelqu'un appuie sur Enregistrer : les autres sont prevenus pour ne pas enregistrer la meme fiche une 2e fois.
//  * Sans connexion au direct, la fiche marche exactement comme avant.

const DELAI_CHANGEMENT_MS = 120;
const INTERVALLE_FILET_MS = 1500;
const ATTENTE_REACT_MS = 500;
const FRAPPE_PROTEGEE_MS = 1500;
const SURLIGNAGE_MS = 2200;
// Apres MON Save : la fiche est soit quittee (redirection), soit remise a zero par React, soit remplie par le brouillon (erreur de saisie).
// Rien de ce qui change pendant ce temps n'est un travail a partager : on n'envoie RIEN, sinon une fiche videe par le Save effacerait celle des autres.
const SILENCE_APRES_ENVOI_MS = 10000;

type ChampDuFormulaire = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function identifiant(): string {
  return `${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
}

function majuscule(nom: string): string {
  return nom ? nom.charAt(0).toUpperCase() + nom.slice(1) : nom;
}

function ciblesDuChamp(formulaire: HTMLFormElement, nom: string): ChampDuFormulaire[] {
  return [
    ...formulaire.querySelectorAll<ChampDuFormulaire>(`[name="${CSS.escape(nom)}"], [data-brouillon-nom="${CSS.escape(nom)}"]`),
  ];
}

// "Carton fabriquer", "Casier 12"... : ce que la personne voit a cote du champ
function libelleDuChamp(champ: Element): string {
  const nom = champ.getAttribute("name") || champ.getAttribute("data-brouillon-nom") || "";
  if (nom === "casier" && champ instanceof HTMLInputElement) return `Casier ${champ.value}`;
  const aria = champ.getAttribute("aria-label");
  if (aria) return aria;
  const etiquette = champ.closest("label");
  if (etiquette) {
    const texte = [...etiquette.childNodes]
      .filter((noeud) => noeud.nodeType === Node.TEXT_NODE)
      .map((noeud) => (noeud.textContent ?? "").trim())
      .filter(Boolean)
      .join(" ");
    if (texte) return texte;
  }
  return nom.replace(/__/g, " ").replace(/_/g, " ");
}

function etatDuChamp(champ: ChampDuFormulaire): string {
  return champ instanceof HTMLInputElement && (champ.type === "checkbox" || champ.type === "radio")
    ? champ.checked
      ? "1"
      : "0"
    : champ.value;
}

function surligner(champ: ChampDuFormulaire) {
  if (champ instanceof HTMLInputElement && champ.type === "hidden") return;
  // Une case a cocher est cachee (casiers) : c'est son etiquette qu'on entoure
  const element: HTMLElement =
    champ instanceof HTMLInputElement && (champ.type === "checkbox" || champ.type === "radio") ? (champ.closest("label") ?? champ) : champ;
  element.style.outline = "3px solid #f59e0b";
  element.style.outlineOffset = "2px";
  window.setTimeout(() => {
    element.style.outline = "";
    element.style.outlineOffset = "";
  }, SURLIGNAGE_MS);
}

type Props = {
  url: string;
  cle: string;
  salle: string;
  utilisateur: string;
  // Meme cle que <BrouillonFormulaire cle="..."> de cette fiche : le brouillon est efface quand quelqu'un d'autre l'enregistre
  cleBrouillon?: string;
  // Pour les essais seulement : un autre transport que Supabase Realtime
  ouvrirTransport?: (options: OptionsTransport) => Promise<Transport>;
};

export function FicheEnDirect({ url, cle, salle, utilisateur, cleBrouillon, ouvrirTransport = ouvrirTransportSupabase }: Props) {
  const marqueur = useRef<HTMLSpanElement>(null);
  const [statut, setStatut] = useState<Statut>("connexion");
  const [autres, setAutres] = useState<Presence[]>([]);
  // Champ en cours de chacun des autres (identifiant -> libelle)
  const [focusDesAutres, setFocusDesAutres] = useState<Record<string, string | null>>({});
  const [derniere, setDerniere] = useState<{ utilisateur: string; libelle: string } | null>(null);
  const [enregistrePar, setEnregistrePar] = useState<string | null>(null);

  useEffect(() => {
    const trouve = marqueur.current?.closest("form");
    if (!trouve) return;
    const formulaire: HTMLFormElement = trouve;

    const moi: Presence = { id: identifiant(), utilisateur };
    const ouvertA = Date.now();
    const versions = new VersionsChamps(moi.id);
    // Derniere valeur connue de chaque champ (envoyee par moi ou recue) : sert a voir ce que JE viens de changer
    const dernier: Champs = photographier(formulaire);
    // Champs qu'on vient de remplir a la demande d'un autre : on attend que l'ecran les ait affiches avant de comparer
    const enAttente = new Map<string, { valeurs: string[]; jusqua: number }>();
    const derniereFrappe = new Map<string, number>();
    const presents = new Map<string, Presence>();

    let fini = false;
    let transport: Transport | null = null;
    let statutActuel: Statut = "connexion";
    let nbAutres = 0;
    let helloEnvoye = false;
    let premierEtatRecu = false;
    let focusActuel: string | null = null;
    // Jusqu'a quand je n'envoie plus rien (apres mon propre Save) ; 0 = pas de silence
    let silenceJusqua = 0;
    const minuteurs = new Set<number>();

    function apres(delai: number, action: () => void) {
      const minuteur = window.setTimeout(() => {
        minuteurs.delete(minuteur);
        if (!fini) action();
      }, delai);
      minuteurs.add(minuteur);
    }

    function envoyer(message: Message) {
      transport?.envoyer(message);
    }

    // --- ce que JE change : envoye aux autres -----------------------------------------------------------------------------------------
    function synchroniser() {
      if (fini) return;
      if (silenceJusqua > 0) {
        if (Date.now() < silenceJusqua) return;
        // Fin du silence : ce que la fiche montre maintenant devient la reference (rien n'est envoye), seuls les changements d'apres sont partages
        silenceJusqua = 0;
        const reference = photographier(formulaire);
        for (const nom of Object.keys(dernier)) delete dernier[nom];
        Object.assign(dernier, reference);
        enAttente.clear();
        return;
      }
      const courant = photographier(formulaire);
      const noms = new Set([...Object.keys(courant), ...Object.keys(dernier)]);
      for (const nom of noms) {
        const valeurs = courant[nom] ?? [];
        const attente = enAttente.get(nom);
        if (memesValeurs(valeurs, dernier[nom])) {
          if (attente && memesValeurs(valeurs, attente.valeurs)) enAttente.delete(nom);
          continue;
        }
        if (attente) {
          if (Date.now() < attente.jusqua) continue;
          // Le composant n'a pas pris la valeur recue (il l'a corrigee) : on garde la sienne, sans la renvoyer
          enAttente.delete(nom);
          dernier[nom] = valeurs;
          continue;
        }
        dernier[nom] = valeurs;
        derniereFrappe.set(nom, Date.now());
        const t = versions.local(nom);
        if (nbAutres > 0) envoyer({ type: "champ", de: moi.id, nom, valeurs, t });
      }
    }

    let attenteChangement: number | null = null;
    function surChangement() {
      if (attenteChangement !== null) window.clearTimeout(attenteChangement);
      attenteChangement = window.setTimeout(synchroniser, DELAI_CHANGEMENT_MS);
    }

    // --- ce que les AUTRES changent : remis dans mon formulaire ------------------------------------------------------------------------
    function frappeEnCours(nom: string): boolean {
      const quand = derniereFrappe.get(nom);
      if (quand === undefined || Date.now() - quand > FRAPPE_PROTEGEE_MS) return false;
      const actif = document.activeElement;
      return !!actif && ciblesDuChamp(formulaire, nom).includes(actif as ChampDuFormulaire);
    }

    function appliquer(champs: Champs, auteur: string | null) {
      const noms = Object.keys(champs);
      const avant = new Map<ChampDuFormulaire, string>();
      for (const nom of noms) for (const champ of ciblesDuChamp(formulaire, nom)) avant.set(champ, etatDuChamp(champ));
      restaurer(formulaire, champs);
      for (const nom of noms) {
        dernier[nom] = champs[nom];
        enAttente.set(nom, { valeurs: champs[nom], jusqua: Date.now() + ATTENTE_REACT_MS });
      }
      // Un champ qui n'apparait qu'apres un 1er affichage (ex : le choix Modifier / Ajouter sous les cartons) n'existait pas encore : on retente
      apres(250, () => {
        const courant = photographier(formulaire);
        const encore: Champs = {};
        for (const nom of noms) if (enAttente.has(nom) && !memesValeurs(courant[nom], champs[nom])) encore[nom] = champs[nom];
        if (Object.keys(encore).length > 0) restaurer(formulaire, encore);
      });
      apres(150, () => {
        let libelle: string | null = null;
        for (const [champ, etat] of avant) {
          if (etatDuChamp(champ) === etat) continue;
          surligner(champ);
          libelle ??= libelleDuChamp(champ);
        }
        if (libelle && auteur) {
          const presence = presents.get(auteur);
          setDerniere({ utilisateur: presence?.utilisateur ?? "Un collegue", libelle });
        }
      });
      surChangement();
    }

    function repondreHello(hello: Extract<Message, { type: "hello" }>) {
      if (!estPlusAncien({ ts: ouvertA, id: moi.id }, { ts: hello.ts, id: hello.de })) return;
      const courant = photographier(formulaire);
      const champs: Record<string, { valeurs: string[]; t: number }> = {};
      for (const nom of nomsDesChamps(formulaire)) champs[nom] = { valeurs: courant[nom] ?? [], t: versions.version(nom) };
      envoyer({ type: "etat", de: moi.id, pour: hello.de, champs });
      // Celui qui arrive ne sait pas encore ou j'ecris
      if (focusActuel) envoyer({ type: "focus", de: moi.id, libelle: focusActuel });
    }

    function adopterEtat(etat: Extract<Message, { type: "etat" }>) {
      // 1re ouverture : on prend tout ce que la fiche affiche deja ; apres une coupure : seulement ce qui est plus recent que chez moi
      const forcer = !premierEtatRecu;
      premierEtatRecu = true;
      const aRemettre: Champs = {};
      for (const [nom, valeur] of Object.entries(etat.champs)) {
        if (!versions.accepter(nom, valeur.t, etat.de, forcer)) continue;
        if (memesValeurs(valeur.valeurs, photographier(formulaire)[nom])) continue;
        aRemettre[nom] = valeur.valeurs;
      }
      if (Object.keys(aRemettre).length > 0) appliquer(aRemettre, etat.de);
    }

    function recevoir(message: Message) {
      if (fini || message.de === moi.id) return;
      if (message.type === "champ") {
        if (!versions.accepter(message.nom, message.t, message.de)) return;
        if (frappeEnCours(message.nom)) {
          // J'ecris dans ce champ : je ne le laisse pas ecraser, et je renvoie MA valeur avec une version plus recente pour que tout le monde
          // finisse sur la meme
          const valeurs = photographier(formulaire)[message.nom] ?? [];
          dernier[message.nom] = valeurs;
          envoyer({ type: "champ", de: moi.id, nom: message.nom, valeurs, t: versions.local(message.nom) });
          return;
        }
        appliquer({ [message.nom]: message.valeurs }, message.de);
      } else if (message.type === "focus") {
        setFocusDesAutres((courant) => ({ ...courant, [message.de]: message.libelle }));
      } else if (message.type === "hello") {
        repondreHello(message);
      } else if (message.type === "etat") {
        if (message.pour === moi.id) adopterEtat(message);
      } else if (message.type === "envoye") {
        setEnregistrePar(message.utilisateur);
        if (cleBrouillon) effacerBrouillon(cleBrouillon);
      }
    }

    function direHello() {
      if (helloEnvoye || !transport || statutActuel !== "direct") return;
      helloEnvoye = true;
      envoyer({ type: "hello", de: moi.id, ts: ouvertA });
    }

    // --- champ en cours : les autres voient ou j'ecris ---------------------------------------------------------------------------------
    function direFocus(libelle: string | null) {
      if (libelle === focusActuel) return;
      focusActuel = libelle;
      if (nbAutres > 0) envoyer({ type: "focus", de: moi.id, libelle });
    }
    function surFocus(evenement: Event) {
      const cible = evenement.target;
      if (cible instanceof HTMLInputElement || cible instanceof HTMLSelectElement || cible instanceof HTMLTextAreaElement) {
        if (cible instanceof HTMLInputElement && (cible.type === "hidden" || cible.type === "submit")) return;
        direFocus(libelleDuChamp(cible) || null);
      }
    }
    function surPerteFocus() {
      apres(200, () => {
        if (!formulaire.contains(document.activeElement)) direFocus(null);
      });
    }

    function surEnvoi() {
      silenceJusqua = Date.now() + SILENCE_APRES_ENVOI_MS;
      if (attenteChangement !== null) window.clearTimeout(attenteChangement);
      envoyer({ type: "envoye", de: moi.id, utilisateur });
    }

    const evenements = ["input", "change", "keyup", "pointerup", "click"] as const;
    for (const nom of evenements) formulaire.addEventListener(nom, surChangement);
    formulaire.addEventListener("focusin", surFocus);
    formulaire.addEventListener("focusout", surPerteFocus);
    formulaire.addEventListener("submit", surEnvoi);
    // Filet de securite : les heures (masque clavier) et les points des casiers ne declenchent pas toujours un evenement du formulaire
    const intervalle = window.setInterval(synchroniser, INTERVALLE_FILET_MS);

    ouvrirTransport({
      url,
      cle,
      salle,
      moi,
      surMessage: recevoir,
      surPresence: (liste) => {
        if (fini) return;
        presents.clear();
        for (const presence of liste) if (presence.id !== moi.id) presents.set(presence.id, presence);
        nbAutres = presents.size;
        setAutres([...presents.values()]);
        // Quelqu'un est parti : son champ en cours disparait avec lui
        setFocusDesAutres((courant) => {
          const restant = Object.fromEntries(Object.entries(courant).filter(([id]) => presents.has(id)));
          return Object.keys(restant).length === Object.keys(courant).length ? courant : restant;
        });
      },
      surStatut: (nouveau) => {
        if (fini) return;
        const revenu = nouveau === "direct" && statutActuel === "coupe";
        statutActuel = nouveau;
        setStatut(nouveau);
        if (revenu) helloEnvoye = false;
        direHello();
      },
    })
      .then((ouvert) => {
        if (fini) {
          ouvert.fermer();
          return;
        }
        transport = ouvert;
        direHello();
      })
      .catch(() => {
        if (!fini) setStatut("coupe");
      });

    return () => {
      fini = true;
      for (const minuteur of minuteurs) window.clearTimeout(minuteur);
      if (attenteChangement !== null) window.clearTimeout(attenteChangement);
      window.clearInterval(intervalle);
      for (const nom of evenements) formulaire.removeEventListener(nom, surChangement);
      formulaire.removeEventListener("focusin", surFocus);
      formulaire.removeEventListener("focusout", surPerteFocus);
      formulaire.removeEventListener("submit", surEnvoi);
      transport?.fermer();
    };
  }, [url, cle, salle, utilisateur, cleBrouillon, ouvrirTransport]);

  const noms = [...new Set(autres.map((autre) => majuscule(autre.utilisateur)))];
  const quiEcrit = autres.filter((autre) => focusDesAutres[autre.id]).map((autre) => `${majuscule(autre.utilisateur)} : ${focusDesAutres[autre.id]}`);

  return (
    <>
      <span ref={marqueur} hidden />
      {enregistrePar || statut === "coupe" || statut === "direct" ? (
        <div className="grid gap-2">
          {enregistrePar ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800"
            >
              <span>
                {majuscule(enregistrePar)} vient d&apos;appuyer sur Enregistrer. Si ca a marche, cette fiche est deja enregistree : actualise la
                page avant de refaire Save, sinon la saisie peut etre doublee.
              </span>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded-full border border-red-300 bg-white px-4 py-2 text-xs font-bold text-red-800 hover:bg-red-100"
              >
                Actualiser la page
              </button>
            </div>
          ) : null}
          {statut === "direct" && autres.length > 0 ? (
            <div className="rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
              <p className="font-semibold">
                En direct : {noms.join(", ")} {noms.length > 1 ? "sont" : "est"} aussi sur cette fiche.
              </p>
              <p className="mt-1 text-xs">
                Ce que l&apos;un change apparait tout de suite chez l&apos;autre (champ entoure en orange), sans appuyer sur Save. Le Save enregistre
                ce que tu vois.
                {quiEcrit.length > 0 ? ` Il remplit : ${quiEcrit.join(" - ")}.` : ""}
                {derniere ? ` Dernier changement : ${majuscule(derniere.utilisateur)} - ${derniere.libelle}.` : ""}
              </p>
            </div>
          ) : null}
          {statut === "direct" && autres.length === 0 ? (
            <p className="text-xs text-slate-500">En direct : personne d&apos;autre sur cette fiche pour le moment.</p>
          ) : null}
          {statut === "coupe" ? (
            <p className="rounded-2xl bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-800">
              Le direct est coupe : la fiche marche comme avant mais ce que tu remplis n&apos;est plus partage. Actualise la page pour reessayer.
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
