// La case « machines » de la statistique des articles plastiques.

import type { MachineArticle } from "@/lib/equipements-plastique";
import { modifierCavitesMachinePlastiqueAction, retirerMachinePlastiqueAction } from "@/app/_components/statistique-article-plastique-actions";
import { SubmitButton } from "@/app/_components/submit-button";
import { FormulaireAjoutMachinePlastique } from "@/app/_components/formulaire-ajout-machine-plastique";

// Machines d'un article : une LIGNE PAR MACHINE avec SES cavites (un article peut en avoir 3 ou plus qui travaillent en meme
// temps), et en dessous une ligne pour en ajouter une de plus (nom pris dans la liste Equipements + ses cavites).
export function CelluleMachines({
  articleId,
  machines,
  nbCavitesAvant,
  canEdit,
}: {
  articleId: number;
  machines: MachineArticle[];
  // nombre de cavites saisi AVANT l'arrivee des machines multiples (un seul nombre par article) : gardé visible tant que
  // l'article n'a aucune machine
  nbCavitesAvant: number | null;
  canEdit: boolean;
}) {
  if (!canEdit) {
    if (machines.length === 0) return <span className="text-slate-600">-</span>;
    return (
      <ul className="space-y-1">
        {machines.map((machine) => (
          <li key={machine.equipementId} className="rounded-md border border-slate-300 px-2 py-0.5 text-xs text-slate-700">
            <span className="font-semibold">{machine.nom}</span> - {machine.nbCavites ?? "?"} cavite(s)
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {machines.length > 0 ? (
        <ul className="space-y-1.5">
          {machines.map((machine) => (
            // key : la ligne se remet a jour apres OK
            <li
              key={`${machine.equipementId}-${machine.nbCavites ?? ""}`}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-300 bg-slate-50 px-2 py-1"
            >
              <span className="min-w-[3rem] text-sm font-semibold text-slate-900">{machine.nom}</span>
              <form action={modifierCavitesMachinePlastiqueAction} className="flex items-center gap-1">
                <input type="hidden" name="article_id" value={articleId} />
                <input type="hidden" name="equipement_id" value={machine.equipementId} />
                <input
                  type="number"
                  name="nb_cavites"
                  defaultValue={machine.nbCavites ?? ""}
                  placeholder="Cav."
                  min="1"
                  max="999"
                  step="1"
                  aria-label={`Cavites de ${machine.nom}`}
                  className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm outline-none"
                />
                <SubmitButton
                  pendingLabel="..."
                  className="rounded-full bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-slate-800"
                >
                  OK
                </SubmitButton>
              </form>
              <form action={retirerMachinePlastiqueAction}>
                <input type="hidden" name="article_id" value={articleId} />
                <input type="hidden" name="equipement_id" value={machine.equipementId} />
                <SubmitButton
                  pendingLabel="..."
                  className="rounded-full border border-red-200 px-2.5 py-1 text-xs font-semibold text-red-600 transition hover:bg-red-50"
                >
                  Retirer
                </SubmitButton>
              </form>
            </li>
          ))}
        </ul>
      ) : null}

      <FormulaireAjoutMachinePlastique articleId={articleId} aDesMachines={machines.length > 0} />

      {machines.length === 0 && nbCavitesAvant !== null ? (
        <p className="text-xs text-slate-400">Cavites saisies avant : {nbCavitesAvant}</p>
      ) : null}
    </div>
  );
}
