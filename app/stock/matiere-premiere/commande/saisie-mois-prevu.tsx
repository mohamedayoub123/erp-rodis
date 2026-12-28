// Case ETD ou ETA d'un dossier : le mois et l'annee choisis a la main, puis OK.

import { SubmitButton } from "@/app/_components/submit-button";
import { MOIS_NOMS, moisLabel } from "@/lib/mois";
import { updateDossierMpMoisPrevuAction } from "./actions-modification";

export function SaisieMoisPrevu({
  champ,
  valeur,
  nDoss4d,
  nDossErp,
  modifiable,
}: {
  champ: "etd" | "eta";
  // "aaaa-mm-jj" ou null
  valeur: string | null;
  nDoss4d: string | null;
  nDossErp: string | null;
  modifiable: boolean;
}) {
  const texte = valeur ? moisLabel(valeur.slice(0, 7)) : "-";
  if (!modifiable) return <span className="whitespace-nowrap text-slate-600">{texte}</span>;

  // Annee en cours proposee d'avance : il ne reste qu'a choisir le mois
  const anneeCourante = new Date().getFullYear();
  const annee = valeur ? Number(valeur.slice(0, 4)) : anneeCourante;
  const annees = [...new Set([anneeCourante - 1, anneeCourante, anneeCourante + 1, anneeCourante + 2, annee])].sort();
  const nom = champ.toUpperCase();
  const classeListe = "rounded-full border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-700 outline-none";

  return (
    <>
      {/* La cle remet les listes sur la valeur enregistree apres "OK" */}
      <form key={valeur ?? ""} action={updateDossierMpMoisPrevuAction} className="no-print flex flex-nowrap items-center gap-1.5">
        <input type="hidden" name="n_doss_4d" value={nDoss4d ?? ""} />
        <input type="hidden" name="n_doss_erp" value={nDossErp ?? ""} />
        <input type="hidden" name="champ" value={champ} />
        <select name="mois" defaultValue={valeur ? String(Number(valeur.slice(5, 7))) : ""} aria-label={`${nom} : mois`} className={classeListe}>
          <option value="">Mois</option>
          {MOIS_NOMS.map((libelle, index) => (
            <option key={libelle} value={index + 1}>
              {libelle}
            </option>
          ))}
        </select>
        <select name="annee" defaultValue={String(annee)} aria-label={`${nom} : annee`} className={classeListe}>
          {annees.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
        <SubmitButton className="shrink-0 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
          OK
        </SubmitButton>
      </form>
      <span className="print-only text-slate-600">{texte}</span>
    </>
  );
}
