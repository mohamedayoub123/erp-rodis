"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { creerProgrammesAction, type JourCree } from "./actions";
import type { LignePlanifiee } from "@/lib/planification-calcul";

const format = (valeur: number) => valeur.toLocaleString("fr-FR", { maximumFractionDigits: 0 });

export function nomDuJour(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("fr-FR", {
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  });
}

// La proposition, journee par journee : on decoche ce qu'on ne veut pas, puis "Creer le PL" (jamais cree tout seul).
export function Proposition({
  lignes,
  fabrications,
  peutCreer,
}: {
  lignes: LignePlanifiee[];
  fabrications: Record<number, string>;
  peutCreer: boolean;
}) {
  const [decochees, setDecochees] = useState<Set<string>>(new Set());
  const [crees, setCrees] = useState<Record<string, JourCree>>({});
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(null);
  const [enCours, demarrer] = useTransition();

  const dates = [...new Set(lignes.map((ligne) => ligne.date))];
  const choisies = (date: string) => lignes.filter((ligne) => ligne.date === date && !decochees.has(ligne.cle));
  const restantes = dates.filter((date) => !crees[date]?.ok && choisies(date).length > 0);

  function creer(aCreer: string[]) {
    const question =
      aCreer.length === 1
        ? `Creer le PL du ${nomDuJour(aCreer[0])} (${choisies(aCreer[0]).length} lignes) ?`
        : `Creer ${aCreer.length} PL (un par journee) ?`;
    if (!window.confirm(question)) return;
    setMessage(null);
    demarrer(async () => {
      try {
        const reponse = await creerProgrammesAction(
          aCreer.map((date) => ({
            date,
            lignes: choisies(date).map((l) => ({
              machineId: l.machineId,
              articleId: l.articleId,
              cartons: l.cartons,
              vrac: l.vrac,
              fabricationId: l.fabricationId,
              plateforme: l.plateforme,
              note: l.note,
            })),
          }))
        );
        setCrees((courant) => ({ ...courant, ...Object.fromEntries(reponse.jours.map((jour) => [jour.date, jour])) }));
        setMessage({ ok: reponse.ok, texte: reponse.message });
      } catch {
        setMessage({ ok: false, texte: "Creation impossible (session fermee ?). Recharge la page et regarde l'Historique programme." });
      }
    });
  }

  function basculer(cle: string) {
    setDecochees((courant) => {
      const suivant = new Set(courant);
      if (!suivant.delete(cle)) suivant.add(cle);
      return suivant;
    });
  }

  return (
    <div className="space-y-4">
      {peutCreer ? (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={enCours || restantes.length === 0}
            onClick={() => creer(restantes)}
            className="rounded-2xl bg-slate-950 px-6 py-3 text-sm font-semibold text-white disabled:opacity-40"
          >
            {enCours ? "Creation..." : `Creer les ${restantes.length} PL`}
          </button>
          <span className="text-xs text-slate-500">Les PL sont enregistres sans Dispatch : le Dispatch reste a toi.</span>
          {message ? <span className={`text-sm font-semibold ${message.ok ? "text-emerald-700" : "text-red-700"}`}>{message.texte}</span> : null}
        </div>
      ) : null}

      {dates.map((date, index) => {
        const duJour = lignes.filter((ligne) => ligne.date === date);
        const cree = crees[date];
        return (
          <details key={date} open={index < 2} className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <summary className="cursor-pointer px-5 py-4 text-sm font-bold capitalize text-slate-900">
              {nomDuJour(date)}
              <span className="ml-2 font-normal normal-case text-slate-500">
                {duJour.length} ligne{duJour.length > 1 ? "s" : ""}, {format(duJour.reduce((s, l) => s + l.cartons, 0))} cartons
              </span>
              {cree?.ok ? <span className="ml-2 font-semibold normal-case text-emerald-700">{cree.code} cree</span> : null}
            </summary>
            <div className="border-t border-slate-100">
              <div className="overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-3 py-3 font-semibold"></th>
                      <th className="px-3 py-3 font-semibold">Chaine</th>
                      <th className="px-3 py-3 font-semibold">Produit</th>
                      <th className="px-3 py-3 font-semibold">Cartons</th>
                      <th className="px-3 py-3 font-semibold">Possible en 8 h</th>
                      <th className="px-3 py-3 font-semibold">Vrac (kg)</th>
                      <th className="px-3 py-3 font-semibold">Fabrication</th>
                      <th className="px-3 py-3 font-semibold">Pour</th>
                    </tr>
                  </thead>
                  <tbody>
                    {duJour.map((ligne) => (
                      <tr key={ligne.cle} className={`border-t border-slate-100 ${decochees.has(ligne.cle) ? "opacity-40" : ""}`}>
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            checked={!decochees.has(ligne.cle)}
                            disabled={!peutCreer || cree?.ok}
                            onChange={() => basculer(ligne.cle)}
                            aria-label={`Garder ${ligne.nom} sur ${ligne.chaine}`}
                            className="h-4 w-4"
                          />
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-slate-700">
                          {ligne.zone} - {ligne.chaine}
                        </td>
                        <td className="min-w-[15rem] px-3 py-2 font-semibold text-slate-900">
                          {ligne.nom}
                          {ligne.motif === "stock" ? (
                            <p className="text-xs font-normal text-slate-500">
                              Apres livraison :{" "}
                              {ligne.resteApresLivraison < 0
                                ? `il manque ${format(-ligne.resteApresLivraison)}`
                                : `reste ${format(ligne.resteApresLivraison)}`}{" "}
                              cartons (Min {format(ligne.stockMin)}, Max {format(ligne.stockMax)})
                            </p>
                          ) : null}
                          {ligne.note ? <p className="text-xs font-semibold text-amber-700">{ligne.note}</p> : null}
                        </td>
                        <td className="px-3 py-2 font-bold text-slate-900">{format(ligne.cartons)}</td>
                        <td className="px-3 py-2 text-slate-500">{format(ligne.cartonsPossibles)}</td>
                        <td className="px-3 py-2 text-slate-700">{format(ligne.vrac)}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                          {ligne.fabricationId ? `${fabrications[ligne.fabricationId] ?? "-"} (${ligne.plateforme})` : "-"}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded-full px-2 py-1 text-xs font-semibold ${
                              ligne.motif === "commande" ? "bg-red-50 text-red-700" : "bg-sky-50 text-sky-700"
                            }`}
                          >
                            {ligne.motif === "commande" ? "Commande" : "Stock"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 px-5 py-3">
                {cree?.ok && cree.groupeId ? (
                  <Link href={`/historique-programme/${cree.groupeId}`} className="text-sm font-semibold text-sky-700 underline">
                    Ouvrir {cree.code}
                  </Link>
                ) : peutCreer ? (
                  <button
                    type="button"
                    disabled={enCours || choisies(date).length === 0}
                    onClick={() => creer([date])}
                    className="rounded-2xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-800 disabled:opacity-40"
                  >
                    Creer le PL de ce jour ({choisies(date).length} lignes)
                  </button>
                ) : null}
                {cree && !cree.ok ? <span className="text-sm font-semibold text-red-700">{cree.message}</span> : null}
              </div>
            </div>
          </details>
        );
      })}
    </div>
  );
}
