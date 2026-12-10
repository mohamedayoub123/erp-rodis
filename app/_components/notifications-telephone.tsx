"use client";

import { useCallback, useEffect, useState } from "react";
import { sonnerPourEssai } from "./son-autorisation";

// Menu "Notifications" de la barre du haut (comptes admin) : recevoir les demandes d'autorisation sur CET appareil, avec le son du
// telephone, meme quand l'ERP est ferme (Web Push : public/sw.js, lib/push-notifications.ts, app/api/push/*).
// Chaque appareil (telephone, ordinateur) s'abonne une fois ; le navigateur demande l'autorisation d'afficher des notifications.

type Etat = "chargement" | "indisponible" | "iphone" | "refuse" | "pas-pret" | "inactif" | "actif";

const BOUTON = "rounded-2xl px-4 py-2 text-sm font-semibold transition disabled:opacity-50";

// Le navigateur veut la cle publique en octets (elle est envoyee en base64 "url")
function cleEnOctets(cle: string) {
  const base64 = cle.split("-").join("+").split("_").join("/");
  const brut = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(brut, (caractere) => caractere.charCodeAt(0));
}

// iPhone / iPad : les notifications n'existent que pour l'ERP ouvert depuis l'icone ajoutee a l'ecran d'accueil
function estAppleSansIcone() {
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const icone = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return apple && !icone;
}

async function appeler(adresse: string, methode: "POST" | "DELETE", corps?: unknown) {
  const reponse = await fetch(adresse, {
    method: methode,
    headers: { "Content-Type": "application/json" },
    body: corps === undefined ? undefined : JSON.stringify(corps),
  });
  const donnees = (await reponse.json().catch(() => ({}))) as { ok?: boolean; message?: string };
  return { ok: reponse.ok && donnees.ok !== false, message: donnees.message ?? "" };
}

export function NotificationsTelephone() {
  const [etat, setEtat] = useState<Etat>("chargement");
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(null);
  const [occupe, setOccupe] = useState(false);

  const lireEtat = useCallback(async () => {
    // L'ERP de test (npm run dev) n'enregistre pas le service worker : rien a proposer
    if (process.env.NODE_ENV !== "production") return setEtat("indisponible");
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      return setEtat(estAppleSansIcone() ? "iphone" : "indisponible");
    }
    if (Notification.permission === "denied") return setEtat("refuse");
    try {
      const enregistrement = await navigator.serviceWorker.ready;
      const abonnement = await enregistrement.pushManager.getSubscription();
      setEtat(abonnement && Notification.permission === "granted" ? "actif" : "inactif");
      // Remet l'appareil dans la liste de l'ERP s'il en avait disparu (une fois par ouverture de l'ERP)
      if (abonnement && Notification.permission === "granted" && sessionStorage.getItem("notifications-synchro") !== abonnement.endpoint) {
        sessionStorage.setItem("notifications-synchro", abonnement.endpoint);
        void appeler("/api/push/abonnement", "POST", { subscription: abonnement.toJSON() }).catch(() => undefined);
      }
    } catch {
      setEtat("indisponible");
    }
  }, []);

  useEffect(() => {
    const minuteur = window.setTimeout(lireEtat, 0);
    return () => window.clearTimeout(minuteur);
  }, [lireEtat]);

  async function activer() {
    setOccupe(true);
    setMessage(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setEtat(permission === "denied" ? "refuse" : "inactif");
        return;
      }
      const reponseCle = await fetch("/api/push/cle", { cache: "no-store" });
      if (reponseCle.status === 503) {
        setEtat("pas-pret");
        return;
      }
      if (!reponseCle.ok) throw new Error("cle");
      const { cle } = (await reponseCle.json()) as { cle: string };

      const enregistrement = await navigator.serviceWorker.ready;
      // Un ancien abonnement (autres cles d'envoi) est remplace
      const ancien = await enregistrement.pushManager.getSubscription();
      if (ancien) {
        await appeler("/api/push/abonnement", "DELETE", { endpoint: ancien.endpoint }).catch(() => undefined);
        await ancien.unsubscribe();
      }
      const abonnement = await enregistrement.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: cleEnOctets(cle) });
      const envoi = await appeler("/api/push/abonnement", "POST", { subscription: abonnement.toJSON() });
      if (!envoi.ok) {
        await abonnement.unsubscribe();
        throw new Error(envoi.message || "abonnement");
      }
      sessionStorage.setItem("notifications-synchro", abonnement.endpoint);
      setEtat("actif");
      setMessage({ ok: true, texte: "C'est activé sur cet appareil. Appuie sur « Envoyer un test » pour voir la notification." });
    } catch {
      setMessage({ ok: false, texte: "Impossible d'activer les notifications sur cet appareil. Recharge la page puis recommence." });
    } finally {
      setOccupe(false);
    }
  }

  async function desactiver() {
    setOccupe(true);
    setMessage(null);
    try {
      const enregistrement = await navigator.serviceWorker.ready;
      const abonnement = await enregistrement.pushManager.getSubscription();
      if (abonnement) {
        await appeler("/api/push/abonnement", "DELETE", { endpoint: abonnement.endpoint });
        await abonnement.unsubscribe();
      }
      sessionStorage.removeItem("notifications-synchro");
      setEtat("inactif");
      setMessage({ ok: true, texte: "Désactivé sur cet appareil." });
    } catch {
      setMessage({ ok: false, texte: "Impossible de désactiver. Recharge la page puis recommence." });
    } finally {
      setOccupe(false);
    }
  }

  async function tester() {
    setOccupe(true);
    setMessage(null);
    try {
      const reponse = await appeler("/api/push/test", "POST");
      setMessage({ ok: reponse.ok, texte: reponse.message || (reponse.ok ? "Test envoyé." : "Le test n'est pas parti.") });
    } catch {
      setMessage({ ok: false, texte: "Le test n'est pas parti : vérifie la connexion." });
    } finally {
      setOccupe(false);
    }
  }

  if (etat === "chargement" || etat === "indisponible") return null;

  const actif = etat === "actif";

  return (
    <details className="group relative">
      <summary
        className={`list-none rounded-full border px-4 py-2 text-sm font-semibold transition ${
          actif
            ? "border-emerald-200 bg-emerald-50 text-emerald-800"
            : "border-amber-300 bg-amber-50 text-amber-900 hover:border-amber-500"
        }`}
      >
        {actif ? "Notifications activées" : "Activer les notifications"}
      </summary>

      <div className="absolute right-0 top-[calc(100%+10px)] z-50 w-[min(320px,calc(100vw-2rem))] rounded-[1.5rem] border border-slate-200 bg-white p-4 shadow-[0_22px_60px_rgba(15,23,42,0.16)]">
        <p className="text-sm font-bold text-slate-900">Demandes d&apos;autorisation sur cet appareil</p>
        <p className="mt-1 text-xs text-slate-500">
          Quand quelqu&apos;un demande une autorisation, ce téléphone reçoit une notification, même si l&apos;ERP est fermé : son son est celui des
          notifications du téléphone. Si l&apos;ERP est ouvert, il dit aussi « Demande d&apos;autorisation ».
        </p>

        {etat === "iphone" ? (
          <p className="mt-3 rounded-2xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
            Sur iPhone : dans Safari, appuie sur Partager puis « Sur l&apos;écran d&apos;accueil ». Ouvre ensuite l&apos;ERP depuis cette icône et reviens ici.
          </p>
        ) : null}

        {etat === "refuse" ? (
          <p className="mt-3 rounded-2xl bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
            Les notifications sont bloquées pour ce site dans ton navigateur. Autorise-les dans les réglages du site (le cadenas à côté de l&apos;adresse),
            puis recharge la page.
          </p>
        ) : null}

        {etat === "pas-pret" ? (
          <p className="mt-3 rounded-2xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
            Pas encore prêt : le script SQL « add_push_abonnements.sql » n&apos;a pas été lancé dans Supabase.
          </p>
        ) : null}

        {message ? (
          <p className={`mt-3 rounded-2xl px-3 py-2 text-xs font-medium ${message.ok ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
            {message.texte}
          </p>
        ) : null}

        <div className="mt-3 flex flex-wrap gap-2">
          {etat === "inactif" || etat === "pas-pret" ? (
            <button type="button" disabled={occupe} onClick={activer} className={`${BOUTON} bg-amber-500 text-white hover:bg-amber-600`}>
              {occupe ? "Activation..." : "Activer sur cet appareil"}
            </button>
          ) : null}
          {actif ? (
            <>
              <button type="button" disabled={occupe} onClick={tester} className={`${BOUTON} bg-slate-950 text-white hover:bg-slate-800`}>
                Envoyer un test
              </button>
              <button type="button" onClick={sonnerPourEssai} className={`${BOUTON} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`}>
                Entendre le son
              </button>
              <button
                type="button"
                disabled={occupe}
                onClick={desactiver}
                className={`${BOUTON} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`}
              >
                Désactiver
              </button>
            </>
          ) : null}
        </div>
      </div>
    </details>
  );
}
