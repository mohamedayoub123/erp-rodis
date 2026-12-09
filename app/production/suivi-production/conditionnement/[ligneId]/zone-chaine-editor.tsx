"use client";

import { useState, useTransition } from "react";
import { updateLigneZoneChaineAction } from "../../actions-conditionnement";
import { EVENEMENT_AUTORISATIONS } from "@/app/_components/panneau-autorisations";

type Option = { zone: string; chaine: string };

export function LigneZoneChaineEditor({
  ligneId,
  zone,
  chaine,
  options,
  verrouille = false,
  peutDemander = false,
}: {
  ligneId: number;
  zone: string;
  chaine: string;
  options: Option[];
  // Entree par ligne : des releves sont deja saisis, seuls les admins changent la chaine
  verrouille?: boolean;
  // Compte qui peut demander l'autorisation d'un admin pour la changer (le serveur decide : lib/autorisations-regles.ts)
  peutDemander?: boolean;
}) {
  const valeurInitiale = `${zone}::${chaine}`;
  const [selected, setSelected] = useState(valeurInitiale);
  const [isPending, startTransition] = useTransition();
  const [errorMessage, setErrorMessage] = useState("");
  const [saved, setSaved] = useState(false);

  // La liste vient des vraies machines Conditionnement (voir
  // lib/machines-conditionnement.ts) - une ligne deja enregistree avec
  // l'ancienne casse/liste fixe (ex: "CHAINE 4", jamais renommee toute
  // seule vers "chaine 4" cote machines) doit quand meme s'afficher
  // correctement ici, jamais un select qui parait vide/faux parce que sa
  // valeur actuelle ne matche aucune option exacte.
  const currentEstDansLaListe = options.some((o) => o.zone === zone && o.chaine === chaine);
  const displayOptions = currentEstDansLaListe ? options : [{ zone, chaine }, ...options];

  function handleChange(value: string) {
    setSelected(value);
    setErrorMessage("");
    setSaved(false);
    const [nextZone, nextChaine] = value.split("::");

    startTransition(async () => {
      try {
        const reponse = await updateLigneZoneChaineAction(ligneId, nextZone, nextChaine);
        if (!reponse.ok) {
          // Refuse (releves deja saisis, pas le droit...) : la liste revient sur la chaine de la ligne et le panneau des autorisations
          // propose "Demander l'autorisation" quand le compte peut la demander
          setSelected(valeurInitiale);
          setErrorMessage(reponse.message);
          if (peutDemander) window.dispatchEvent(new Event(EVENEMENT_AUTORISATIONS));
          return;
        }
        setSaved(true);
        // Chaque chaine a SA fiche en direct et SON brouillon (voir les pages) : on recharge la fiche pour qu'elle reparte vide, sans ce
        // qu'une autre chaine avait rempli, et se branche sur la salle de la nouvelle chaine. Le message d'erreur d'un Save refuse est enleve.
        const adresse = new URL(window.location.href);
        adresse.searchParams.delete("erreur");
        window.location.replace(adresse.toString());
      } catch {
        setSelected(valeurInitiale);
        setErrorMessage("Modification impossible (session fermee ?). Recharge la page.");
      }
    });
  }

  // Verrouille et le compte ne peut pas demander : la liste est fermee
  const ferme = verrouille && !peutDemander;

  return (
    <span className="inline-flex flex-col gap-1 align-middle">
      <select
        value={selected}
        onChange={(event) => handleChange(event.target.value)}
        disabled={isPending || ferme}
        className="rounded-xl border border-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-900 outline-none disabled:opacity-60"
      >
        {displayOptions.map((option) => (
          <option key={`${option.zone}::${option.chaine}`} value={`${option.zone}::${option.chaine}`}>
            {option.zone} / {option.chaine}
          </option>
        ))}
      </select>
      {verrouille && !errorMessage ? (
        <span className="max-w-[18rem] text-xs font-semibold text-amber-700">
          {ferme
            ? "Releves saisis : seul un admin peut changer la chaine."
            : "Releves saisis : changer la chaine demande l'autorisation d'un admin."}
        </span>
      ) : null}
      {errorMessage ? <span className="max-w-[18rem] text-xs font-semibold text-red-700">{errorMessage}</span> : null}
      {!errorMessage && saved && !isPending ? (
        <span className="text-xs font-semibold text-emerald-700">Modifie.</span>
      ) : null}
    </span>
  );
}
