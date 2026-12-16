import { notFound } from "next/navigation";
import { unstable_noStore as noStore } from "next/cache";
import { supabaseServer } from "@/lib/supabase-server";
import { canWritePageUser, getCurrentStockUser, isAdminUser } from "@/lib/stock-auth";
import { FicheEnDirect } from "@/app/_components/fiche-en-direct";
import { FicheEnDirectInactif } from "@/app/_components/fiche-en-direct-inactif";
import { configFicheDirect } from "@/lib/fiche-direct-salle";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { formatDate } from "../../../suivi/calcul";
import { saveEmballageRapportAction } from "../../actions-emballage";
import { DateJmaFormField } from "@/app/_components/date-jma-input";
import { formatDateTime } from "@/lib/format-date";
import { SubmitButton } from "@/app/_components/submit-button";
import { BrouillonFormulaire } from "@/app/_components/brouillon-formulaire";
import { peutDemanderAutorisation } from "@/lib/autorisations-regles";
import { TimeTextInput } from "@/app/_components/time-text-input";
import { MachineSelectField } from "../../machine-select-field";
import { fetchMachinesByType } from "@/lib/machines-by-type";
import { cleChoix, lotDuTitre } from "@/lib/conditionnement-codes-vrac";
import { emballageParCodeVracDisponible, lireRepartitionsEmballage } from "@/lib/emballage-par-code-vrac-lecture";
import { EMBALLAGE_ARRET_CAUSES as ARRET_CAUSES } from "@/app/production/suivi-production/arrets-liste";

type LigneInfo = {
  id: number;
  zone: string;
  chaine: string;
  produit: string | null;
  date_jour: string;
  numero_lot: string | null;
};

// date_emballage/date_peremption sont des proprietes du lot/code
// (partagees entre fournees) - restent sur production_rapports.
type RapportInfo = {
  date_emballage: string | null;
  date_peremption: string | null;
};

// Tout le reste est desormais porte PAR FOURNEE sur
// production_emballage_entries (bug reel corrige : ecrase avant a chaque
// nouvelle fournee du meme code) - ce formulaire se pre-remplit depuis la
// fournee la PLUS RECENTE de ce (ligne, code) comme point de depart
// pratique, sans plus jamais ecraser les fournees precedentes.
//
// id/quantite ajoutes (meme motif que Conditionnement, voir
// conditionnement/[ligneId]/page.tsx) - bug reel corrige : "Save" creait
// TOUJOURS une nouvelle ligne, meme pour corriger un champ (chef de zone,
// machine...) d'une fournee deja saisie, laissant l'ancienne ligne intacte
// a cote (doublon, quantite comptee 2 fois). fournee_id (hidden, plus bas)
// + quantite pre-remplie (au lieu d'un "0" fixe) permettent au Save de
// distinguer une vraie correction (quantite laissee identique -> update en
// place) d'un vrai 2e lot (quantite differente -> nouvelle ligne, comme
// avant) - voir saveEmballageRapportAction.
type DerniereFourneeInfo = {
  id: number;
  quantite: number | null;
  emballage_machine: string | null;
  emballage_operateur: string | null;
  emballage_scotcheuse: string | null;
  emballage_chef_zone: string | null;
  nb_journaliers_emballage: number | null;
  emballage_temps_demarrer: string | null;
  emballage_temps_arret: string | null;
  emballage_arret_changement_bobine: number | null;
  emballage_arret_technique: number | null;
  emballage_arret_reglage: number | null;
  emballage_arret_coupure: number | null;
  emballage_arret_autre: number | null;
  utilisateur_emballage: string | null;
  date_saisie_emballage: string | null;
};

// choix : le code vrac de la ligne du Dashboard sur laquelle on a clique (id du choix), quand le code programme en a plusieurs
type SearchParams = Promise<{ code?: string; erreur?: string; nouvelle?: string; choix?: string }>;

export default async function RapportEmballagePage({
  params,
  searchParams,
}: {
  params: Promise<{ ligneId: string }>;
  searchParams: SearchParams;
}) {
  noStore();
  const { ligneId } = await params;
  const ligneIdNumber = Number(ligneId);
  const { code: codeParam, erreur, nouvelle, choix: choixParam } = await searchParams;
  const code = (codeParam || "").trim();
  const part =
    ligneIdNumber && Number(choixParam) > 0 && (await emballageParCodeVracDisponible())
      ? (await lireRepartitionsEmballage([{ ligneId: ligneIdNumber, code }]))
          .get(cleChoix(ligneIdNumber, code))
          ?.parts.find((p) => p.choixId === Number(choixParam))
      : undefined;
  const suffixeChoix = part ? `&choix=${part.choixId}` : "";
  // Meme convention que Conditionnement : formulaire vide, aucun fournee_id
  // envoye au Save - une vraie nouvelle ligne est creee, meme si la
  // quantite tapee est identique a la derniere fournee (2e lot reel de la
  // meme taille).
  const modeNouvelle = nouvelle === "1";

  if (!ligneIdNumber) {
    notFound();
  }

  const currentStockUser = await getCurrentStockUser();
  const canWrite = await canWritePageUser(currentStockUser, "productionSuiviProductionEmballage");

  const RAPPORT_FIELDS = "date_emballage, date_peremption";
  const FOURNEE_FIELDS =
    "id, quantite, emballage_machine, emballage_operateur, emballage_scotcheuse, emballage_chef_zone, nb_journaliers_emballage, emballage_temps_demarrer, emballage_temps_arret, emballage_arret_changement_bobine, emballage_arret_technique, emballage_arret_reglage, emballage_arret_coupure, emballage_arret_autre, utilisateur_emballage, date_saisie_emballage";

  const [{ data: ligneData }, { data: rapportData }, { data: fourneeData }, machines] =
    await Promise.all([
      supabaseServer
        .from("programme_lignes")
        .select("id, zone, chaine, produit, date_jour, numero_lot")
        .eq("id", ligneIdNumber)
        .maybeSingle(),
      supabaseServer
        .from("production_rapports")
        .select(RAPPORT_FIELDS)
        .eq("programme_ligne_id", ligneIdNumber)
        .eq("code", code)
        .maybeSingle(),
      // Fiche d'un code vrac : on ne reprend que sa derniere fournee a lui
      (part
        ? supabaseServer.from("production_emballage_entries").select(FOURNEE_FIELDS).eq("choix_vrac_id", part.choixId)
        : supabaseServer.from("production_emballage_entries").select(FOURNEE_FIELDS)
      )
        .eq("programme_ligne_id", ligneIdNumber)
        .eq("code", code)
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle(),
      fetchMachinesByType("Embalage"),
    ]);

  const ligne = ligneData as LigneInfo | null;
  const rapport = rapportData as RapportInfo | null;
  let derniereFournee = modeNouvelle ? null : (fourneeData as DerniereFourneeInfo | null);

  // Meme repli que Conditionnement : seulement pour une ligne jamais
  // decoupee en plusieurs lots, l'ancienne fournee partagee (code "") reste
  // sans ambiguite le bon prefill.
  if (!derniereFournee && code && !modeNouvelle && !part) {
    const numeroLotCodes = (ligne?.numero_lot || "").split(",").map((c) => c.trim()).filter(Boolean);
    if (numeroLotCodes.length <= 1) {
      const { data: legacyFournee } = await supabaseServer
        .from("production_emballage_entries")
        .select(FOURNEE_FIELDS)
        .eq("programme_ligne_id", ligneIdNumber)
        .eq("code", "")
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();
      derniereFournee = legacyFournee as DerniereFourneeInfo | null;
    }
  }

  if (!ligne) {
    notFound();
  }

  // Titre : le code vrac choisi au Conditionnement (celui de la colonne N Lot du Dashboard) remplace le code programme
  const lotTitre = part ? part.codeVrac : await lotDuTitre(ligne.id, code, ligne.numero_lot);

  // Fiche en direct : plusieurs personnes sur la MEME fiche (meme ligne, meme code, meme fournee a corriger - ou toutes sur le formulaire vide
  // "nouvelle fournee") se voient remplir. null tant que la cle publique Supabase n'est pas renseignee : la fiche marche alors comme avant.
  const direct = configFicheDirect(
    "emballage",
    ligne.id,
    `${code}${part ? `|choix:${part.choixId}` : ""}|${modeNouvelle || !derniereFournee ? "nouvelle" : `fournee:${derniereFournee.id}`}`,
    currentStockUser
  );

  // Brouillon seulement pour qui peut demander une autorisation
  const cleBrouillon = peutDemanderAutorisation(currentStockUser)
    ? `emballage:${ligne.id}:${code}${part ? `:${part.choixId}` : ""}:${derniereFournee?.id ?? "nouvelle"}`
    : undefined;

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#edf8ff_0%,#f8fcff_48%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">
                ERP Rodis
              </p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">
                Rapport Emballage
              </h1>
              <p className="mt-2 text-sm text-slate-600">
                {formatDate(ligne.date_jour)} - {ligne.produit || "-"}
                {lotTitre ? ` - Lot ${lotTitre}` : ""}
              </p>
              {part ? (
                <p className="mt-1 text-sm font-semibold text-slate-700">
                  Code vrac {part.codeVrac} : {Math.round(part.cartons)} cartons conditionnes, {Math.round(part.emballe)} deja emballes, reste{" "}
                  {Math.max(0, Math.round(part.cartons - part.emballe))}.
                </p>
              ) : null}
              {derniereFournee?.utilisateur_emballage ? (
                <p className="mt-1 text-xs text-slate-500">
                  Derniere saisie par {derniereFournee.utilisateur_emballage}
                  {derniereFournee.date_saisie_emballage
                    ? ` (${formatDateTime(derniereFournee.date_saisie_emballage)})`
                    : ""}
                </p>
              ) : null}
              {derniereFournee && canWrite ? (
                <p className="mt-1 text-xs text-slate-500">
                  Modifie cette fournee (Save corrige la ligne ci-dessous) - pour ajouter une VRAIE nouvelle
                  fournee plutot que corriger celle-ci,{" "}
                  <a
                    href={`/production/suivi-production/emballage/${ligneId}?code=${encodeURIComponent(code)}&nouvelle=1${suffixeChoix}`}
                    className="font-semibold text-sky-700 underline"
                  >
                    clique ici pour un formulaire vide
                  </a>
                  .
                </p>
              ) : null}
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/production/suivi/dashboard" label="Retour dashboard" />
              <RefreshButton />
            </div>
          </div>
        </section>

        {erreur ? (
          <div className="rounded-[1.75rem] border border-red-200 bg-red-50 px-6 py-4 text-sm font-semibold text-red-700">
            {erreur}
          </div>
        ) : null}

        <section className="rounded-[1.75rem] border border-black/5 bg-white p-6 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          {!canWrite ? (
            <p className="rounded-2xl bg-slate-100 px-4 py-3 text-sm font-medium text-slate-600">
              Lecture seule : saisie de rapport cachee pour cet utilisateur.
            </p>
          ) : (
            <form action={saveEmballageRapportAction} className="grid gap-6">
              {/* Saisie refusee puis autorisee : ce qui etait rempli est remis */}
              {cleBrouillon ? <BrouillonFormulaire cle={cleBrouillon} erreur={erreur} /> : null}
              {direct ? <FicheEnDirect {...direct} cleBrouillon={cleBrouillon} /> : null}
              <FicheEnDirectInactif visible={!direct && isAdminUser(currentStockUser)} />
              <input type="hidden" name="ligne_id" value={ligne.id} />
              <input type="hidden" name="code" value={code} />
              <input type="hidden" name="fournee_id" value={derniereFournee?.id ?? ""} />
              <input type="hidden" name="choix_vrac_id" value={part?.choixId ?? ""} />

              <div>
                <h2 className="mb-1 text-lg font-bold text-slate-900">Date</h2>
                <p className="mb-3 text-xs text-slate-500">
                  Cette date remplace la date automatique dans Suivi Production (colonne Date
                  emballage).
                </p>
                <label className="grid max-w-xs gap-1 text-xs font-semibold text-slate-500">
                  Date emballage
                  <DateJmaFormField name="date_emballage" defaultValue={rapport?.date_emballage} required anneeFixe />
                </label>
                <p className="mt-3 text-xs font-semibold text-slate-500">
                  Date d&apos;expiration : {rapport?.date_peremption || "non renseignee"} (reprise
                  automatiquement du Conditionnement, pas modifiable ici)
                </p>
              </div>

              <div>
                <h2 className="mb-3 text-lg font-bold text-slate-900">Equipe</h2>
                <div className="grid gap-4 md:grid-cols-3">
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Nom chef de zone
                    <input
                      type="text"
                      name="emballage_chef_zone"
                      defaultValue={derniereFournee?.emballage_chef_zone || ""}
                      required
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Machine
                    <MachineSelectField
                      name="emballage_machine"
                      defaultValue={derniereFournee?.emballage_machine || ""}
                      machines={machines}
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Operateur
                    <input
                      type="text"
                      name="emballage_operateur"
                      defaultValue={derniereFournee?.emballage_operateur || ""}
                      required
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Scotcheuse
                    <input
                      type="text"
                      name="emballage_scotcheuse"
                      defaultValue={derniereFournee?.emballage_scotcheuse || ""}
                      required
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Nb de journaliers
                    <input
                      type="number"
                      step="1"
                      min="0"
                      name="nb_journaliers_emballage"
                      defaultValue={derniereFournee?.nb_journaliers_emballage ?? "0"}
                      required
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                </div>
              </div>

              <div>
                <h2 className="mb-3 text-lg font-bold text-slate-900">Temps</h2>
                <div className="grid gap-4 md:grid-cols-2">
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Temps demarrer
                    <TimeTextInput
                      name="emballage_temps_demarrer"
                      defaultValue={derniereFournee?.emballage_temps_demarrer}
                      required
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Temps arret
                    <TimeTextInput
                      name="emballage_temps_arret"
                      defaultValue={derniereFournee?.emballage_temps_arret}
                      required
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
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
                        defaultValue={derniereFournee?.[cause.field] ?? "0"}
                        required
                        className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                      />
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <h2 className="mb-1 text-lg font-bold text-slate-900">Production</h2>
                <p className="mb-3 text-xs text-slate-500">
                  Ce qui est saisi ici est retire de ce qui reste a emballer (visible dans le
                  Dashboard). Laisse la meme quantite pour corriger seulement les autres champs -
                  change-la pour ajouter un vrai nouveau lot.
                </p>
                <label className="grid max-w-xs gap-1 text-xs font-semibold text-slate-500">
                  Qt emballee
                  <input
                    type="number"
                    step="0.01"
                    name="quantite"
                    defaultValue={derniereFournee?.quantite ?? "0"}
                    required
                    className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                  />
                </label>
              </div>

              <div>
                <SubmitButton
                  pendingLabel="Enregistrement..."
                  className="rounded-full bg-amber-600 px-6 py-3 text-sm font-semibold text-white transition hover:bg-amber-500"
                >
                  {derniereFournee ? "Corriger cette fournee" : "Save"}
                </SubmitButton>
              </div>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
