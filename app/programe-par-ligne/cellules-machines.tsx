"use client";

// Les cases machines et plateforme d'une ligne de la grille.

import { useState } from "react";
import type { FabricationMachineOption, LigneRow } from "./types-grille";
import { typeAccepte } from "@/lib/machine-type-produit";

function PlateformeCell({
  initialValue,
  onChange,
}: {
  initialValue?: "M" | "A" | null;
  onChange: (value: string) => void;
}) {
  const [selected, setSelected] = useState<"M" | "A" | null>(initialValue ?? null);

  return (
    <div className="flex gap-2">
      {(["M", "A"] as const).map((option) => (
        <button
          key={option}
          type="button"
          onClick={() => {
            const next = selected === option ? null : option;
            setSelected(next);
            onChange(next || "");
          }}
          className={`h-9 w-9 rounded-xl border text-sm font-bold transition ${
            selected === option
              ? "border-sky-600 bg-sky-600 text-white"
              : "border-slate-200 bg-white text-slate-600 hover:border-slate-400"
          }`}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

// Categorie machine Fabrication (Automatique/Manuel/Semi auto, voir
// machines.zone) -> valeur Plateforme (M/A) deduite automatiquement des
// qu'une machine Fabrication est choisie. "Semi auto" compte comme "M"
// (Manuel) - demande explicite : avant, elle ne forcait rien et finissait
// par tomber sur "A" par defaut, ce qui n'est pas le comportement voulu.
function plateformeFromCategorie(categorie: string | null): "M" | "A" | null {
  const value = (categorie || "").trim().toLowerCase();
  if (value === "automatique") return "A";
  if (value === "manuel" || value === "semi auto") return "M";
  return null;
}

// Categorie machine Fabrication -> Plateforme (M/A) deduit + le `<select>`
// lui-meme. Le remount de PlateformeCell (voir plus bas, "key" liee a la
// machine choisie) applique la valeur deduite une seule fois au changement
// de machine, sans reimposer la meme valeur a chaque re-render - reste
// re-togglable a la main ensuite.
function MachineFabricationSelect({
  fabricationMachines,
  typeArticle,
  value,
  alerte,
  alerteDouce,
  onChange,
}: {
  fabricationMachines: FabricationMachineOption[];
  typeArticle: string;
  value: number | null;
  // Message quand cette machine ne peut pas fabriquer la quantite : le selecteur passe en rouge
  // (orange quand le vrac est ecrit a la main : accepte)
  alerte: string | null;
  alerteDouce: boolean;
  onChange: (machineId: number | null, categorie: string | null) => void;
}) {
  // Sans article choisi : toutes les machines. Avec un type choisi : SEULES
  // les machines compatibles apparaissent (jamais juste desactivees) -
  // demande explicite ("il faut m'interdire de produire autre chose").
  const options = typeArticle
    ? fabricationMachines.filter((m) => typeAccepte(m.typeProduit, typeArticle))
    : fabricationMachines;

  return (
    <select
      value={value ?? ""}
      onChange={(event) => {
        const nextId = event.target.value ? Number(event.target.value) : null;
        const nextMachine = fabricationMachines.find((m) => m.id === nextId) ?? null;
        onChange(nextId, nextMachine?.categorie ?? null);
      }}
      title={alerte ?? undefined}
      className={`w-40 rounded-xl border px-3 py-2 text-sm outline-none ${
        !alerte
          ? "border-slate-200"
          : alerteDouce
            ? "border-amber-400 bg-amber-50 font-semibold text-amber-800"
            : "border-red-500 bg-red-50 font-semibold text-red-700"
      }`}
    >
      <option value="">Choisir...</option>
      {options.map((machine) => (
        <option key={machine.id} value={machine.id}>
          {machine.nom}
        </option>
      ))}
    </select>
  );
}

// Machine Fabrication + Plateforme dans 2 colonnes separees (comme demande)
// mais un seul etat reactif partage : choisir une machine deduit Plateforme
// automatiquement (remount de PlateformeCell via sa key), tout en restant
// re-togglable a la main ensuite.
export function MachineFabricationAndPlateformeCells({
  fabricationMachines,
  typeArticle,
  initialMachineFabricationId,
  initialPlateforme,
  alerte,
  alerteDouce,
  onUpdate,
}: {
  fabricationMachines: FabricationMachineOption[];
  typeArticle: string;
  initialMachineFabricationId?: number | null;
  initialPlateforme?: string | null;
  alerte: string | null;
  alerteDouce: boolean;
  onUpdate: (partial: { machineFabricationId?: number | null; plateforme?: string }) => void;
}) {
  const [machineFabricationId, setMachineFabricationId] = useState<number | null>(
    initialMachineFabricationId ?? null
  );
  const [categorie, setCategorie] = useState<string | null>(null);

  return (
    <>
      <td className="px-4 py-3">
        <MachineFabricationSelect
          fabricationMachines={fabricationMachines}
          typeArticle={typeArticle}
          value={machineFabricationId}
          alerte={alerte}
          alerteDouce={alerteDouce}
          onChange={(nextId, nextCategorie) => {
            setMachineFabricationId(nextId);
            setCategorie(nextCategorie);
            const deduced = plateformeFromCategorie(nextCategorie);
            onUpdate({
              machineFabricationId: nextId,
              ...(deduced ? { plateforme: deduced } : {}),
            });
          }}
        />
      </td>
      <td className="px-4 py-3">
        <PlateformeCell
          key={machineFabricationId ?? "none"}
          initialValue={(plateformeFromCategorie(categorie) ?? initialPlateforme ?? null) as "M" | "A" | null}
          onChange={(value) => onUpdate({ plateforme: value })}
        />
      </td>
    </>
  );
}

// Machine Conditionnement modifiable par ligne - liste limitee aux machines
// de la MEME zone (demande explicite : "si le zone est b1z1... je choisis
// les chaines de cette zone seulement"). La zone elle-meme reste fixe, seule
// la machine a l'interieur peut changer.
export function MachineConditionnementSelect({
  options,
  value,
  onChange,
}: {
  options: LigneRow[];
  value: number;
  onChange: (machine: LigneRow) => void;
}) {
  return (
    <select
      value={value}
      onChange={(event) => {
        const nextId = Number(event.target.value);
        const nextMachine = options.find((m) => m.machineId === nextId);
        if (nextMachine) onChange(nextMachine);
      }}
      className="w-40 rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none"
    >
      {options.map((m) => (
        <option key={m.machineId} value={m.machineId}>
          {m.chaine}
        </option>
      ))}
    </select>
  );
}
