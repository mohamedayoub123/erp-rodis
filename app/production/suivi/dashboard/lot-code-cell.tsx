"use client";

import { useActionState, useState } from "react";
import { SubmitButton } from "@/app/_components/submit-button";
import type { ResultatRenommage } from "@/lib/renommer-code-ligne";
import { renameLotCodeAction } from "../actions-code-lot";

// Rendu uniquement pour un admin (voir renameLotCodeAction) - les autres
// utilisateurs voient le code en texte simple directement dans la page.
// L'action est importee ici (et non passee en prop a chaque ligne) : une
// reference d'action serveur recopiee dans ~1000 lignes alourdissait
// fortement la page.
// Code present sur d'autres lignes : la case demande "cette ligne seulement"
// ou "toutes les lignes" avant de changer quoi que ce soit.
export function LotCodeCell({ ligneId, code }: { ligneId: number; code: string }) {
  const [saisie, setSaisie] = useState(code);
  const [reponse, envoyer] = useActionState(async (_avant: ResultatRenommage, formData: FormData) => {
    const resultat = await renameLotCodeAction(formData);
    // affiche ici : apres un changement reussi la page se redessine et cette case disparait
    if (resultat && "avertissement" in resultat) window.alert(resultat.avertissement);
    return resultat;
  }, null);
  const [annulee, setAnnulee] = useState<ResultatRenommage>(null);
  const choix = reponse && reponse !== annulee && "choix" in reponse ? reponse.choix : null;

  return (
    <div className="flex flex-col items-start gap-1">
      <form action={envoyer} className="flex items-center gap-1">
        <input type="hidden" name="ligne_id" value={ligneId} />
        <input type="hidden" name="old_code" value={code} />
        <input
          type="text"
          name="new_code"
          value={saisie}
          onChange={(event) => setSaisie(event.target.value)}
          className="w-24 rounded border border-slate-200 px-1.5 py-0.5 text-xs text-slate-700 focus:border-sky-400 focus:outline-none"
        />
        <SubmitButton
          pendingLabel="..."
          className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600 hover:bg-slate-200"
        >
          OK
        </SubmitButton>
      </form>

      {reponse && "erreur" in reponse ? (
        <p role="alert" className="max-w-56 text-xs font-semibold text-red-700">
          {reponse.erreur}
        </p>
      ) : null}

      {choix ? (
        <form action={envoyer} className="w-56 rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs text-slate-700">
          <input type="hidden" name="ligne_id" value={ligneId} />
          <input type="hidden" name="old_code" value={code} />
          <input type="hidden" name="new_code" value={choix.nouveau} />
          <p>
            <strong>{code}</strong> est aussi sur {choix.autres.length > 1 ? `${choix.autres.length} autres lignes` : "une autre ligne"} :
          </p>
          <ul className="mt-1 list-disc pl-4 text-slate-600">
            {choix.autres.slice(0, 4).map((ligne, index) => (
              <li key={index}>{ligne}</li>
            ))}
            {choix.autres.length > 4 ? <li>et {choix.autres.length - 4} de plus</li> : null}
          </ul>
          <p className="mt-1">
            Mettre <strong>{choix.nouveau}</strong> sur :
          </p>
          <div className="mt-1 flex flex-col gap-1">
            <SubmitButton name="portee" value="ligne" pendingLabel="..." className="rounded bg-sky-700 px-2 py-1.5 font-semibold text-white">
              Cette ligne seulement
            </SubmitButton>
            <SubmitButton
              name="portee"
              value="toutes"
              pendingLabel="..."
              className="rounded border border-slate-300 bg-white px-2 py-1.5 font-semibold text-slate-700"
            >
              Toutes les lignes ({choix.autres.length + 1})
            </SubmitButton>
            <button
              type="button"
              onClick={() => {
                setAnnulee(reponse);
                setSaisie(code);
              }}
              className="px-2 py-1 text-slate-500 underline"
            >
              Annuler
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
