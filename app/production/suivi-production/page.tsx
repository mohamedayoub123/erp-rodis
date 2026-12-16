import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { SearchableFilterInput } from "@/app/_components/searchable-filter-input";
import { canDeletePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { matchesArticleSearch } from "@/lib/article-search";
import { SuiviProductionTableBody } from "./suivi-production-table-body";
import { cleChoix, lireTousLesChoix } from "@/lib/conditionnement-codes-vrac";
import type { RepartitionEmballage } from "@/lib/emballage-par-code-vrac";
import { computePlCodesByGroupeId } from "@/lib/programme-pl-code";
import { fetchAllRows, RAPPORT_COLUMNS, CARTON_ENTRY_COLUMNS, EMBALLAGE_ENTRY_COLUMNS } from "./lectures-liste";
import type { LigneRow, RapportRow, EntryRow, StageEntry } from "./types-liste";
import { buildDisplayRows, trierLignes } from "./calcul-liste";
import { rangerParCodeVrac } from "./ranger-par-code-vrac";
import { lireRepartitionsEmballage } from "@/lib/emballage-par-code-vrac-lecture";
import { FABRICATION_ARRET_LABELS, ARRET_LABELS, EMBALLAGE_ARRET_LABELS } from "./arrets-liste";

const PAGE_SIZE = 200;

type SearchParams = Promise<{ code?: string; produit?: string; date?: string; page?: string }>;

export default async function SuiviProductionListPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  noStore();
  const currentUser = await getCurrentStockUser();
  const canDelete = await canDeletePageUser(currentUser, "productionSuiviProductionListe");
  const params = await searchParams;
  const codeFilter = (params.code || "").trim().toLowerCase();
  const produitFilter = (params.produit || "").trim().toLowerCase();
  const dateFilter = (params.date || "").trim();
  const hasFilters = Boolean(codeFilter || produitFilter || dateFilter);
  const currentPage = Math.max(1, Number(params.page || "1") || 1);

  const [lignesResult, rapportsResult, vracResult, cartonResult, emballageResult] = await Promise.all([
    fetchAllRows<LigneRow>(
      "programme_lignes",
      "id, zone, chaine, produit, numero_lot, numero_lot_detail, date_jour, vrac_a_fabriquer, qt_carton, groupe_id, created_at, exclu_rapports"
    ),
    fetchAllRows<RapportRow>("production_rapports", RAPPORT_COLUMNS),
    fetchAllRows<EntryRow>("production_vrac_entries", "id, programme_ligne_id, code, quantite, date_jour"),
    fetchAllRows<EntryRow>("production_carton_entries", CARTON_ENTRY_COLUMNS),
    fetchAllRows<EntryRow>("production_emballage_entries", EMBALLAGE_ENTRY_COLUMNS),
  ]);

  const fetchError =
    lignesResult.error || rapportsResult.error || vracResult.error || cartonResult.error || emballageResult.error;

  // Lignes marquees "erreur de saisie" (voir scripts/sql/exclude_pd1_pd2_bad_data.sql)
  // - masquees de Suivi Production sans rien supprimer.
  const lignesVisibles = lignesResult.rows.filter((ligne) => !ligne.exclu_rapports);

  const plCodeByGroupeId = await computePlCodesByGroupeId(lignesVisibles);
  // Un composant client ne peut pas recevoir une Map en prop (non
  // serialisable au travers de la frontiere serveur/client) - converti en
  // objet simple juste avant de le passer a SuiviProductionTableBody.
  const plCodeByGroupeIdObject = Object.fromEntries(plCodeByGroupeId);

  const lignesParCodeProgramme = buildDisplayRows(
    lignesVisibles,
    rapportsResult.rows,
    vracResult.rows,
    cartonResult.rows,
    emballageResult.rows
  );

  // Codes VRAC choisis au Conditionnement (Dashboard) : le Conditionnement et l'Emballage se lisent sous ce code, le code du programme ne vaut
  // que pour le vrac (Fabrication). Table absente (script SQL pas lance) : rien ne change.
  const resultatChoix = await lireTousLesChoix();
  const codesVracParCle: Record<string, { codeVrac: string; quantite: number }[]> = {};
  if (resultatChoix.ok) {
    for (const [cle, choix] of resultatChoix.parLigneCode) {
      codesVracParCle[cle] = choix.map((c) => ({ codeVrac: c.codeVrac, quantite: c.quantite }));
    }
  }
  // 2 codes vrac ou plus sur une meme saisie : chaque fournee va a son code. Lecture en erreur : elle reste sous le code du programme.
  const repartitions = await lireRepartitionsEmballage(
    resultatChoix.ok
      ? [...resultatChoix.parLigneCode.values()].filter((liste) => liste.length > 1).map(([choix]) => ({ ligneId: choix.ligneId, code: choix.code }))
      : [],
  ).catch(() => new Map<string, RepartitionEmballage>());
  const allRows = trierLignes(
    rangerParCodeVrac(lignesParCodeProgramme, (ligneId, code) => {
      const cle = cleChoix(ligneId, code);
      const codes = (codesVracParCle[cle] ?? []).map((c) => c.codeVrac);
      return codes.length === 0 ? null : { codes, ...repartitions.get(cle) };
    }),
  );
  const produitDe = (row: (typeof allRows)[number]) => (row.cond?.ligne ?? row.ligne).produit;

  const codeOptions = [...new Set(allRows.map((row) => row.displayCode))]
    .sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }))
    .map((label, id) => ({ id, label }));
  const produitOptions = [...new Set(allRows.map(produitDe).filter((p): p is string => Boolean(p)))]
    .sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }))
    .map((label, id) => ({ id, label }));

  // Repli auto sur une section (Conditionnement/Emballage) dont seule une
  // fournee repliee correspond au filtre date - sinon le groupe apparaitrait
  // dans les resultats sans montrer visiblement pourquoi il matche.
  const initialExpandedByKey: Record<string, { cond: boolean; emb: boolean }> = {};

  function stageEntryMatchesDate(entry: StageEntry | null): boolean {
    return Boolean(dateFilter && entry?.date === dateFilter);
  }

  const rows = allRows.filter((row) => {
    if (codeFilter && !row.displayCode.toLowerCase().includes(codeFilter)) {
      return false;
    }
    if (produitFilter && !matchesArticleSearch(produitDe(row), produitFilter)) {
      return false;
    }
    // Une ligne a plusieurs dates possibles (date du programme, date de
    // chaque etape faite, y compris sur les fournees repliees) - le filtre
    // matche si l'une d'elles correspond, pas seulement la date du
    // programme/de la ligne de base, sinon une ligne dont seule l'etape
    // (ou une fournee repliee) a ete faite au jour recherche resterait
    // invisible.
    if (dateFilter) {
      const condExtraMatch = row.conditionnementExtras.some((extra) => stageEntryMatchesDate(extra.conditionnement));
      const embExtraMatch = row.emballageExtras.some((extra) => stageEntryMatchesDate(extra.emballage));
      const matches =
        row.ligne.date_jour === dateFilter ||
        stageEntryMatchesDate(row.fabrication) ||
        stageEntryMatchesDate(row.conditionnement) ||
        stageEntryMatchesDate(row.emballage) ||
        condExtraMatch ||
        embExtraMatch;
      if (!matches) return false;
      if (condExtraMatch || embExtraMatch) {
        initialExpandedByKey[row.key] = { cond: condExtraMatch, emb: embExtraMatch };
      }
    }
    return true;
  });

  // Table tres large (plus de 100 colonnes) - avec des milliers de lignes,
  // tout rendre d'un coup fait exploser le temps de rendu et la memoire.
  const totalRows = rows.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / PAGE_SIZE));
  const pageFrom = (currentPage - 1) * PAGE_SIZE;
  const pagedRows = rows.slice(pageFrom, pageFrom + PAGE_SIZE);

  const buildPageHref = (page: number) => {
    const qs = new URLSearchParams();
    qs.set("page", String(page));
    if (params.code) qs.set("code", params.code);
    if (params.produit) qs.set("produit", params.produit);
    if (params.date) qs.set("date", params.date);
    return `/production/suivi-production?${qs.toString()}`;
  };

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
                Suivi Production
              </h1>
              <p className="mt-2 text-sm text-slate-600">
                Une ligne par jour d&apos;activite (Fabrication / Conditionnement / Emballage) - un
                meme code peut avoir plusieurs lignes si ses etapes ont ete faites a des jours
                differents.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/production" label="Retour production" />
              <RefreshButton />
            </div>
          </div>
        </section>

        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <form className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto_auto]">
            <SearchableFilterInput
              name="code"
              defaultValue={params.code || ""}
              options={codeOptions}
              placeholder="Code (N Lot)"
            />
            <SearchableFilterInput
              name="produit"
              defaultValue={params.produit || ""}
              options={produitOptions}
              placeholder="Produit"
            />
            <input
              type="date"
              name="date"
              defaultValue={params.date || ""}
              className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
            />
            <button
              type="submit"
              className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white"
            >
              Filtrer
            </button>
            {hasFilters ? (
              <Link
                href="/production/suivi-production"
                className="rounded-2xl border border-slate-200 px-5 py-3 text-center text-sm font-semibold text-slate-700"
              >
                Effacer
              </Link>
            ) : null}
          </form>
        </section>

        {fetchError ? (
          <div className="rounded-[1.75rem] border border-red-200 bg-red-50 p-6 text-sm text-red-700 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            Erreur de lecture des donnees : {fetchError}
          </div>
        ) : rows.length === 0 ? (
          <div className="rounded-[1.75rem] border border-black/5 bg-white p-8 text-center text-sm text-slate-500 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            {hasFilters
              ? "Aucun resultat pour ce filtre."
              : "Aucun rapport enregistre pour le moment. Ouvre une ligne depuis le Dashboard pour en ajouter un."}
          </div>
        ) : (
          <section className="overflow-hidden rounded-[2rem] border border-black/5 bg-white shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
            <div className="max-h-[75vh] overflow-auto">
              <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
                <thead className="bg-slate-50 text-slate-950">
                  <tr>
                    <th rowSpan={2} className="sticky top-0 z-20 border-b border-slate-200 bg-slate-50 px-6 py-3 font-semibold align-bottom">
                      Article
                    </th>
                    <th rowSpan={2} className="sticky top-0 z-20 border-b border-slate-200 bg-slate-50 px-6 py-3 font-semibold align-bottom">
                      Code vrac
                      <span className="block text-xs font-normal text-slate-500">Conditionnement et Emballage : sous le code vrac donne</span>
                    </th>
                    <th rowSpan={2} className="sticky top-0 z-20 border-b border-slate-200 bg-slate-50 px-6 py-3 font-semibold align-bottom">
                      Vrac demande
                    </th>
                    <th rowSpan={2} className="sticky top-0 z-20 border-b border-slate-200 bg-slate-50 px-6 py-3 font-semibold align-bottom">
                      Carton demande
                    </th>
                    <th rowSpan={2} className="sticky top-0 z-20 border-b border-slate-200 bg-slate-50 px-6 py-3 font-semibold align-bottom">
                      Programme (PL)
                    </th>
                    <th colSpan={22} className="sticky top-0 z-20 border-b border-slate-200 bg-violet-50 px-6 py-2 text-center font-bold text-violet-800">
                      Test labo
                    </th>
                    <th colSpan={33} className="sticky top-0 z-20 border-b border-slate-200 bg-amber-50 px-6 py-2 text-center font-bold text-amber-800">
                      Fabrication
                    </th>
                    <th colSpan={33} className="sticky top-0 z-20 border-b border-slate-200 bg-sky-50 px-6 py-2 text-center font-bold text-sky-800">
                      Conditionnement
                    </th>
                    <th colSpan={15} className="sticky top-0 z-20 border-b border-slate-200 bg-emerald-50 px-6 py-2 text-center font-bold text-emerald-800">
                      Emballage
                    </th>
                    <th rowSpan={2} className="sticky top-0 z-20 border-b border-slate-200 bg-slate-50 px-6 py-3 font-semibold align-bottom">
                      Actions
                    </th>
                  </tr>
                  <tr>
                    {/* Test labo */}
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Date prise echantillon</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Heure prise echantillon</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Heure debut analyse</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Heure fin analyse</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">pH</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Densite</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Viscosite</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Degre alcool</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Stabilite</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Couleur</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Temperature test</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Odeur</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Taux humidite</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Pression atmospherique</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Texture</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Statut qualite</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Sous derogation</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Motif derogation</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Remarque</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Laboratoire</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Saisi par (test labo)</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Date saisie (test labo)</th>

                    {/* Fabrication */}
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Date fabrication</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Machine fabrication</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Type</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Preparateur</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Nb journaliers</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Cuve 1</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Poids cuve 1</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Cuve 2</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Poids cuve 2</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Cuve 3</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Poids cuve 3</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Cuve 4</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Poids cuve 4</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Debut preparation</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Envoi echantillon labo</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Fin test</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Vidange</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Vrac fabrique</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Qt vrac recupere</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Code vrac recupere</th>
                    {FABRICATION_ARRET_LABELS.map(({ field, label }) => (
                      <th key={field} className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">
                        {label}
                      </th>
                    ))}
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Saisi par (fabrication)</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Date saisie (fabrication)</th>

                    {/* Conditionnement */}
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Date conditionnement</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Zone</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Chaine</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Chef zone</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Chef ligne</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Ravitailleur</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Tireur</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Nb journaliers</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Cadence</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Poids reel</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Dechet sleeve</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Dechet capsule</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Dechet pompe</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Dechet flacon</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Dechet pot</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Dechet etiquette</th>
                    {ARRET_LABELS.map(({ field, label }) => (
                      <th key={field} className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">
                        {label}
                      </th>
                    ))}
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Demarage lot</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Arret batch</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Date fabrication</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Date peremption</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Carton fabrique</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Saisi par (conditionnement)</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Date saisie (conditionnement)</th>

                    {/* Emballage */}
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Date emballage</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Machine emballage</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Operateur emballage</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Scotcheuse</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Nb journaliers</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Demarage emballage</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Arret emballage</th>
                    {EMBALLAGE_ARRET_LABELS.map(({ field, label }) => (
                      <th key={field} className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">
                        {label}
                      </th>
                    ))}
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Quantite emballage</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Saisi par (emballage)</th>
                    <th className="sticky top-[49px] z-10 bg-slate-50 px-6 py-3 font-semibold">Date saisie (emballage)</th>
                  </tr>
                </thead>
                <SuiviProductionTableBody
                  rows={pagedRows}
                  plCodeByGroupeId={plCodeByGroupeIdObject}
                  codesVracParCle={codesVracParCle}
                  canDelete={canDelete}
                  initialExpandedByKey={initialExpandedByKey}
                />
              </table>
            </div>
          </section>
        )}

        {totalRows > 0 ? (
          <div className="flex items-center justify-between rounded-[1.75rem] border border-black/5 bg-white px-6 py-4 text-sm shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <p className="text-slate-500">
              Lignes {pageFrom + 1} a {Math.min(pageFrom + PAGE_SIZE, totalRows)} sur {totalRows}
            </p>

            <div className="flex gap-3">
              <Link
                href={buildPageHref(Math.max(1, currentPage - 1))}
                className={`rounded-full px-4 py-2 font-semibold ${
                  currentPage === 1
                    ? "pointer-events-none bg-slate-100 text-slate-400"
                    : "bg-slate-950 text-white"
                }`}
              >
                Precedent
              </Link>
              <Link
                href={buildPageHref(Math.min(totalPages, currentPage + 1))}
                className={`rounded-full px-4 py-2 font-semibold ${
                  currentPage >= totalPages
                    ? "pointer-events-none bg-slate-100 text-slate-400"
                    : "bg-slate-950 text-white"
                }`}
              >
                Suivant
              </Link>
            </div>
          </div>
        ) : null}
      </div>
    </main>
  );
}
