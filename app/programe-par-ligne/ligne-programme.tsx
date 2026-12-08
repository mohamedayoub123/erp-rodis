"use client";

// Une ligne de la grille « Programme par ligne ».

import type { LigneRow, ArticleOption, FabricationMachineOption, EtatLigne, RowState } from "./types-grille";
import type { MachineCapacite } from "@/lib/machine-capacite";
import { type QuantitesLigne, capaciteBatch, TOLERANCE_CARTON, verifierQuantiteFabrication, limitesBatch, vracSaisiPar50 } from "@/lib/programme-auto-quantites";
import { PAS_VRAC } from "@/lib/vrac-par-50";
import { useState } from "react";
import { MachineConditionnementSelect, MachineFabricationAndPlateformeCells } from "./cellules-machines";
import { LigneRowCells, MaxPossibleCell, ProgrameCell } from "./cellules-produit";

export function ProgrammeRow({
  zoneLabel,
  zoneMachineOptions,
  defaultMachine,
  canChangerMachine,
  articles,
  fabricationMachines,
  machineCapacites,
  etat,
  quantites,
  prefillTypeArticle,
  prefillMachineFabricationId,
  prefillPlateforme,
  prefillProgramme,
  texteProduitInitial,
  isLast,
  subRowCount,
  onAddSubRow,
  onRemoveSubRow,
  onEtat,
  onUpdate,
}: {
  zoneLabel: string;
  zoneMachineOptions: LigneRow[];
  defaultMachine: LigneRow;
  // "Changer Machine Conditionnement" (permission admin) - sans elle, la
  // machine reste affichee en texte fixe, comme avant (comportement par
  // defaut demande : "si je ecrit une fois il faut qu'il reste toujours la
  // meme").
  canChangerMachine: boolean;
  articles: ArticleOption[];
  fabricationMachines: FabricationMachineOption[];
  machineCapacites: Map<string, MachineCapacite>;
  // Etat des quantites de cette ligne (produit, vrac saisi, machine Fabrication) et leur resultat : portes par
  // le tableau, car les articles d'une meme chaine se partagent ses 8 h (voir repartirJournee)
  etat: EtatLigne;
  quantites: QuantitesLigne;
  prefillTypeArticle?: string | null;
  prefillMachineFabricationId?: number | null;
  prefillPlateforme?: string | null;
  prefillProgramme?: string | null;
  texteProduitInitial?: string;
  isLast: boolean;
  subRowCount: number;
  onAddSubRow: () => void;
  onRemoveSubRow: () => void;
  onEtat: (partial: Partial<EtatLigne>) => void;
  onUpdate: (partial: Partial<RowState>) => void;
}) {
  // Reactif (pas seulement dans rowsRef, qui ne redeclenche pas de rendu) -
  // le picker Machine Fabrication doit se filtrer en direct des que le
  // Produit change sur cette meme ligne.
  const [typeArticle, setTypeArticle] = useState(prefillTypeArticle || "");
  // Machine Conditionnement modifiable (demande explicite) - part du
  // positionnement par defaut de la grille, reste changeable ensuite parmi
  // les machines de la meme zone.
  const [machine, setMachine] = useState<LigneRow>(defaultMachine);
  // Incremente a chaque changement de machine (jamais au 1er rendu) pour
  // forcer un remontage "propre" de LigneRowCells qui vide le Produit/Vrac
  // choisis avant (potentiellement incompatibles avec la nouvelle machine) -
  // le prefill historique ne doit s'appliquer qu'une seule fois, au tout
  // premier rendu.
  const [resetToken, setResetToken] = useState(0);
  // Texte remis par le brouillon dans la case Produit ; oublie des qu'on change de machine (la case se vide)
  const [texteProduit, setTexteProduit] = useState(texteProduitInitial);
  // Produit, vrac saisi et machine Fabrication de cette ligne viennent du tableau (etat remonte) : ce sont
  // eux qui servent a partager les 8 h de la chaine entre ses articles (repartirJournee).
  const articleChoisi = etat.articleId != null ? articles.find((a) => a.id === etat.articleId) ?? null : null;
  const maxBatch = capaciteBatch(articleChoisi, etat.machineFabricationId, machineCapacites);
  const batchs =
    maxBatch && quantites.vrac && quantites.vrac > 0
      ? { nombre: Math.ceil(quantites.vrac / maxBatch - TOLERANCE_CARTON), max: maxBatch }
      : null;
  // La machine Fabrication choisie ne peut pas fabriquer cette quantite (hors Min / Max d'un batch) : le vrac et
  // la machine passent en rouge avec le message
  const alerteFabrication = verifierQuantiteFabrication(
    quantites.vrac,
    limitesBatch(articleChoisi, etat.machineFabricationId, machineCapacites)
  );

  function handleSelectArticle(article: ArticleOption | null, texte: string) {
    // Qt carton et Vrac sont recalcules par le tableau (capacite de la chaine partagee entre ses articles)
    onEtat({ articleId: article?.id ?? null });
    handleUpdate({
      articleId: article?.id ?? null,
      produit: article?.label ?? "",
      produitTexte: texte,
      typeArticle: article?.type ?? "",
    });
  }

  // Ecrire le vrac a la main le rend prioritaire (jamais remplace par le calcul) ; le vider rend la main
  // au calcul automatique.
  function handleVracChange(next: string) {
    onEtat({ vracInput: next, vracManuel: next.trim() !== "" });
  }

  // En quittant la case, le vrac ecrit passe au multiple de 50 (sauf les tres petites cuves, Max sous 50 kg)
  function handleVracBlur() {
    if (!etat.vracManuel) return;
    const petiteCuve = [articleChoisi?.maxVracAuto, articleChoisi?.vracMaxManuel].map(Number).find((max) => max > 0 && max < PAS_VRAC);
    const arrondi = vracSaisiPar50(etat.vracInput, maxBatch ?? petiteCuve ?? null);
    if (arrondi) onEtat({ vracInput: arrondi, vracManuel: true });
  }

  function handleUpdate(partial: Partial<RowState>) {
    if (partial.typeArticle !== undefined) setTypeArticle(partial.typeArticle);
    // La machine Fabrication peut arrondir le vrac en batchs entiers
    if (partial.machineFabricationId !== undefined) onEtat({ machineFabricationId: partial.machineFabricationId });
    onUpdate(partial);
  }

  return (
    <tr className="border-t border-slate-100 align-top">
      <td className="px-4 py-3 font-medium text-slate-900">{zoneLabel}</td>
      <td className="px-4 py-3">
        {canChangerMachine ? (
          <MachineConditionnementSelect
            options={zoneMachineOptions}
            value={machine.machineId}
            onChange={(nextMachine) => {
              setMachine(nextMachine);
              setResetToken((token) => token + 1);
              setTexteProduit(undefined);
              onEtat({ machineId: nextMachine.machineId, articleId: null, vracInput: "", vracManuel: false });
              handleUpdate({
                machineId: nextMachine.machineId,
                chaine: nextMachine.chaine,
                articleId: null,
                produit: "",
                produitTexte: "",
                typeArticle: "",
                vracAFabriquer: null,
                qtCarton: null,
              });
            }}
          />
        ) : (
          <span className="font-medium text-slate-900">{machine.chaine}</span>
        )}
      </td>
      <td className="px-4 py-3 text-slate-700">{machine.typeProduit.join(", ") || "-"}</td>
      <LigneRowCells
        key={resetToken}
        articles={articles}
        machineTypeProduit={machine.typeProduit}
        selectedArticle={articleChoisi}
        texteProduit={texteProduit}
        quantites={quantites}
        batchs={batchs}
        alerte={alerteFabrication}
        onSelectArticle={handleSelectArticle}
        onVracChange={handleVracChange}
        onVracBlur={handleVracBlur}
      />
      <MachineFabricationAndPlateformeCells
        fabricationMachines={fabricationMachines}
        typeArticle={typeArticle}
        initialMachineFabricationId={prefillMachineFabricationId}
        initialPlateforme={prefillPlateforme}
        alerte={alerteFabrication}
        onUpdate={handleUpdate}
      />
      <MaxPossibleCell
        article={articleChoisi}
        machineConditionnementId={machine.machineId}
        machineFabricationId={etat.machineFabricationId}
        capacites={machineCapacites}
      />
      <td className="px-4 py-3">
        <ProgrameCell
          initialValue={prefillProgramme || undefined}
          onChange={(value) => onUpdate({ programe: value })}
        />
      </td>
      <td className="px-4 py-3">
        {isLast ? (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onAddSubRow}
              title="Ajouter un article sur cette chaine"
              className="h-9 w-9 rounded-xl border border-slate-200 bg-white text-lg font-bold text-slate-600 hover:border-slate-400"
            >
              +
            </button>
            {subRowCount > 1 ? (
              <button
                type="button"
                onClick={onRemoveSubRow}
                className="rounded-xl border border-red-200 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50"
              >
                Annuler
              </button>
            ) : null}
          </div>
        ) : null}
      </td>
    </tr>
  );
}
