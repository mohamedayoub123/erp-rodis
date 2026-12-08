"use client";

import { useMemo, useRef, useState } from "react";
import { saveFabricationRapportAction } from "../../actions-fabrication";
import { DateJmaFormField, MOIS_OPTIONS } from "@/app/_components/date-jma-input";
import { BrouillonFormulaire, useRestaurationBrouillon } from "@/app/_components/brouillon-formulaire";
import { FicheEnDirect } from "@/app/_components/fiche-en-direct";
import { FicheEnDirectInactif } from "@/app/_components/fiche-en-direct-inactif";
import { SubmitButton } from "@/app/_components/submit-button";
import {
  combineTempsJourMois,
  smartTempsDayMonthDefault,
  splitTempsJourMois,
} from "@/lib/suivi-tirage-time";
import {
  type TimeMaskState,
  appliquerValeurTapee,
  parseTimeValue,
  renderTimeState,
} from "@/app/_components/time-text-input";
import { VracRecupereFields } from "../vrac-recupere-fields";
import { VracMisEnRecuperationField } from "../vrac-mis-en-recuperation-field";
import { fusionnerRecuperations, lireRecuperations } from "@/lib/vrac-recuperations";
import { MachineSelectField } from "../../machine-select-field";
import { TYPE_PRODUIT_OPTIONS } from "../../../machines/type-produit-options";

const ARRET_CAUSES = [
  { field: "fabrication_arret_absence_air", label: "Absence d'air" },
  { field: "fabrication_arret_absence_vapeur", label: "Absence de vapeur" },
  { field: "fabrication_arret_attente_aspiration_aqueuse", label: "Attente aspiration aqueuse vers trimix" },
  { field: "fabrication_arret_attente_cuves_mobiles", label: "Attente de cuves mobiles" },
  { field: "fabrication_arret_attente_eau_osmosee", label: "Attente eau osmosee" },
  { field: "fabrication_arret_coupure_electrique", label: "Coupure electrique" },
  { field: "fabrication_arret_maintenance_plateforme", label: "Maintenance sur la plateforme" },
  { field: "fabrication_arret_manque_cuves_mobiles", label: "Manque de cuves mobiles" },
  { field: "fabrication_arret_probleme_pompe", label: "Probleme de la pompe" },
  { field: "fabrication_arret_probleme_ph", label: "Probleme de PH" },
  { field: "fabrication_arret_probleme_technique", label: "Probleme technique" },
] as const;

type RapportInfo = {
  machine: string | null;
  type_fabrication: string | null;
  preparateur: string | null;
  cuve_1_numero: string | null;
  cuve_1_poids: number | null;
  cuve_2_numero: string | null;
  cuve_2_poids: number | null;
  cuve_3_numero: string | null;
  cuve_3_poids: number | null;
  cuve_4_numero: string | null;
  cuve_4_poids: number | null;
  temps_debut_preparation: string | null;
  temps_envoi_echantillon_labo: string | null;
  temps_fin_test: string | null;
  temps_vidange: string | null;
  nb_journaliers_fabrication: number | null;
  vrac_fabrique: number | null;
  qt_a_recuperer: number | null;
  qt_vrac_recupere: number | null;
  code_vrac_recupere: string | null;
  fabrication_arret_absence_air: number | null;
  fabrication_arret_absence_vapeur: number | null;
  fabrication_arret_attente_aspiration_aqueuse: number | null;
  fabrication_arret_attente_cuves_mobiles: number | null;
  fabrication_arret_attente_eau_osmosee: number | null;
  fabrication_arret_coupure_electrique: number | null;
  fabrication_arret_maintenance_plateforme: number | null;
  fabrication_arret_manque_cuves_mobiles: number | null;
  fabrication_arret_probleme_pompe: number | null;
  fabrication_arret_probleme_ph: number | null;
  fabrication_arret_probleme_technique: number | null;
  date_fabrication_conditionnement: string | null;
};

const inputClass =
  "rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none";

export function TempsField({
  label,
  name,
  defaultValue,
  defaultDayMonth,
}: {
  label: string;
  name: string;
  defaultValue: string | null | undefined;
  // Utilise seulement si defaultValue n'a rien fourni (nouvelle saisie) -
  // voir smartTempsDayMonthDefault. Une valeur deja enregistree n'est
  // jamais ecrasee par ce fallback.
  defaultDayMonth?: { day: string; month: string };
}) {
  const initial = splitTempsJourMois(defaultValue);
  const [day, setDay] = useState(initial.day || defaultDayMonth?.day || "");
  const [month, setMonth] = useState(initial.month || defaultDayMonth?.month || "");
  const [timeState, setTimeState] = useState<TimeMaskState>(() => parseTimeValue(initial.time));
  const time = renderTimeState(timeState);
  // Vrai quand on vient de toucher le champ heure : le prochain chiffre commence une nouvelle heure
  const nouvelleSaisie = useRef(false);
  const racine = useRef<HTMLLabelElement>(null);

  // Temps remis de l'exterieur (brouillon du formulaire, fiche en direct) : jour, mois et heure reprennent le temps recu
  useRestaurationBrouillon(racine, (nomChamp, valeurs) => {
    if (nomChamp !== name) return false;
    const recu = splitTempsJourMois(valeurs[0] ?? "");
    setDay(recu.day);
    setMonth(recu.month);
    setTimeState(parseTimeValue(recu.time));
    return true;
  });

  return (
    <label ref={racine} className="grid gap-1 text-xs font-semibold text-slate-500">
      {label}
      <input type="hidden" name={name} value={combineTempsJourMois(day, month, time)} data-brouillon="" />
      <div className="flex gap-1">
        <input
          type="number"
          min="1"
          max="31"
          placeholder="JJ"
          value={day}
          onChange={(event) => setDay(event.target.value)}
          required
          className={`w-14 ${inputClass} px-2`}
        />
        <select
          value={month}
          onChange={(event) => setMonth(event.target.value)}
          required
          className={`${inputClass} px-1`}
        >
          <option value="">Mois</option>
          {MOIS_OPTIONS.map((mois) => (
            <option key={mois.value} value={mois.value}>
              {mois.label.slice(0, 3)}
            </option>
          ))}
        </select>
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="HH:MM"
          pattern="([01][0-9]|2[0-3]):[0-5][0-9]"
          title="Format 24h, ex: 14:30"
          value={time}
          onFocus={() => {
            nouvelleSaisie.current = true;
          }}
          onChange={(event) => {
            const valeur = event.target.value;
            const remplacer = nouvelleSaisie.current;
            nouvelleSaisie.current = false;
            setTimeState((prev) => appliquerValeurTapee(prev, valeur, remplacer));
          }}
          required
          className={inputClass}
        />
      </div>
    </label>
  );
}

export function FabricationForm({
  ligneId,
  code,
  rapport,
  vracRecupereLots,
  qtMiseEnRecuperationInitiale,
  machines,
  ligneDateJour,
  direct = null,
  avisDirectInactif = false,
  brouillon = null,
}: {
  ligneId: number;
  code: string;
  rapport: RapportInfo | null;
  vracRecupereLots: { numeroLot: string; solde: number; libelle?: string }[];
  // Vrac deja mis en recuperation par cette fiche (lu dans le stock du Depot B, voir la page)
  qtMiseEnRecuperationInitiale: number;
  machines: { nom: string; typeProduit: string[] }[];
  ligneDateJour: string;
  // Fiche en direct : salle signee par le serveur (null = direct pas actif, la fiche marche comme avant)
  direct?: { url: string; cle: string; salle: string; utilisateur: string } | null;
  // Vrai pour un admin quand le direct n'est pas actif : la fiche le dit en une phrase
  avisDirectInactif?: boolean;
  // Compte qui peut demander une autorisation : la saisie refusee est remise
  brouillon?: { cle: string; erreur?: string } | null;
}) {
  const [cuvesPoids, setCuvesPoids] = useState({
    cuve_1_poids: rapport?.cuve_1_poids ?? "0",
    cuve_2_poids: rapport?.cuve_2_poids ?? "0",
    cuve_3_poids: rapport?.cuve_3_poids ?? "0",
    cuve_4_poids: rapport?.cuve_4_poids ?? "0",
  });

  const [typeFabrication, setTypeFabrication] = useState(rapport?.type_fabrication || "");

  const tempsDefaultDayMonth = useMemo(
    () => smartTempsDayMonthDefault(ligneDateJour),
    [ligneDateJour]
  );

  const vracTotal = useMemo(() => {
    const total = Object.values(cuvesPoids).reduce<number>((sum, value) => {
      const parsed = Number(String(value).replace(",", "."));
      return sum + (Number.isNaN(parsed) ? 0 : parsed);
    }, 0);
    return Math.round(total * 100) / 100;
  }, [cuvesPoids]);

  return (
    <form action={saveFabricationRapportAction} className="grid gap-6">
      {brouillon ? <BrouillonFormulaire cle={brouillon.cle} erreur={brouillon.erreur} /> : null}
      {direct ? <FicheEnDirect {...direct} cleBrouillon={brouillon?.cle} /> : null}
      <FicheEnDirectInactif visible={avisDirectInactif} />
      <input type="hidden" name="ligne_id" value={ligneId} />
      <input type="hidden" name="code" value={code} />

      <div>
        <h2 className="mb-1 text-lg font-bold text-slate-900">Date</h2>
        <p className="mb-3 text-xs text-slate-500">
          Cette date remplace la date automatique dans Suivi Production (colonne Date
          fabrication).
        </p>
        <label className="grid max-w-xs gap-1 text-xs font-semibold text-slate-500">
          Date fabrication
          <DateJmaFormField
            name="date_fabrication_conditionnement"
            defaultValue={rapport?.date_fabrication_conditionnement}
            required
            anneeFixe
          />
        </label>
      </div>

      <div>
        <h2 className="mb-3 text-lg font-bold text-slate-900">Equipe</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="grid gap-1 text-xs font-semibold text-slate-500">
            Machine
            <MachineSelectField
              name="machine"
              defaultValue={rapport?.machine || ""}
              machines={machines}
              onMachineChange={(typeProduit) => setTypeFabrication(typeProduit[0] || "")}
            />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-slate-500">
            Preparateur
            <input
              type="text"
              name="preparateur"
              defaultValue={rapport?.preparateur || ""}
              required
              className={inputClass}
            />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-slate-500">
            Type
            <select
              name="type_fabrication"
              value={typeFabrication}
              onChange={(event) => setTypeFabrication(event.target.value)}
              required
              className={inputClass}
            >
              <option value="">-</option>
              {TYPE_PRODUIT_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-semibold text-slate-500">
            Nb de journaliers
            <input
              type="number"
              step="1"
              min="0"
              name="nb_journaliers_fabrication"
              defaultValue={rapport?.nb_journaliers_fabrication ?? "0"}
              required
              className={inputClass}
            />
          </label>
        </div>
      </div>

      <div>
        <h2 className="mb-1 text-lg font-bold text-slate-900">Cuves</h2>
        <p className="mb-3 text-xs text-slate-500">
          Jusqu&apos;a 4 cuves utilisees pour cette preparation (numero reel de la cuve + poids).
        </p>
        <div className="grid gap-4 md:grid-cols-4">
          <label className="grid gap-1 text-xs font-semibold text-slate-500">
            N cuve 1
            <input
              type="text"
              name="cuve_1_numero"
              defaultValue={rapport?.cuve_1_numero || ""}
              required
              className={inputClass}
            />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-slate-500">
            N cuve 2
            <input
              type="text"
              name="cuve_2_numero"
              defaultValue={rapport?.cuve_2_numero || ""}
              required
              className={inputClass}
            />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-slate-500">
            N cuve 3
            <input
              type="text"
              name="cuve_3_numero"
              defaultValue={rapport?.cuve_3_numero || ""}
              required
              className={inputClass}
            />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-slate-500">
            N cuve 4
            <input
              type="text"
              name="cuve_4_numero"
              defaultValue={rapport?.cuve_4_numero || ""}
              required
              className={inputClass}
            />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-slate-500">
            Poids cuve 1
            <input
              type="number"
              step="0.01"
              name="cuve_1_poids"
              value={cuvesPoids.cuve_1_poids}
              onChange={(e) =>
                setCuvesPoids((prev) => ({ ...prev, cuve_1_poids: e.target.value }))
              }
              required
              className={inputClass}
            />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-slate-500">
            Poids cuve 2
            <input
              type="number"
              step="0.01"
              name="cuve_2_poids"
              value={cuvesPoids.cuve_2_poids}
              onChange={(e) =>
                setCuvesPoids((prev) => ({ ...prev, cuve_2_poids: e.target.value }))
              }
              required
              className={inputClass}
            />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-slate-500">
            Poids cuve 3
            <input
              type="number"
              step="0.01"
              name="cuve_3_poids"
              value={cuvesPoids.cuve_3_poids}
              onChange={(e) =>
                setCuvesPoids((prev) => ({ ...prev, cuve_3_poids: e.target.value }))
              }
              required
              className={inputClass}
            />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-slate-500">
            Poids cuve 4
            <input
              type="number"
              step="0.01"
              name="cuve_4_poids"
              value={cuvesPoids.cuve_4_poids}
              onChange={(e) =>
                setCuvesPoids((prev) => ({ ...prev, cuve_4_poids: e.target.value }))
              }
              required
              className={inputClass}
            />
          </label>
        </div>
      </div>

      <div>
        <h2 className="mb-1 text-lg font-bold text-slate-900">Temps</h2>
        <p className="mb-3 text-xs text-slate-500">
          Jour/mois + heure pour chaque temps, une preparation pouvant s&apos;etaler sur plusieurs
          jours.
        </p>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <TempsField
            label="Debut preparation"
            name="temps_debut_preparation"
            defaultValue={rapport?.temps_debut_preparation}
            defaultDayMonth={tempsDefaultDayMonth}
          />
          <TempsField
            label="Envoi echantillon labo"
            name="temps_envoi_echantillon_labo"
            defaultValue={rapport?.temps_envoi_echantillon_labo}
            defaultDayMonth={tempsDefaultDayMonth}
          />
          <TempsField
            label="Fin test"
            name="temps_fin_test"
            defaultValue={rapport?.temps_fin_test}
            defaultDayMonth={tempsDefaultDayMonth}
          />
          <TempsField
            label="Vidange"
            name="temps_vidange"
            defaultValue={rapport?.temps_vidange}
            defaultDayMonth={tempsDefaultDayMonth}
          />
        </div>
      </div>

      <div>
        <h2 className="mb-1 text-lg font-bold text-slate-900">Arret</h2>
        <p className="mb-3 text-xs text-slate-500">
          Temps d&apos;arret (en minutes) pour chaque cause concernee - 0 si pas concerne.
        </p>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {ARRET_CAUSES.map((cause) => (
            <label key={cause.field} className="grid gap-1 text-xs font-semibold text-slate-500">
              {cause.label}
              <input
                type="number"
                step="1"
                min="0"
                name={cause.field}
                defaultValue={rapport?.[cause.field] ?? "0"}
                required
                className={inputClass}
              />
            </label>
          ))}
        </div>
      </div>

      <div>
        <h2 className="mb-1 text-lg font-bold text-slate-900">Production</h2>
        <p className="mb-3 text-xs text-slate-500">
          Vrac fabrique = somme automatique des poids des 4 cuves. Ce qui est enregistre ici est
          retire de ce qu&apos;il reste a faire (visible dans le Dashboard). &quot;Qt mise en
          recuperation&quot; est la partie du vrac fabrique que tu n&apos;utilises pas pour ce code : elle
          entre au Depot B (module Vrac a recuperer) sous le meme code et n&apos;est pas envoyee au
          Conditionnement. &quot;Qt a recuperer&quot; est au contraire du vrac pris dans le stock du Depot B
          (choisis son &quot;Code vrac recupere&quot; dans la liste du module Vrac a recuperer) : elle
          s&apos;AJOUTE au vrac de ce code et est retiree du stock du Depot B (maximum : le stock du lot choisi).
        </p>
        <div className="grid gap-4 md:grid-cols-3">
          <label className="grid gap-1 text-xs font-semibold text-slate-500">
            Vrac fabrique (auto)
            <input
              type="number"
              step="0.01"
              name="vrac_fabrique"
              value={vracTotal}
              readOnly
              className={`${inputClass} bg-slate-50 text-slate-600`}
            />
          </label>
          <VracMisEnRecuperationField
            code={code}
            quantiteInitiale={qtMiseEnRecuperationInitiale}
            vracFabrique={vracTotal}
            classeChamp={inputClass}
          />
          <div className="col-span-full border-t border-slate-100 pt-4">
            <p className="mb-3 text-xs font-semibold text-slate-600">Recuperer du vrac du Depot B pour ce code</p>
            <div className="grid gap-4 md:grid-cols-3">
              <VracRecupereFields
                lots={vracRecupereLots}
                recuperationsInitiales={fusionnerRecuperations(
                  lireRecuperations(rapport?.code_vrac_recupere, rapport?.qt_vrac_recupere)
                )}
                classeChamp={inputClass}
              />
            </div>
          </div>
        </div>
      </div>

      <div>
        <SubmitButton
          pendingLabel="Enregistrement..."
          className="rounded-full bg-amber-600 px-6 py-3 text-sm font-semibold text-white transition hover:bg-amber-500"
        >
          Save
        </SubmitButton>
      </div>
    </form>
  );
}
