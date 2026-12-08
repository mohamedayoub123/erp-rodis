"use client";

import { useActionState, useState } from "react";
import { completerArticleAction } from "./actions";
import type { ACompleter } from "./donnees";

const CHAMPS: Record<ACompleter["manque"][number], { nom: string; libelle: string; exemple: string }[]> = {
  contenance: [{ nom: "contenance", libelle: "Contenance (kg ou L)", exemple: "0,5" }],
  pieces: [{ nom: "piece_par_carton", libelle: "Pieces par carton", exemple: "24" }],
  cadence: [{ nom: "cadence", libelle: "Cadence = capacite (pieces/min)", exemple: "40" }],
  vrac: [
    { nom: "min_vrac", libelle: "Min vrac (kg)", exemple: "1500" },
    { nom: "max_vrac", libelle: "Max vrac (kg)", exemple: "3000" },
  ],
};

function Fiche({ produit, peutModifier }: { produit: ACompleter; peutModifier: boolean }) {
  const [etat, action, enCours] = useActionState(completerArticleAction, { ok: true, message: "" });
  // Les valeurs a corriger (Min / Max vrac) partent de la fiche ; les valeurs manquantes partent vides
  const [saisie, setSaisie] = useState<Record<string, string>>((): Record<string, string> =>
    produit.manque.includes("vrac")
      ? { min_vrac: String(produit.minVrac ?? ""), max_vrac: String(produit.maxVrac ?? "") }
      : {}
  );

  return (
    <li className="border-t border-amber-200 px-4 py-3">
      <p className="text-sm font-semibold text-slate-900">
        {produit.nom}
        <span className="ml-2 font-normal text-slate-500">
          {produit.cartons.toLocaleString("fr-FR")} cartons ({produit.motif === "commande" ? "commandes" : "stock Min / Max"})
        </span>
      </p>
      {produit.manque.includes("vrac") ? (
        <p className="text-xs text-red-700">Le Min vrac est plus grand que le Max : corrige l&apos;un des deux.</p>
      ) : null}
      <form action={action} className="mt-2 flex flex-wrap items-end gap-3">
        <input type="hidden" name="article_id" value={produit.articleId} />
        <input type="hidden" name="plateforme" value={produit.plateforme} />
        {produit.manque
          .flatMap((manque) => CHAMPS[manque])
          .map((champ) => (
            <label key={champ.nom} className="grid gap-1 text-xs font-semibold text-slate-600">
              {champ.libelle}
              <input
                type="text"
                inputMode="decimal"
                name={champ.nom}
                value={saisie[champ.nom] ?? ""}
                placeholder={champ.exemple}
                disabled={!peutModifier}
                onChange={(event) => {
                  const valeur = event.target.value;
                  setSaisie((courant) => ({ ...courant, [champ.nom]: valeur }));
                }}
                className="w-32 rounded border border-slate-300 bg-white px-2 py-1 text-sm font-normal text-slate-800"
              />
            </label>
          ))}
        {peutModifier ? (
          <button type="submit" disabled={enCours} className="rounded bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
            {enCours ? "..." : "OK"}
          </button>
        ) : null}
        {etat.message ? (
          <span className={`text-xs font-semibold ${etat.ok ? "text-emerald-700" : "text-red-700"}`}>{etat.message}</span>
        ) : null}
      </form>
    </li>
  );
}

export function ListeACompleter({ produits, peutModifier }: { produits: ACompleter[]; peutModifier: boolean }) {
  return (
    <section className="overflow-hidden rounded-[1.75rem] border border-amber-300 bg-amber-50">
      <div className="px-4 py-3">
        <p className="text-sm font-bold text-amber-900">
          A completer : {produits.length} produit{produits.length > 1 ? "s" : ""} ne {produits.length > 1 ? "peuvent" : "peut"} pas
          etre programme{produits.length > 1 ? "s" : ""}
        </p>
        <p className="text-xs text-amber-900">
          Ecris la valeur qui manque, clique sur OK, puis recalcule la proposition. La valeur est gardee sur la fiche de l&apos;article.
        </p>
      </div>
      <ul>
        {produits.map((produit) => (
          <Fiche key={produit.articleId} produit={produit} peutModifier={peutModifier} />
        ))}
      </ul>
    </section>
  );
}
