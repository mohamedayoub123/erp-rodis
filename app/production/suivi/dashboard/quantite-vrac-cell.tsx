"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  arrondi2,
  calculerQuantites,
  estRegroupe,
  kgDesCartons,
  lireNombre,
  type ChoixAutre,
  type DemandeQuantite,
  type ProduitDuCode,
} from "@/lib/quantite-vrac-shared";
import { lireQuantiteVracAction, modifierQuantiteVracAction, type ContexteAffiche } from "./quantite-vrac-actions";

type Contexte = Extract<ContexteAffiche, { ok: true }>;
type Saisie = { regroupe: boolean; cartons: string };

const nombre = (valeur: number | null) => (valeur === null ? "-" : valeur.toLocaleString("fr-FR", { maximumFractionDigits: 2 }));

// Colonne "Vrac prevu" de la Fabrication (Dashboard), admins : on change les kg, les cartons se recalculent tout seuls (affiches avant
// d'enregistrer). Quand d'autres produits du meme programme portent le meme code, on peut les regrouper sur cette ligne (une seule ligne en
// Fabrication) : ils gardent leurs cartons au Conditionnement, et cette ligne recoit le reste du vrac.
export function QuantiteVracCell({ ligneId, code }: { ligneId: number; code: string }) {
  const router = useRouter();
  const [ouvert, setOuvert] = useState(false);
  const [contexte, setContexte] = useState<Contexte | null>(null);
  const [total, setTotal] = useState("");
  const [saisies, setSaisies] = useState<Record<number, Saisie>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [enCours, demarrer] = useTransition();

  function ouvrir() {
    setOuvert(true);
    setContexte(null);
    setMessage(null);
    demarrer(async () => {
      try {
        const reponse = await lireQuantiteVracAction(ligneId, code);
        if (!reponse.ok) {
          setMessage(reponse.message);
          return;
        }
        setContexte(reponse);
        setTotal(reponse.ligne.vrac === null ? "" : String(reponse.ligne.vrac));
        setSaisies(
          Object.fromEntries(
            reponse.autres.map((autre) => [autre.ligneId, { regroupe: estRegroupe(autre), cartons: autre.cartons === null ? "" : String(autre.cartons) }])
          )
        );
      } catch {
        setMessage("Chargement impossible (session fermee ?). Recharge la page.");
      }
    });
  }

  function fermer() {
    setOuvert(false);
    setContexte(null);
    setMessage(null);
  }

  function demandeSaisie(): DemandeQuantite {
    const autres: Record<number, ChoixAutre> = {};
    for (const [id, saisie] of Object.entries(saisies)) autres[Number(id)] = { regroupe: saisie.regroupe, cartons: lireNombre(saisie.cartons) };
    return { total, autres };
  }

  // Cocher / decocher un produit ajoute / retire sa part du total, pour que la ligne garde la sienne
  function regrouper(autre: ProduitDuCode, regroupe: boolean) {
    const saisie = saisies[autre.ligneId];
    const part = estRegroupe(autre) ? kgDesCartons(autre, lireNombre(saisie.cartons)) : autre.vrac;
    const actuel = lireNombre(total);
    if (part !== null && actuel !== null) setTotal(String(Math.max(0, arrondi2(actuel + (regroupe ? part : -part)))));
    setSaisies({ ...saisies, [autre.ligneId]: { ...saisie, regroupe } });
    setMessage(null);
  }

  const calcul = contexte ? calculerQuantites(contexte.ligne, contexte.autres, demandeSaisie()) : null;

  function valider() {
    if (!contexte || !calcul) return;
    if (!calcul.ok) {
      setMessage(calcul.message);
      return;
    }
    if (calcul.plan.changements.length === 0) {
      fermer();
      return;
    }
    const lignes = calcul.plan.changements.map(
      ({ avant, apres }) => `${apres.produit}\n   vrac : ${nombre(avant.vrac)} -> ${nombre(apres.vrac)} kg | cartons : ${nombre(avant.cartons)} -> ${nombre(apres.cartons)}`
    );
    if (!window.confirm(`Changer la quantite du code ${contexte.code} ?\n\n${lignes.join("\n")}`)) return;
    const attendu = Object.fromEntries([contexte.ligne, ...contexte.autres].map((p) => [p.ligneId, { vrac: p.vrac, cartons: p.cartons }]));
    const demande = demandeSaisie();
    setMessage(null);
    demarrer(async () => {
      try {
        const reponse = await modifierQuantiteVracAction(ligneId, code, demande, attendu);
        if (!reponse.ok) {
          setMessage(reponse.message);
          return;
        }
        fermer();
        // un avertissement du serveur (PD non mis a jour, saisies deja faites) reste affiche sous le bouton
        if (reponse.message.includes("(attention :")) setMessage(reponse.message);
        router.refresh();
      } catch {
        setMessage("Enregistrement impossible (session fermee ?). Recharge la page.");
      }
    });
  }

  if (!ouvert) {
    return (
      <div className="mt-1 flex flex-col gap-1">
        <button
          type="button"
          onClick={ouvrir}
          title={`Changer la quantite de vrac du code ${code} (les cartons se recalculent)`}
          className="w-fit rounded-full border border-dashed border-sky-300 px-2 py-0.5 text-[11px] font-semibold text-sky-700 hover:bg-sky-50"
        >
          Modifier
        </button>
        {message ? <span className="max-w-[14rem] text-xs font-semibold text-red-600">{message}</span> : null}
      </div>
    );
  }

  const blocage = contexte ? contexte.bloques[contexte.ligne.ligneId] : undefined;
  const cartonsCalcules = calcul?.ok ? calcul.plan.cartonsLigne : null;

  return (
    <div className="mt-1 flex w-64 flex-col gap-1.5 rounded-xl border border-sky-200 bg-white p-2 shadow-sm">
      <p className="text-xs font-semibold text-slate-700">Quantite du code {code}</p>
      {!contexte ? (
        <p className="text-[11px] text-slate-500">{message ? "" : "Chargement..."}</p>
      ) : blocage ? (
        <p className="text-xs font-semibold text-red-600">Impossible de changer : {blocage}.</p>
      ) : (
        <>
          <label className="grid gap-0.5 text-[11px] font-semibold text-slate-500">
            Vrac (kg)
            <input
              type="text"
              inputMode="decimal"
              value={total}
              onChange={(evenement) => {
                setTotal(evenement.target.value);
                setMessage(null);
              }}
              className="rounded border border-slate-200 px-1.5 py-0.5 text-sm font-semibold text-slate-800 focus:border-sky-400 focus:outline-none"
            />
          </label>
          <p className="rounded bg-sky-50 px-1.5 py-1 text-[11px] text-slate-600">
            {contexte.ligne.produit} :{" "}
            <span className="font-semibold text-slate-900">{calcul?.ok ? `${nombre(cartonsCalcules)} cartons` : "-"}</span>
            {calcul?.ok && cartonsCalcules !== contexte.ligne.cartons ? ` (avant : ${nombre(contexte.ligne.cartons)})` : ""}
            {calcul?.ok && calcul.plan.kgAutres > 0 ? ` avec ${nombre(calcul.plan.kgLigne)} kg` : ""}
          </p>
          {contexte.autres.map((autre) => {
            const saisie = saisies[autre.ligneId];
            if (!saisie) return null;
            const bloque = contexte.bloques[autre.ligneId];
            const kg = kgDesCartons(autre, lireNombre(saisie.cartons));
            return (
              <div key={autre.ligneId} className="flex flex-col gap-1 rounded border border-slate-100 px-1.5 py-1 text-[11px] text-slate-600">
                <span className="font-semibold text-slate-700">Meme code : {autre.produit}</span>
                {bloque ? (
                  <span className="text-slate-500">Ne change pas : {bloque}.</span>
                ) : (
                  <>
                    <label className="flex items-center gap-1">
                      <input type="checkbox" checked={saisie.regroupe} onChange={(evenement) => regrouper(autre, evenement.target.checked)} />
                      Compter dans cette ligne (une seule ligne en Fabrication)
                    </label>
                    {saisie.regroupe ? (
                      <label className="flex items-center gap-1">
                        Ses cartons
                        <input
                          type="text"
                          inputMode="numeric"
                          value={saisie.cartons}
                          onChange={(evenement) => {
                            setSaisies({ ...saisies, [autre.ligneId]: { ...saisie, cartons: evenement.target.value } });
                            setMessage(null);
                          }}
                          className="w-16 rounded border border-slate-200 px-1.5 py-0.5 text-xs text-slate-800 focus:border-sky-400 focus:outline-none"
                        />
                        <span>{kg === null ? "" : `= ${nombre(kg)} kg`}</span>
                      </label>
                    ) : (
                      <span className="text-slate-500">
                        {estRegroupe(autre)
                          ? `Reprend sa ligne : ${nombre(kg)} kg`
                          : `Garde sa ligne : ${nombre(autre.vrac)} kg, ${nombre(autre.cartons)} cartons`}
                      </span>
                    )}
                  </>
                )}
              </div>
            );
          })}
          {calcul && !calcul.ok ? <span className="text-xs font-semibold text-amber-700">{calcul.message}</span> : null}
        </>
      )}
      <div className="flex items-center gap-1">
        {contexte && !blocage ? (
          <button
            type="button"
            onClick={valider}
            disabled={enCours}
            className="rounded bg-sky-700 px-2 py-0.5 text-xs font-semibold text-white hover:bg-sky-600 disabled:opacity-50"
          >
            {enCours ? "..." : "Enregistrer"}
          </button>
        ) : null}
        <button type="button" onClick={fermer} className="rounded px-1.5 py-0.5 text-xs font-semibold text-slate-500 hover:bg-slate-100">
          Annuler
        </button>
      </div>
      {message ? <span className="text-xs font-semibold text-red-600">{message}</span> : null}
    </div>
  );
}
