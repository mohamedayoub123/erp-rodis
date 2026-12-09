"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { aMontrer, clesDe, ETAT_VIDE, majEtat, type EtatAlertes, type ReponseAlertes } from "@/lib/planification-alertes";

// Le calcul est lourd : un controle toutes les 3 heures au plus, quelques secondes apres l'ouverture d'une page
const INTERVALLE_MS = 3 * 60 * 60 * 1000;
const CLE = "erp-planification-alertes";

function lireEtat(): EtatAlertes {
  try {
    return { ...ETAT_VIDE, ...(JSON.parse(window.localStorage.getItem(CLE) ?? "{}") as Partial<EtatAlertes>) };
  } catch {
    return ETAT_VIDE;
  }
}

function garderEtat(etat: EtatAlertes) {
  try {
    window.localStorage.setItem(CLE, JSON.stringify(etat));
  } catch {
    // Stockage ferme (navigation privee) : la notification reste le temps de la page
  }
}

function Noms({ produits }: { produits: string[] }) {
  return (
    <p className="text-xs text-slate-600">
      {produits.slice(0, 4).join(", ")}
      {produits.length > 4 ? ` (+${produits.length - 4})` : ""}
    </p>
  );
}

export function AlertePlanification() {
  const pathname = usePathname();
  const [etat, setEtat] = useState<EtatAlertes>(ETAT_VIDE);

  const controler = useCallback(async () => {
    const ancien = lireEtat();
    setEtat(ancien);
    if (document.visibilityState !== "visible" || Date.now() - ancien.quand < INTERVALLE_MS) return;
    // Note tout de suite l'heure : un autre onglet ne relance pas le meme calcul
    garderEtat({ ...ancien, quand: Date.now() });
    try {
      const reponse = await fetch("/api/planification/alertes", { cache: "no-store" });
      if (!reponse.ok) return;
      const nouveau = majEtat(lireEtat(), (await reponse.json()) as ReponseAlertes, Date.now());
      garderEtat(nouveau);
      setEtat(nouveau);
    } catch {
      // Reseau coupe : au prochain controle
    }
  }, []);

  useEffect(() => {
    const premier = window.setTimeout(controler, 8000);
    const intervalle = window.setInterval(controler, 15 * 60 * 1000);
    return () => {
      window.clearTimeout(premier);
      window.clearInterval(intervalle);
    };
  }, [controler]);

  if (pathname === "/production/planification" || !aMontrer(etat)) return null;

  const arrives = Object.values(etat.arrives);
  const attente = Object.values(etat.attente);

  function fermer() {
    const ferme = { ...etat, vus: clesDe(etat) };
    garderEtat(ferme);
    setEtat(ferme);
  }

  return (
    <section
      aria-label="Planification"
      className="no-print fixed bottom-24 left-3 z-[60] w-[min(22rem,calc(100vw-1.5rem))] space-y-2 rounded-[1.25rem] border-2 border-sky-300 bg-white p-4 shadow-[0_22px_60px_rgba(15,23,42,0.3)] md:bottom-4 md:left-4"
    >
      <p className="text-sm font-black text-sky-900">Planification</p>
      {arrives.length > 0 ? (
        <div>
          <p className="text-sm font-bold text-emerald-700">
            Articles arrives : {arrives.length} produit{arrives.length > 1 ? "s" : ""} a programmer
          </p>
          <Noms produits={arrives} />
        </div>
      ) : null}
      {attente.length > 0 ? (
        <div>
          <p className="text-sm font-bold text-red-700">
            Manque d&apos;articles de conditionnement : {attente.length} produit{attente.length > 1 ? "s" : ""} pas entierement programme
            {attente.length > 1 ? "s" : ""}
          </p>
          <Noms produits={attente} />
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2 pt-1">
        <Link
          href="/production/planification?calculer=1"
          onClick={fermer}
          className="rounded-full bg-sky-700 px-4 py-2 text-xs font-bold text-white"
        >
          Ouvrir la planification
        </Link>
        <button type="button" onClick={fermer} className="rounded-full border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600">
          Fermer
        </button>
      </div>
    </section>
  );
}
