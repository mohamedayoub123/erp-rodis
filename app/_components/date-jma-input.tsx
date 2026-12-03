"use client";

import { useRef, useState } from "react";
import { useRestaurationBrouillon } from "./brouillon-formulaire";

// Jour / Mois (nomme) / Annee separes - un champ date natif affiche
// l'ordre jour/mois selon la langue du navigateur, ce qui a deja cause une
// vraie erreur (10 aout saisi comme 8 octobre). Le mois en toutes lettres
// retire toute ambiguite.
export const MOIS_OPTIONS = [
  { value: "01", label: "Janvier" },
  { value: "02", label: "Fevrier" },
  { value: "03", label: "Mars" },
  { value: "04", label: "Avril" },
  { value: "05", label: "Mai" },
  { value: "06", label: "Juin" },
  { value: "07", label: "Juillet" },
  { value: "08", label: "Aout" },
  { value: "09", label: "Septembre" },
  { value: "10", label: "Octobre" },
  { value: "11", label: "Novembre" },
  { value: "12", label: "Decembre" },
];

export const ANNEE_OPTIONS = [
  "2024",
  "2025",
  "2026",
  "2027",
  "2028",
  "2029",
  "2030",
  "2031",
  "2032",
  "2033",
  "2034",
  "2035",
  "2036",
  "2037",
  "2038",
  "2039",
  "2040",
];

// smartEntryDateDefault a demenage dans lib/smart-entry-date-default.ts -
// un export de fichier "use client" ne peut pas etre appele depuis du code
// serveur (bug reel confirme : Conditionnement/Emballage l'appelaient
// directement dans leur rendu, page cassee - voir ce nouveau fichier).

function splitIso(value: string) {
  const [year = "", month = "", day = ""] = (value || "").slice(0, 10).split("-");
  return { year, month, day };
}

// Saisie "annee fixee" (Entrer Fabrication / Conditionnement / Emballage / Test labo) : l'annee est celle d'aujourd'hui et ne se tape plus,
// le mois est celui d'aujourd'hui (modifiable), seul le jour se tape - fini les dates en 2027 ou 2029 par faute de frappe.
function anneeCourante() {
  return String(new Date().getFullYear());
}

function moisCourant() {
  return String(new Date().getMonth() + 1).padStart(2, "0");
}

function joursDuMois(year: string, month: string) {
  const annee = Number(year);
  const mois = Number(month);
  return annee && mois ? new Date(annee, mois, 0).getDate() : 31;
}

// Jour / mois / annee de depart : une date deja enregistree est reprise telle quelle ; sinon mois et annee du jour (jour vide).
function departAnneeFixe(value: string) {
  const parts = splitIso(value);
  return { day: parts.day, month: parts.month || moisCourant(), year: parts.year || anneeCourante() };
}

// Annees proposees quand une date DEJA enregistree n'est pas de l'annee en cours (ex: 2027 par erreur) : on peut la ramener a l'annee
// en cours, mais jamais choisir une autre annee. Un seul choix = annee affichee sans liste.
function anneesAutorisees(anneeDepart: string) {
  return [...new Set([anneeDepart, anneeCourante()].filter(Boolean))].sort();
}

function combine(day: string, month: string, year: string) {
  return day && month && year
    ? `${year.padStart(4, "0")}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`
    : "";
}

const fieldClass = "rounded-2xl border border-slate-200 px-3 py-3 text-sm outline-none";

function DateJmaFields({
  day,
  month,
  year,
  onDay,
  onMonth,
  onYear,
  required,
  anneesFixes,
}: {
  day: string;
  month: string;
  year: string;
  onDay: (value: string) => void;
  onMonth: (value: string) => void;
  onYear: (value: string) => void;
  required?: boolean;
  // Defini = annee fixee : une seule valeur = simple affichage, 2 valeurs = liste limitee a ces 2 annees (correction d'une ancienne date)
  anneesFixes?: string[];
}) {
  return (
    <div className="flex gap-2">
      <input
        type="number"
        min="1"
        max={anneesFixes ? joursDuMois(year, month) : 31}
        placeholder="JJ"
        value={day}
        onChange={(event) => onDay(event.target.value)}
        required={required}
        className={`w-16 ${fieldClass}`}
      />
      <select
        value={month}
        onChange={(event) => onMonth(event.target.value)}
        required={required}
        className={fieldClass}
      >
        <option value="">Mois</option>
        {MOIS_OPTIONS.map((mois) => (
          <option key={mois.value} value={mois.value}>
            {mois.label}
          </option>
        ))}
      </select>
      {anneesFixes && anneesFixes.length <= 1 ? (
        <span
          title="L'annee est fixee a l'annee en cours"
          className="flex w-24 items-center justify-center rounded-2xl border border-slate-200 bg-slate-100 px-3 py-3 text-sm font-semibold text-slate-700"
        >
          {year}
        </span>
      ) : (
        <select
          value={year}
          onChange={(event) => onYear(event.target.value)}
          required={required}
          className={`w-24 ${fieldClass}`}
        >
          {anneesFixes ? null : <option value="">AAAA</option>}
          {(anneesFixes ?? ANNEE_OPTIONS).map((anneeValue) => (
            <option key={anneeValue} value={anneeValue}>
              {anneeValue}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

// Variante controlee (value/onChange, comme un input normal) - pour un
// champ pilote par un state du composant parent.
//
// Garde jour/mois/annee en etat local (au lieu de les deriver de `value` a
// chaque rendu) : tant que les 3 ne sont pas remplis, combine() renvoie ""
// donc `value` ne bouge jamais - un composant purement derive de `value`
// perd alors ce qui vient d'etre tape des que l'utilisateur passe au champ
// suivant. L'etat local garde la saisie partielle visible ; `value` n'est
// remis a jour vers le parent qu'une fois les 3 champs remplis.
export function DateJmaInput({
  value,
  onChange,
  required,
  anneeFixe,
}: {
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  // Annee en cours non modifiable, mois en cours par defaut (modifiable), on tape seulement le jour
  anneeFixe?: boolean;
}) {
  const depart = (valeur: string) => (anneeFixe ? departAnneeFixe(valeur) : splitIso(valeur));
  const [day, setDay] = useState(() => depart(value).day);
  const [month, setMonth] = useState(() => depart(value).month);
  const [year, setYear] = useState(() => depart(value).year);
  const [anneesFixes] = useState(() => (anneeFixe ? anneesAutorisees(depart(value).year) : undefined));

  // Resynchronise l'etat local si `value` change depuis l'exterieur (ex:
  // remise a zero du formulaire apres "Valider entree") - "adjusting state
  // during render" via un useState de comparaison (pattern documente par
  // React), pas une ref : lire/ecrire une ref pendant le rendu est interdit
  // (erreur reelle corrigee : react-hooks/refs).
  const [lastValue, setLastValue] = useState(value);
  if (lastValue !== value) {
    setLastValue(value);
    const next = depart(value);
    if (next.day !== day) setDay(next.day);
    if (next.month !== month) setMonth(next.month);
    if (next.year !== year) setYear(next.year);
  }

  return (
    <DateJmaFields
      day={day}
      month={month}
      year={year}
      onDay={(next) => {
        setDay(next);
        onChange(combine(next, month, year));
      }}
      onMonth={(next) => {
        setMonth(next);
        onChange(combine(day, next, year));
      }}
      onYear={(next) => {
        setYear(next);
        onChange(combine(day, month, next));
      }}
      required={required}
      anneesFixes={anneesFixes}
    />
  );
}

// Variante pour formulaire natif (name/defaultValue + input cache) - pour
// un <form action={serverAction}> sans state cote parent (Server Component).
export function DateJmaFormField({
  name,
  defaultValue,
  required,
  anneeFixe,
}: {
  name: string;
  defaultValue?: string | null;
  required?: boolean;
  // Annee en cours non modifiable, mois en cours par defaut (modifiable), on tape seulement le jour
  anneeFixe?: boolean;
}) {
  const initial = anneeFixe ? departAnneeFixe(defaultValue || "") : splitIso(defaultValue || "");
  const [anneesFixes] = useState(() => (anneeFixe ? anneesAutorisees(initial.year) : undefined));
  const [day, setDay] = useState(initial.day);
  const [month, setMonth] = useState(initial.month);
  const [year, setYear] = useState(initial.year);
  const value = combine(day, month, year);
  const racine = useRef<HTMLDivElement>(null);

  // Date remise de l'exterieur (brouillon du formulaire, fiche en direct) : jour / mois / annee reprennent la date recue
  useRestaurationBrouillon(racine, (nomChamp, valeurs) => {
    if (nomChamp !== name) return false;
    const recu = splitIso(valeurs[0] ?? "");
    if (!recu.year || !recu.month || !recu.day) {
      // Date pas encore complete chez l'autre (jour pas encore tape) : seul le jour est vide
      setDay("");
      return true;
    }
    setDay(recu.day);
    setMonth(recu.month);
    setYear(recu.year);
    return true;
  });

  return (
    <div ref={racine} className="flex items-center gap-2">
      {/* data-brouillon : repris par le brouillon et la fiche en direct (la date complete est dans ce champ cache) */}
      <input type="hidden" name={name} value={value} data-brouillon="" />
      <DateJmaFields
        day={day}
        month={month}
        year={year}
        onDay={setDay}
        onMonth={setMonth}
        onYear={setYear}
        required={required}
        anneesFixes={anneesFixes}
      />
    </div>
  );
}
