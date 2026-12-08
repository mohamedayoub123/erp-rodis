// Les sections de la carte « Flux d'un code » : labo, matieres, etapes, livraisons.

import type { CodeFluxTestLabo, CodeFluxMpSource, CodeFluxStageEntry, CodeFluxEtape, CodeFlux } from "@/lib/production-code-flux";
import { formatDate } from "@/lib/format-date";
import {
  Section,
  DetailField,
  Vide,
  STYLES,
  Pastille,
  LienPastille,
  type Couleur,
  formaterNombre,
  classeStatut,
} from "./code-flux-briques";
import { dispositionQualiteLabel } from "../qualite/disposition";
import { morceauxLivraison } from "@/lib/livraison-libelle";

function classeDisposition(value: string | null) {
  if (value === "a_recuperer") return "bg-amber-100 text-amber-900";
  if (value === "a_detruire" || value === "non_conforme") return "bg-red-100 text-red-800";
  return "bg-emerald-100 text-emerald-900";
}

export function TestLaboSection({ testLabo }: { testLabo: CodeFluxTestLabo | null }) {
  const infos = testLabo
    ? [
        testLabo.nomLabo ? testLabo.nomLabo : null,
        testLabo.utilisateur ? `saisi par ${testLabo.utilisateur}` : null,
        testLabo.datePriseEchantillon
          ? `echantillon pris le ${formatDate(testLabo.datePriseEchantillon)}`
          : testLabo.dateSaisie
            ? `saisi le ${formatDate(testLabo.dateSaisie)}`
            : null,
      ].filter((info): info is string => Boolean(info))
    : [];
  return (
    <Section titre="Test labo" couleur="fuchsia" insecable>
      {testLabo ? (
        <div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className={`rounded-3xl px-5 py-2 text-xl font-black ${classeDisposition(testLabo.dispositionQualite)}`}>
              {dispositionQualiteLabel(testLabo.dispositionQualite)}
              {testLabo.sousDerogation ? " (sous derogation)" : ""}
            </span>
            {infos.length > 0 ? <p className="text-lg font-semibold text-slate-600">{infos.join(" - ")}</p> : null}
          </div>
          <div className="mt-4 grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 print:grid-cols-4">
            <DetailField label="pH" value={testLabo.ph} />
            <DetailField label="Densite" value={testLabo.densite} />
            <DetailField label="Viscosite" value={testLabo.viscosite} />
            <DetailField label="Degre alcool" value={testLabo.degreAlcool} />
            <DetailField label="Stabilite" value={testLabo.stabilite} />
            <DetailField label="Couleur" value={testLabo.couleur} />
            <DetailField label="Odeur" value={testLabo.odeur} />
            <DetailField label="Texture" value={testLabo.texture} />
            <DetailField label="Taux humidite" value={testLabo.tauxHumidite} />
            <DetailField label="Pression atm." value={testLabo.pressionAtmospherique} />
            <DetailField label="Temperature" value={testLabo.temperatureTest} />
            {testLabo.motifDerogation ? (
              <div className="col-span-full">
                <DetailField label="Motif derogation" value={testLabo.motifDerogation} />
              </div>
            ) : null}
            {testLabo.remarque ? (
              <div className="col-span-full">
                <DetailField label="Remarque" value={testLabo.remarque} />
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <Vide>Pas encore de Test labo saisi pour ce code.</Vide>
      )}
    </Section>
  );
}

export function MpSourceItem({ mp, couleur }: { mp: CodeFluxMpSource; couleur: "amber" | "orange" }) {
  const s = STYLES[couleur];
  return (
    <div className={`rounded-2xl border p-4 print:break-inside-avoid ${s.bordure} ${s.fond}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-xl font-black text-slate-900">{mp.articleNom}</p>
        <p className={`text-3xl font-black tabular-nums ${s.texte}`}>{mp.quantiteReservee.toLocaleString("fr-FR")}</p>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {mp.numeroLot ? <Pastille couleur={couleur}>lot {mp.numeroLot}</Pastille> : null}
        <Pastille couleur="slate">depot {mp.depotNom}</Pastille>
        {mp.datePeremption ? <Pastille couleur="amber">expire le {formatDate(mp.datePeremption)}</Pastille> : null}
      </div>
      {mp.tos.length === 0 ? (
        <p className="mt-3 text-base text-slate-600">
          Aucun Transfer Order valide retrouve pour ce lot/depot (stock peut-etre plus ancien que le suivi TO/TI).
        </p>
      ) : (
        <div className="mt-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
          {mp.tos.length > 1 ? (
            <p className="mb-2 text-base text-slate-500">
              {mp.tos.length} Transfer Order ont reellement livre ce lot a ce depot (numero de lot reutilise sur
              plusieurs livraisons) :
            </p>
          ) : null}
          <ul className="space-y-2">
            {mp.tos.map((to) => (
              <li key={to.href} className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <LienPastille href={to.href} couleur="sky">
                  {to.label}
                </LienPastille>
                {to.tis.length > 0 ? (
                  <>
                    <span className="text-sm font-bold uppercase tracking-wide text-slate-400">Transfer Invoice</span>
                    {to.tis.map((ti) => (
                      <LienPastille key={ti.href} href={ti.href} couleur="emerald">
                        {ti.label}
                      </LienPastille>
                    ))}
                  </>
                ) : (
                  <span className="text-base font-bold text-amber-700">pas encore de Transfer Invoice valide</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

const NON_RENSEIGNE = "non renseigne";

function fieldValue(value: string | null) {
  return value || NON_RENSEIGNE;
}

// Champs pertinents PAR ETAPE (jamais tous en meme temps - voir
// production-code-flux.ts) - toujours affiches, meme vides ("non
// renseigne"), pour que l'absence d'info soit visible plutot que
// silencieusement masquee (demande explicite de l'utilisateur).
type StageFieldKey = keyof Pick<
  CodeFluxStageEntry,
  "machine" | "operateur" | "preparateur" | "chefLigne" | "chefZone" | "ravitailleur" | "tireur" | "scotcheuse"
>;

const STAGE_FIELDS: Record<"fabrication" | "conditionnement" | "emballage", { key: StageFieldKey; label: string }[]> = {
  fabrication: [
    { key: "machine", label: "Machine" },
    { key: "operateur", label: "Operateur" },
    { key: "preparateur", label: "Preparateur" },
  ],
  conditionnement: [
    { key: "machine", label: "Machine" },
    { key: "operateur", label: "Operateur" },
    { key: "chefLigne", label: "Chef de ligne" },
    { key: "chefZone", label: "Chef de zone" },
    { key: "ravitailleur", label: "Ravitailleur" },
    { key: "tireur", label: "Tireur" },
  ],
  emballage: [
    { key: "machine", label: "Machine" },
    { key: "operateur", label: "Operateur" },
    { key: "chefZone", label: "Chef de zone" },
    { key: "scotcheuse", label: "Scotcheuse" },
  ],
};

// Une couleur par etape de production, la meme dans l'avancement et dans la liste des saisies
const COULEUR_ETAPE: Record<keyof typeof STAGE_FIELDS, Couleur> = {
  fabrication: "blue",
  conditionnement: "cyan",
  emballage: "teal",
};

export function StageEntries({
  title,
  stage,
  entries,
  dateFormatter,
}: {
  title: string;
  stage: keyof typeof STAGE_FIELDS;
  entries: CodeFluxStageEntry[];
  dateFormatter: (value: string | null) => string;
}) {
  const total = entries.reduce((sum, e) => sum + e.quantite, 0);
  const fields = STAGE_FIELDS[stage];
  const s = STYLES[COULEUR_ETAPE[stage]];
  return (
    <div className={`overflow-hidden rounded-2xl border bg-white ${s.bordure}`}>
      <div className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-3 ${s.bande}`}>
        <p className="text-xl font-black">{title}</p>
        <p className="text-3xl font-black tabular-nums">{total.toLocaleString("fr-FR")}</p>
      </div>
      {entries.length === 0 ? (
        <p className="px-4 py-4 text-base font-semibold text-slate-400">Rien de saisi.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {entries.map((e, i) => (
            <li key={i} className="px-4 py-4 print:break-inside-avoid">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <span className="text-2xl font-black tabular-nums text-slate-900">{e.quantite.toLocaleString("fr-FR")}</span>
                <span className={`text-base font-bold ${e.dateJour ? "text-slate-600" : "text-slate-400"}`}>
                  {e.dateJour ? dateFormatter(e.dateJour) : NON_RENSEIGNE}
                </span>
              </div>
              <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 print:grid-cols-1">
                {fields.map(({ key, label }) => (
                  <div key={key}>
                    <dt className="text-xs font-bold uppercase tracking-wide text-slate-400">{label}</dt>
                    <dd className={`text-base font-bold ${e[key] ? "text-slate-800" : "text-slate-300"}`}>
                      {fieldValue(e[key])}
                    </dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Une etape de l'avancement : fait / prevu, ce qu'il reste, et son etat - visible meme si "Fin programme" n'a pas ete clique.
export function EtapeAvancement({
  titre,
  etape,
  unite,
  resteLibelle,
  couleur,
}: {
  titre: string;
  etape: CodeFluxEtape;
  unite: string;
  resteLibelle: string;
  couleur: Couleur;
}) {
  const s = STYLES[couleur];
  const pourcentage =
    etape.prevu !== null && etape.prevu > 0 ? Math.min(100, Math.round((etape.fait / etape.prevu) * 100)) : null;
  const reste =
    etape.reste === null
      ? { texte: "Pas de quantite prevue", classe: "text-slate-500" }
      : etape.reste > 0
        ? { texte: `${resteLibelle} : ${formaterNombre(etape.reste)} ${unite}`, classe: "text-amber-700" }
        : etape.reste < 0
          ? { texte: `Surplus : ${formaterNombre(-etape.reste)} ${unite}`, classe: "text-violet-700" }
          : { texte: "Complet", classe: "text-emerald-700" };
  return (
    <div className={`rounded-2xl border p-3 sm:p-4 print:break-inside-avoid ${s.bordure} ${s.fond}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className={`min-w-0 text-base font-black uppercase [overflow-wrap:anywhere] sm:text-lg sm:tracking-wide ${s.titre}`}>{titre}</p>
        <span className={`shrink-0 rounded-full px-3 py-1 text-base font-black ${classeStatut(etape.statut)}`}>{etape.statut}</span>
      </div>
      <p className="mt-3 text-5xl font-black tabular-nums text-slate-900">
        {formaterNombre(etape.fait)}
        <span className="text-xl font-bold text-slate-500"> {unite}</span>
      </p>
      <p className="mt-1 text-lg font-bold text-slate-500">
        prevu : {etape.prevu !== null ? formaterNombre(etape.prevu) : "-"}
      </p>
      {pourcentage !== null ? (
        <div className="mt-3 flex items-center gap-3">
          <div className="h-4 flex-1 overflow-hidden rounded-full bg-white ring-1 ring-slate-200">
            <div className={`h-full rounded-full ${s.barre}`} style={{ width: `${pourcentage}%` }} />
          </div>
          <span className={`w-14 text-right text-lg font-black tabular-nums ${s.texte}`}>{pourcentage} %</span>
        </div>
      ) : null}
      <p className={`mt-3 text-lg font-bold ${reste.classe}`}>{reste.texte}</p>
    </div>
  );
}

// Une livraison : "Livre" + numero de sortie cliquable + quantite, puis date / client / proforma / BL en pastilles
export function CarteLivraison({ sortie }: { sortie: CodeFlux["sorties"][number] }) {
  const morceaux = morceauxLivraison(sortie);
  return (
    <li className="rounded-2xl border border-slate-200 bg-white p-4 print:break-inside-avoid">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-lg font-black text-slate-900">Livre</span>
          <LienPastille href={sortie.href} couleur="sky">
            {sortie.label}
          </LienPastille>
        </div>
        <p className="text-3xl font-black tabular-nums text-emerald-700">{sortie.quantite.toLocaleString("fr-FR")}</p>
      </div>
      {morceaux.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {morceaux.map((morceau) => (
            <Pastille key={morceau} couleur="slate">
              {morceau}
            </Pastille>
          ))}
        </div>
      ) : null}
    </li>
  );
}
