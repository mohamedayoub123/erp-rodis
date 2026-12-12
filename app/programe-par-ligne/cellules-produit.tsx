"use client";

// Les cases d'une ligne de la grille : produit, quantites, maximum possible, programme.

import type { ArticleOption } from "./types-grille";
import type { MachineCapacite } from "@/lib/machine-capacite";
import { computeMaxPossible, type QuantitesLigne, formatHeures } from "@/lib/programme-auto-quantites";
import { useState, useMemo } from "react";
import { typeAccepte } from "@/lib/machine-type-produit";

// "Max possible" (le plus limitant des 2 machines) : calcul dans
// lib/programme-auto-quantites.ts (computeMaxPossible), partage avec le remplissage
// automatique de Qt carton / Vrac a fabriquer plus bas.
export function MaxPossibleCell({
  article,
  machineConditionnementId,
  machineFabricationId,
  capacites,
}: {
  article: ArticleOption | null;
  machineConditionnementId: number | null;
  machineFabricationId: number | null;
  capacites: Map<string, MachineCapacite>;
}) {
  const result = computeMaxPossible(article, machineConditionnementId, machineFabricationId, capacites);

  if (!result) {
    return <td className="px-4 py-3 text-xs text-slate-400">-</td>;
  }

  const label =
    result.limitant === "les deux"
      ? "Conditionnement + Fabrication"
      : result.limitant === "conditionnement"
        ? "Conditionnement"
        : "Fabrication";

  return (
    <td className="px-4 py-3 text-xs">
      <p className="font-semibold text-slate-800">
        {Math.round(result.maxKg).toLocaleString("fr-FR")} kg
        {result.maxCarton !== null ? ` - ${result.maxCarton.toLocaleString("fr-FR")} carton(s)` : ""}
      </p>
      <p className="text-slate-400">limite par {label}</p>
    </td>
  );
}

// Utilisee aussi par la Planification : seuls id et label comptent (d'ou le type generique)
export function ProduitCell<T extends { id: number; label: string } = ArticleOption>({
  articles,
  initialLabel,
  onSelect,
  autoFocus = false,
}: {
  articles: T[];
  initialLabel?: string;
  onSelect: (article: T | null, texte: string) => void;
  // Le curseur est dans la case des l'affichage (la case apparait quand on clique "Changer l'article")
  autoFocus?: boolean;
}) {
  const [value, setValue] = useState(initialLabel || "");
  const [showDropdown, setShowDropdown] = useState(false);
  const [rawHighlightedIndex, setRawHighlightedIndex] = useState(-1);

  const filtered = useMemo(() => {
    const words = value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return articles.slice(0, 50);

    return articles.filter((article) => {
      const label = article.label.toLowerCase();
      return words.every((word) => label.includes(word));
    });
  }, [value, articles]);

  // La liste change a chaque frappe : un index reste hors bornes -> rien en surbrillance (valeur derivee au
  // rendu, comme ProduitPickerField)
  const highlightedIndex = rawHighlightedIndex < filtered.length ? rawHighlightedIndex : -1;

  function choisir(article: T) {
    setValue(article.label);
    onSelect(article, article.label);
    setShowDropdown(false);
  }

  // Clavier : fleche bas / haut pour descendre / monter dans les suggestions, Entree pour choisir celle qui est
  // en surbrillance, Echap pour fermer. La fleche bas rouvre la liste si elle est fermee.
  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" && !showDropdown) {
      event.preventDefault();
      setShowDropdown(true);
      return;
    }
    if (!showDropdown || filtered.length === 0) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setRawHighlightedIndex((highlightedIndex + 1) % filtered.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setRawHighlightedIndex(highlightedIndex <= 0 ? filtered.length - 1 : highlightedIndex - 1);
    } else if (event.key === "Enter" && highlightedIndex >= 0) {
      event.preventDefault();
      choisir(filtered[highlightedIndex]);
    } else if (event.key === "Escape") {
      setShowDropdown(false);
    }
  }

  return (
    <div className="relative">
      <input
        type="text"
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
          setShowDropdown(true);
          onSelect(null, event.target.value);
        }}
        onFocus={() => setShowDropdown(true)}
        onBlur={() => setTimeout(() => setShowDropdown(false), 150)}
        onKeyDown={handleKeyDown}
        placeholder="Ecris puis choisis..."
        autoComplete="off"
        autoFocus={autoFocus}
        className="w-full min-w-[14rem] rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none"
      />
      {showDropdown && filtered.length > 0 ? (
        <div className="absolute left-0 top-full z-50 mt-1 max-h-64 w-full min-w-[18rem] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.12)]">
          {filtered.map((article, index) => (
            <button
              key={article.id}
              type="button"
              // la suggestion en surbrillance reste visible quand on descend avec les fleches dans une longue liste
              ref={(element) => {
                if (element && index === highlightedIndex) element.scrollIntoView({ block: "nearest" });
              }}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setRawHighlightedIndex(index)}
              onClick={() => choisir(article)}
              className={`block w-full px-3 py-2 text-left text-sm ${
                index === highlightedIndex ? "bg-sky-100 text-sky-900" : "text-slate-800 hover:bg-slate-100"
              }`}
            >
              {article.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// Champ libre, independant du code MB1/MB2/MB3 auto-genere au Save - ce
// que l'utilisateur ecrit ici est sauvegarde tel quel, jamais remplace.
export function ProgrameCell({
  initialValue,
  onChange,
}: {
  initialValue?: string;
  onChange: (value: string) => void;
}) {
  const [value, setValue] = useState(initialValue || "");

  return (
    <input
      type="text"
      value={value}
      onChange={(event) => {
        setValue(event.target.value);
        onChange(event.target.value);
      }}
      placeholder="Ecris ici..."
      className="w-32 rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none"
    />
  );
}

// Qt carton = (vrac a fabriquer / contenance de l'article) / piece par
// carton de l'article, toujours arrondi au carton SUPERIEUR : calcul dans
// lib/programme-auto-quantites.ts (computeQtCarton). Ex: Lait White Secret
// 500ml (contenance 0.5), piece par carton 24, vrac saisi 3000 ->
// 3000/0.5 = 6000 pieces -> 6000/24 = 250 cartons.
//
// Produit et Vrac sont pilotes par le tableau (etat remonte, voir
// ProgrammeLigneTable) : Qt carton et Vrac viennent de repartirJournee
// (lib/programme-auto-quantites.ts) - les articles d'une meme chaine se
// partagent ses 8 h, et un vrac saisi a la main reste prioritaire.
export function LigneRowCells({
  articles,
  machineTypeProduit,
  selectedArticle,
  texteProduit,
  quantites,
  batchs,
  alerte,
  alerteDouce,
  onSelectArticle,
  onVracChange,
}: {
  articles: ArticleOption[];
  // Types acceptes par la machine Conditionnement de cette ligne - liste
  // vide = machine pas encore configuree, aucune restriction (evite de
  // bloquer une ligne existante juste parce que personne n'a encore rempli
  // type_produit sur cette machine).
  machineTypeProduit: string[];
  selectedArticle: ArticleOption | null;
  // Texte remis par le brouillon dans la case Produit (au premier affichage)
  texteProduit?: string;
  quantites: QuantitesLigne;
  // Nombre de batchs du vrac sur la machine Fabrication choisie (Max = taille d'un batch)
  batchs: { nombre: number; max: number } | null;
  // Message en rouge quand la machine Fabrication choisie ne peut pas fabriquer cette quantite (hors Min / Max)
  alerte: string | null;
  // Vrac ecrit a la main : le message est une information (orange), pas un refus (rouge)
  alerteDouce: boolean;
  onSelectArticle: (article: ArticleOption | null, texte: string) => void;
  onVracChange: (next: string) => void;
}) {
  const { qtCarton, vracInput, minutes } = quantites;

  // Interdit de choisir un article que cette machine ne sait pas produire -
  // filtre la liste elle-meme (jamais juste desactivee/avertie).
  const compatibleArticles =
    machineTypeProduit.length > 0
      ? articles.filter((article) => typeAccepte(machineTypeProduit, article.type))
      : articles;

  return (
    <>
      <td className="px-4 py-3 text-slate-700">{selectedArticle?.type || "-"}</td>
      <td className="px-4 py-3">
        <ProduitCell
          articles={compatibleArticles}
          initialLabel={texteProduit ?? selectedArticle?.label}
          onSelect={onSelectArticle}
        />
      </td>
      <td className="px-4 py-3 text-slate-700">
        {qtCarton !== null ? Math.round(qtCarton).toLocaleString("fr-FR") : "-"}
      </td>
      <td className="px-4 py-3">
        <input
          type="text"
          inputMode="decimal"
          value={vracInput}
          onChange={(event) => onVracChange(event.target.value)}
          placeholder="Ex: 3000"
          title="Rempli automatiquement avec ce que la chaine peut produire en 8 h (les articles d'une meme chaine se partagent les 8 h). Tu peux le changer : la Qt carton suit et les autres articles de la chaine se recalculent. Le calcul automatique est par 50 kg ; ce que tu ecris a la main est garde tel quel (560 reste 560), meme sous le Min."
          className={`w-28 rounded-xl border px-3 py-2 text-sm outline-none ${
            !alerte
              ? "border-slate-200"
              : alerteDouce
                ? "border-amber-400 bg-amber-50 font-semibold text-amber-800"
                : "border-red-500 bg-red-50 font-semibold text-red-700"
          }`}
        />
        {alerte ? (
          <p className={`mt-1 max-w-[14rem] text-[11px] font-semibold ${alerteDouce ? "text-amber-700" : "text-red-600"}`}>{alerte}</p>
        ) : null}
        {minutes != null ? <p className="mt-1 text-[11px] text-slate-500">{formatHeures(minutes)} de chaine</p> : null}
        {batchs ? (
          <p className="text-[11px] text-slate-500">
            {batchs.nombre} batch{batchs.nombre > 1 ? "s" : ""} de {batchs.max.toLocaleString("fr-FR")} kg max
          </p>
        ) : null}
      </td>
    </>
  );
}
