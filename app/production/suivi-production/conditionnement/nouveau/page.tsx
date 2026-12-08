import { unstable_noStore as noStore } from "next/cache";
import { supabaseServer } from "@/lib/supabase-server";
import { canWritePageUser, getCurrentStockUser, isAdminUser } from "@/lib/stock-auth";
import { ChoixNomField } from "../choix-nom-field";
import { CLE_PAGE_NOMS_CONDITIONNEMENT, URL_PAGE_NOMS_CONDITIONNEMENT, lireNomsConditionnement } from "@/lib/noms-conditionnement";
import { MAX_CARTONS_FICHE_PLUS, MAX_FICHES_PLUS_PAR_CODE, sansLimiteFichePlus } from "@/lib/limites-saisie-production";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { fetchConditionnementZoneChaineOptions } from "@/lib/machines-conditionnement";
import { DatesFabricationPeremption } from "../dates-fabrication-peremption";
import { createManualConditionnementEntryAction } from "../../actions-saisie-manuelle";
import { ProduitEtLotFields } from "./produit-lot-fields";
import { lireLotsDepotBAction } from "../lots-depot-b-action";
import { SubmitButton } from "@/app/_components/submit-button";
import { TimeTextInput } from "@/app/_components/time-text-input";
import { BrouillonFormulaire } from "@/app/_components/brouillon-formulaire";
import { peutDemanderAutorisation } from "@/lib/autorisations-regles";

const ARRET_CAUSES = [
  { field: "arret_depot", label: "ARRET CAUSE DE DEPOT" },
  { field: "arret_consommable_non_livre", label: "ARRET CONSOMMABLE NON LIVRER" },
  {
    field: "arret_manque_conditionnement",
    label: "ARRET DUE AUX MANQUE ARTICLES DE CONDITIONNEMENT: FIN DE BATCH",
  },
  { field: "arret_manque_vrac", label: "ARRET manque VRAC" },
  { field: "arret_technique", label: "ARRET TECHNIQUE" },
  { field: "arret_coupure_courant", label: "ARRET COUPURE COURANT" },
  { field: "arret_raclage_vrac", label: "ARRET RACLAGE DE VRAC" },
  { field: "arret_changement_lot", label: "ARRET CHANGEMENT N° DE LOT" },
  { field: "arret_flacons_nc", label: "ARRET FLACONS NC/FLACONS NON SLEEVE" },
  { field: "arret_autre", label: "AUTRE ARRET" },
] as const;

type ArticleOption = { id: number; nom_article: string };

async function fetchAllArticles(): Promise<ArticleOption[]> {
  const rows: ArticleOption[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("articles")
      .select("id, nom_article")
      .order("nom_article", { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) break;

    const chunk = (data ?? []) as ArticleOption[];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

type SearchParams = Promise<{ erreur?: string }>;

export default async function NouvelleFicheConditionnementPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  noStore();
  const { erreur } = await searchParams;

  const currentStockUser = await getCurrentStockUser();
  const canWrite = await canWritePageUser(currentStockUser, "productionSuiviProductionConditionnement");
  const [nomsConditionnement, peutGererNoms] = await Promise.all([
    lireNomsConditionnement(),
    canWritePageUser(currentStockUser, CLE_PAGE_NOMS_CONDITIONNEMENT),
  ]);
  const lienGererNoms = peutGererNoms ? URL_PAGE_NOMS_CONDITIONNEMENT : undefined;
  const estAdmin = isAdminUser(currentStockUser);
  // Admin ou utilisateur sans maximum (aziz) : pas de limite de cartons ni de fiches "+" ; pour lui le vrac du code doit seulement suffire
  const sansLimite = estAdmin || sansLimiteFichePlus(currentStockUser);
  const articles = await fetchAllArticles();
  const zoneChaineOptions = await fetchConditionnementZoneChaineOptions();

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
                Nouvelle fiche Conditionnement
              </h1>
              <p className="mt-2 text-sm text-slate-600">
                Pour un lot qui ne vient pas d&apos;un programme deja dispatche - choisis Zone/Chaine,
                Produit et N de lot (un lot qui a du stock de vrac au Depot B), puis remplis le reste comme
                sur &quot;Entrer&quot;.
              </p>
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
              Lecture seule : creation de fiche cachee pour cet utilisateur.
            </p>
          ) : (
            <form action={createManualConditionnementEntryAction} className="grid gap-6">
              {/* Saisie refusee puis autorisee : ce qui etait rempli est remis */}
              {peutDemanderAutorisation(currentStockUser) ? <BrouillonFormulaire cle="fiche-conditionnement" erreur={erreur} /> : null}
              <div>
                <h2 className="mb-3 text-lg font-bold text-slate-900">Identification</h2>
                <div className="grid gap-4 md:grid-cols-3">
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Zone / Chaine
                    <select
                      name="zone_chaine"
                      defaultValue={`${zoneChaineOptions[0]?.zone}::${zoneChaineOptions[0]?.chaine}`}
                      required
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
                    >
                      {zoneChaineOptions.map((option) => (
                        <option
                          key={`${option.zone}::${option.chaine}`}
                          value={`${option.zone}::${option.chaine}`}
                        >
                          {option.zone} / {option.chaine}
                        </option>
                      ))}
                    </select>
                  </label>
                  <ProduitEtLotFields
                    articles={articles.map((article) => ({ id: article.id, label: article.nom_article }))}
                    chargerLots={lireLotsDepotBAction}
                    lotHorsListe={peutDemanderAutorisation(currentStockUser)}
                  />
                </div>
              </div>

              <div>
                <h2 className="mb-3 text-lg font-bold text-slate-900">Equipe</h2>
                <div className="grid gap-4 md:grid-cols-2">
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Nom chef de zone
                    <ChoixNomField
                      name="chef_zone"
                      noms={nomsConditionnement.chef_zone}
                      required
                      lienGerer={lienGererNoms}
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Nom chef de ligne
                    <ChoixNomField
                      name="chef_ligne"
                      noms={nomsConditionnement.chef_ligne}
                      required
                      lienGerer={lienGererNoms}
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Nom ravitailleur
                    <ChoixNomField
                      name="ravitailleur"
                      noms={nomsConditionnement.ravitailleur}
                      required
                      lienGerer={lienGererNoms}
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Nom tireur
                    <ChoixNomField
                      name="tireur"
                      noms={nomsConditionnement.tireur}
                      required
                      lienGerer={lienGererNoms}
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Nb de journaliers
                    <input
                      type="number"
                      step="1"
                      min="0"
                      name="nb_journaliers_conditionnement"
                      defaultValue="0"
                      required
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                </div>
              </div>

              <div>
                <h2 className="mb-1 text-lg font-bold text-slate-900">Production</h2>
                <p className="mb-3 text-xs text-slate-500">
                  Ce qui est saisi ici est retire de ce qu&apos;il reste a faire (visible dans le
                  Dashboard).
                  {sansLimite ? (
                    estAdmin ? null : (
                      <>
                        {" "}
                        <strong>Pas de maximum de cartons</strong>, mais le vrac du code doit pouvoir faire ces cartons :
                        sinon la fiche est refusee.
                      </>
                    )
                  ) : (
                    <>
                      {" "}
                      <strong>Maximum {MAX_CARTONS_FICHE_PLUS} cartons</strong> par fiche, et{" "}
                      <strong>{MAX_FICHES_PLUS_PAR_CODE} fiches + maximum pour un meme code</strong> : au-dela, seul
                      Mayoub peut enregistrer.
                    </>
                  )}
                </p>
                <div className="grid gap-4 md:grid-cols-3">
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Carton fabriquer
                    <input
                      type="number"
                      step="0.01"
                      name="qt_fabriquer"
                      max={sansLimite ? undefined : MAX_CARTONS_FICHE_PLUS}
                      defaultValue="0"
                      required
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Cadence
                    <input
                      type="number"
                      step="0.01"
                      name="cadence"
                      defaultValue="0"
                      required
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Releve poids reel
                    <input
                      type="number"
                      step="0.01"
                      name="poids_reel"
                      defaultValue="0"
                      required
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                </div>
                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  <DatesFabricationPeremption
                    defaultFabrication=""
                    dureeAns={null}
                  />
                </div>
              </div>

              <div>
                <h2 className="mb-3 text-lg font-bold text-slate-900">Dechets</h2>
                <div className="grid gap-4 md:grid-cols-3 xl:grid-cols-6">
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Sleeve
                    <input
                      type="number"
                      step="0.01"
                      name="dechet_sleeve"
                      defaultValue="0"
                      required
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Capsule
                    <input
                      type="number"
                      step="0.01"
                      name="dechet_capsule"
                      defaultValue="0"
                      required
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Pompe
                    <input
                      type="number"
                      step="0.01"
                      name="dechet_pompe"
                      defaultValue="0"
                      required
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Flacon
                    <input
                      type="number"
                      step="0.01"
                      name="dechet_flacon"
                      defaultValue="0"
                      required
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Pot
                    <input
                      type="number"
                      step="0.01"
                      name="dechet_pot"
                      defaultValue="0"
                      required
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Etiquette
                    <input
                      type="number"
                      step="0.01"
                      name="dechet_etiquette"
                      defaultValue="0"
                      required
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Etui
                    <input
                      type="number"
                      step="0.01"
                      name="dechet_etui"
                      defaultValue="0"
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
                        defaultValue="0"
                        required
                        className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                      />
                    </label>
                  ))}
                </div>
                <div className="mt-4 grid gap-4 md:grid-cols-3">
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Temps demarage lot
                    <TimeTextInput
                      name="temps_demarage_lot"
                      required
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold text-slate-500">
                    Temps arret batch
                    <TimeTextInput
                      name="temps_arret_batch"
                      required
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                </div>
              </div>

              <div>
                <SubmitButton
                  pendingLabel="Creation..."
                  className="rounded-full bg-amber-600 px-6 py-3 text-sm font-semibold text-white transition hover:bg-amber-500"
                >
                  Creer et enregistrer
                </SubmitButton>
              </div>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
