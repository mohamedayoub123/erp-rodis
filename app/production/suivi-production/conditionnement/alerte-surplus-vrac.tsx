"use client";

import { useEffect, useRef, useState } from "react";
import { messageVracInsuffisant } from "@/lib/vrac-surplus";
import { useSituationVrac } from "./use-situation-vrac";

export type ModeQuantite = "modifier" | "ajouter";

// Entree simple du Conditionnement : affiche tout de suite, sous le champ des cartons, le message "le vrac est insuffisant" quand les cartons
// tapes depassent le vrac des codes choisis de plus de 15 cartons - SANS attendre d'appuyer sur Enregistrer (le serveur refuse de toute facon,
// avec le meme message). Ecoute le champ de la meme fiche (nomChamp). quantiteInitiale : cartons de la fournee deja saisie qu'on rouvre ; la
// laisser telle quelle est une simple correction (rien n'est ajoute, pas de controle), comme cote serveur.
//
// Quand on CHANGE le nombre de cartons d'une fournee deja saisie, deux choses sont possibles et on choisit (boutons "mode_quantite" envoyes au
// serveur) : MODIFIER cette fournee (le total devient le nombre tape : 45 -> 92 ajoute seulement 47 cartons, c'est ce 47 qui est compare au
// vrac) ou AJOUTER une nouvelle fournee (le nombre tape s'ajoute aux cartons deja saisis, comme avant). modeParDefaut : "modifier" quand on
// vient du bouton "Modifier cond." de Suivi Production, "ajouter" quand on vient du bouton "Entrer" du Dashboard.
export function AlerteSurplusVrac({
  ligneId,
  code,
  nomChamp,
  quantiteInitiale,
  modeParDefaut,
}: {
  ligneId: number;
  code: string;
  nomChamp: string;
  quantiteInitiale: number | null;
  modeParDefaut: ModeQuantite;
}) {
  // Le vrac des codes choisis est lu en arriere-plan apres l'ouverture du formulaire (quelques secondes)
  const situation = useSituationVrac(ligneId, code);
  const racine = useRef<HTMLDivElement>(null);
  const [saisi, setSaisi] = useState<number>(quantiteInitiale ?? 0);
  const [mode, setMode] = useState<ModeQuantite>(modeParDefaut);

  useEffect(() => {
    const champ = racine.current?.closest("form")?.querySelector<HTMLInputElement>(`input[name="${nomChamp}"]`);
    if (!champ) return;
    const lire = () => setSaisi(Number(champ.value.replace(",", ".")) || 0);
    lire();
    champ.addEventListener("input", lire);
    champ.addEventListener("change", lire);
    return () => {
      champ.removeEventListener("input", lire);
      champ.removeEventListener("change", lire);
    };
  }, [nomChamp]);

  const correctionSansChangement = quantiteInitiale !== null && Math.abs(saisi - quantiteInitiale) < 1e-9;
  // Le choix Modifier / Ajouter n'existe que pour une fournee deja saisie dont on change le nombre de cartons
  const choixPossible = quantiteInitiale !== null && !correctionSansChangement && saisi > 0;
  const modification = choixPossible && mode === "modifier";
  const cartonsAjoutes = modification ? saisi - (quantiteInitiale ?? 0) : saisi;
  const message = correctionSansChangement || !situation ? null : messageVracInsuffisant(situation, cartonsAjoutes);

  const formater = (valeur: number) => valeur.toLocaleString("fr-FR", { maximumFractionDigits: 2 });

  return (
    <div ref={racine}>
      {choixPossible ? (
        <fieldset className="mt-3 grid gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
          <legend className="px-1 text-xs font-semibold text-slate-500">
            Cette fournee a deja {formater(quantiteInitiale ?? 0)} cartons : que veux-tu faire avec {formater(saisi)} ?
          </legend>
          <label className="flex items-start gap-2">
            <input
              type="radio"
              name="mode_quantite"
              value="modifier"
              checked={mode === "modifier"}
              onChange={() => setMode("modifier")}
              className="mt-1"
            />
            <span>
              <span className="font-semibold">Modifier cette fournee</span> : le total devient {formater(saisi)} cartons (
              {saisi - (quantiteInitiale ?? 0) >= 0
                ? `${formater(saisi - (quantiteInitiale ?? 0))} cartons en plus`
                : `${formater((quantiteInitiale ?? 0) - saisi)} cartons en moins`}
              )
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="radio"
              name="mode_quantite"
              value="ajouter"
              checked={mode === "ajouter"}
              onChange={() => setMode("ajouter")}
              className="mt-1"
            />
            <span>
              <span className="font-semibold">Ajouter une nouvelle fournee</span> de {formater(saisi)} cartons : le total devient{" "}
              {formater((quantiteInitiale ?? 0) + saisi)} cartons
            </span>
          </label>
        </fieldset>
      ) : null}
      {message ? (
        <p role="alert" className="mt-3 rounded-2xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
          {message}
        </p>
      ) : null}
    </div>
  );
}
