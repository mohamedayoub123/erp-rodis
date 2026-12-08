import { notFound } from "next/navigation";
import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { supabaseServer } from "@/lib/supabase-server";
import { canWritePageUser, getCurrentStockUser, isAdminUser } from "@/lib/stock-auth";
import { configFicheDirect } from "@/lib/fiche-direct-salle";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { formatDate } from "../../../suivi/calcul";
import { formatDateTime } from "@/lib/format-date";
import { vracLabelFromName } from "@/lib/gamme-families";
import { FabricationForm } from "./fabrication-form";
import { messageSiTestLaboInvalide } from "../../controles";
import { chercherAutorisation } from "@/lib/autorisations";
import { peutDemanderAutorisation } from "@/lib/autorisations-regles";
import { fetchVracDepotB } from "@/lib/vrac-depot-b";
import { noteVracEnRecuperationFabrication } from "@/lib/vrac-a-recuperer";
import { fetchMachinesByType } from "@/lib/machines-by-type";

type LigneInfo = {
  id: number;
  zone: string;
  chaine: string;
  produit: string | null;
  date_jour: string;
  numero_lot: string | null;
  article_id: number | null;
};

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
  nb_journaliers_fabrication: number | null;
  temps_debut_preparation: string | null;
  temps_envoi_echantillon_labo: string | null;
  temps_fin_test: string | null;
  temps_vidange: string | null;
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
  utilisateur_fabrication: string | null;
  date_saisie_fabrication: string | null;
};

type SearchParams = Promise<{ code?: string; erreur?: string }>;

export default async function RapportFabricationPage({
  params,
  searchParams,
}: {
  params: Promise<{ ligneId: string }>;
  searchParams: SearchParams;
}) {
  noStore();
  const { ligneId } = await params;
  const ligneIdNumber = Number(ligneId);
  const { code: codeParam, erreur } = await searchParams;
  // Comme Conditionnement/Emballage : code du lot precis pour cette saisie
  // (ex: "AA4141V" parmi les 3 codes d'une ligne decoupee en plusieurs lots)
  // - vide seulement pour un lien genere avant l'ajout du suivi par code.
  const code = (codeParam || "").trim();

  if (!ligneIdNumber) {
    notFound();
  }

  const currentStockUser = await getCurrentStockUser();
  const canWrite = await canWritePageUser(currentStockUser, "productionSuiviProductionFabrication");

  const RAPPORT_FIELDS =
    "machine, type_fabrication, preparateur, cuve_1_numero, cuve_1_poids, cuve_2_numero, cuve_2_poids, cuve_3_numero, cuve_3_poids, cuve_4_numero, cuve_4_poids, nb_journaliers_fabrication, temps_debut_preparation, temps_envoi_echantillon_labo, temps_fin_test, temps_vidange, vrac_fabrique, qt_a_recuperer, qt_vrac_recupere, code_vrac_recupere, fabrication_arret_absence_air, fabrication_arret_absence_vapeur, fabrication_arret_attente_aspiration_aqueuse, fabrication_arret_attente_cuves_mobiles, fabrication_arret_attente_eau_osmosee, fabrication_arret_coupure_electrique, fabrication_arret_maintenance_plateforme, fabrication_arret_manque_cuves_mobiles, fabrication_arret_probleme_pompe, fabrication_arret_probleme_ph, fabrication_arret_probleme_technique, date_fabrication_conditionnement, utilisateur_fabrication, date_saisie_fabrication";

  const [{ data: ligneData }, { data: rapportData }] = await Promise.all([
    supabaseServer
      .from("programme_lignes")
      .select("id, zone, chaine, produit, date_jour, numero_lot, article_id")
      .eq("id", ligneIdNumber)
      .maybeSingle(),
    supabaseServer
      .from("production_rapports")
      .select(RAPPORT_FIELDS)
      .eq("programme_ligne_id", ligneIdNumber)
      .eq("code", code)
      .maybeSingle(),
  ]);

  const ligne = ligneData as LigneInfo | null;
  let rapport = rapportData as RapportInfo | null;

  // Meme repli que Conditionnement/Emballage : seulement pour une ligne
  // jamais decoupee en plusieurs lots, l'ancien rapport partage (code "")
  // reste sans ambiguite le bon prefill.
  if (!rapport && code) {
    const numeroLotCodes = (ligne?.numero_lot || "").split(",").map((c) => c.trim()).filter(Boolean);
    if (numeroLotCodes.length <= 1) {
      const { data: legacyRapport } = await supabaseServer
        .from("production_rapports")
        .select(RAPPORT_FIELDS)
        .eq("programme_ligne_id", ligneIdNumber)
        .eq("code", "")
        .maybeSingle();
      rapport = legacyRapport as RapportInfo | null;
    }
  }

  if (!ligne) {
    notFound();
  }

  let erreurTestLabo = await messageSiTestLaboInvalide(ligne.id, code);
  // Compte qui peut demander une autorisation : la fiche s'ouvre sans Test labo quand l'admin a dit oui (lib/autorisations.ts)
  const peutDemander = canWrite && peutDemanderAutorisation(currentStockUser);
  if (peutDemander && erreurTestLabo) {
    const reponse = await chercherAutorisation(
      {
        utilisateur: currentStockUser,
        etape: "fabrication",
        code,
        ligneId: ligne.id,
        titre: "Fabrication",
        url: `/production/suivi-production/fabrication/${ligne.id}?code=${encodeURIComponent(code)}`,
      },
      [{ type: "test_labo", message: erreurTestLabo }],
      null
    );
    if (reponse.autorise) erreurTestLabo = null;
  }

  // Tous les lots de vrac deja au Depot B (credites via "Qt a recuperer" ou Test labo "A recuperer") : le "Code vrac recupere"
  // se choisit dans cette liste, un code qui n'existe pas n'est pas accepte.
  const vracRecupereLots = await fetchVracDepotB();

  // Vrac deja mis en recuperation par CETTE fiche (ligne de stock du Depot B creee a son Enregistrer) : pre-remplit "Qt mise en
  // recuperation". Lu depuis le stock, jamais depuis qt_a_recuperer (ancien "mis de cote", sans stock derriere). Une erreur de lecture
  // est affichee a la place du formulaire : un formulaire a 0 ferait effacer par erreur ce qui est deja en recuperation au prochain Save.
  let qtMiseEnRecuperation = 0;
  let erreurLectureRecuperation: string | null = null;
  if (code) {
    const { data: misesEnRecuperation, error: misesEnRecuperationError } = await supabaseServer
      .from("lots_stock")
      .select("qte_entree")
      .eq("note", noteVracEnRecuperationFabrication(ligne.id, code))
      .gt("qte_entree", 0);
    if (misesEnRecuperationError) {
      erreurLectureRecuperation = `Impossible de lire le vrac deja mis en recuperation pour ce code (${misesEnRecuperationError.message}). Recharge la page.`;
    } else {
      qtMiseEnRecuperation =
        Math.round(
          ((misesEnRecuperation ?? []) as { qte_entree: number | null }[]).reduce((somme, ligneStock) => somme + Number(ligneStock.qte_entree ?? 0), 0) * 1000
        ) / 1000;
    }
  }

  const machines = await fetchMachinesByType("Fabrication");

  // Fiche en direct : une salle par ligne + code (un seul rapport de Fabrication par ligne et par code). null tant que la cle publique
  // Supabase n'est pas renseignee : la fiche marche alors comme avant.
  const direct = configFicheDirect("fabrication", ligne.id, code, currentStockUser);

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
                Rapport Fabrication
              </h1>
              <p className="mt-2 text-sm text-slate-600">
                {formatDate(ligne.date_jour)} - {ligne.zone} / {ligne.chaine} -{" "}
                {vracLabelFromName(ligne.produit) || "-"}
                {code ? ` - Lot ${code}` : ligne.numero_lot ? ` - Lot ${ligne.numero_lot}` : ""}
              </p>
              {rapport?.utilisateur_fabrication ? (
                <p className="mt-1 text-xs text-slate-500">
                  Derniere saisie par {rapport.utilisateur_fabrication}
                  {rapport.date_saisie_fabrication
                    ? ` (${formatDateTime(rapport.date_saisie_fabrication)})`
                    : ""}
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
          ) : erreurTestLabo ? (
            <div className="flex flex-col items-start gap-3 rounded-2xl bg-violet-50 px-4 py-4 text-sm font-medium text-violet-800">
              <p>{erreurTestLabo}</p>
              <Link
                href={`/production/suivi-production/fabrication/${ligne.id}/test-labo?code=${encodeURIComponent(code)}`}
                className="rounded-full bg-violet-700 px-4 py-2 text-xs font-semibold text-white"
              >
                Aller au Test labo
              </Link>
            </div>
          ) : erreurLectureRecuperation ? (
            <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{erreurLectureRecuperation}</p>
          ) : (
            <FabricationForm
              ligneId={ligne.id}
              code={code}
              rapport={rapport}
              vracRecupereLots={vracRecupereLots}
              qtMiseEnRecuperationInitiale={qtMiseEnRecuperation}
              machines={machines}
              ligneDateJour={ligne.date_jour}
              direct={direct}
              avisDirectInactif={!direct && isAdminUser(currentStockUser)}
              brouillon={peutDemander ? { cle: `fabrication:${ligne.id}:${code}`, erreur } : null}
            />
          )}
        </section>
      </div>
    </main>
  );
}
