import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { canDeletePageUser, canViewPageUser, canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { SimplePrintButton } from "@/app/_components/simple-print-button";
import { ImportMpExportButton } from "./import-mp-export-button";
import { DeleteIconButton } from "@/app/_components/delete-icon-button";
import { SubmitButton } from "@/app/_components/submit-button";
import { SearchableFilterInput } from "@/app/_components/searchable-filter-input";
import { formatDate } from "@/lib/format-date";
import { DateJmaFormField } from "@/app/_components/date-jma-input";
import { matchesArticleSearch } from "@/lib/article-search";
import { encodeDossierId } from "./dossier-id";
import { deleteDossierImportsAction } from "./actions-suppression";
import { updateDossierMpStatutAction, updateDossierMpTransportAction } from "./actions-modification";
import { MODES_TRANSPORT, STATUT_DOSSIER_MP_OPTIONS, statutDossierMpBadgeClass } from "./constants";
import {
  CLE_PAGE_SUIVI_CONTENEURS,
  LIBELLE_PHASE,
  URL_PAGE_IMPORT_MP,
  URL_PAGE_SUIVI_CONTENEURS,
  classePhase,
  resumerEtat,
  suiviConfigure,
} from "@/lib/suivi-conteneur";
import { doitActualiser, lireLignesSuivi, type LigneSuivi } from "@/lib/suivi-conteneur-db";
import { enregistrerConteneursDossierAction, supprimerConteneurSuiviAction } from "./suivi/actions";
import { ActualisationAuto } from "./suivi/actualisation-auto";
import { dossierKey } from "@/lib/dossier-import-mp";
import {
  fetchAllImports,
  fetchAllDossierStatuts,
  fetchAllBcLigneInfo,
  lireModesTransport,
  lireMoisPrevus,
  type ImportRow,
  type DossierGroup,
  type BcLigneInfo,
  doss4dSortValue,
} from "./donnees";
import { SaisieMoisPrevu } from "./saisie-mois-prevu";

type SearchParams = Promise<{
  statut?: string | string[];
  article?: string;
  code?: string;
  doss_erp?: string;
  doss_4d?: string;
  date_debut?: string;
  date_fin?: string;
  erreur?: string;
  ok?: string;
  avertissement?: string;
}>;

export default async function CommandeMpPage({ searchParams }: { searchParams: SearchParams }) {
  noStore();
  const params = await searchParams;
  // Plusieurs cases "Statut" peuvent etre cochees a la fois - Next.js ne
  // renvoie un tableau que quand il y a 2+ valeurs pour la meme cle dans
  // l'URL (?statut=A&statut=B), une seule reste une simple chaine.
  const statutFilter = params.statut ? (Array.isArray(params.statut) ? params.statut : [params.statut]) : [];
  const articleFilter = (params.article || "").trim();
  const codeFilter = (params.code || "").trim().toLowerCase();
  const dossErpFilter = (params.doss_erp || "").trim().toLowerCase();
  const doss4dFilter = (params.doss_4d || "").trim().toLowerCase();
  const dateDebutFilter = (params.date_debut || "").trim();
  const dateFinFilter = (params.date_fin || "").trim();
  const hasFilters = Boolean(
    statutFilter.length > 0 ||
      articleFilter ||
      codeFilter ||
      dossErpFilter ||
      doss4dFilter ||
      dateDebutFilter ||
      dateFinFilter
  );

  const currentUser = await getCurrentStockUser();
  const canEdit = await canWritePageUser(currentUser, "commandeMp");
  const canDelete = await canDeletePageUser(currentUser, "commandeMp");
  const canViewSuivi = await canViewPageUser(currentUser, CLE_PAGE_SUIVI_CONTENEURS);

  const [{ rows, error }, { rows: statutRows }, bcLigneRows, suivi, transport, moisPrevus] = await Promise.all([
    fetchAllImports(),
    fetchAllDossierStatuts(),
    fetchAllBcLigneInfo(),
    lireLignesSuivi(),
    lireModesTransport(),
    lireMoisPrevus(),
  ]);

  // Conteneurs suivis, regroupes par dossier (meme cle que les groupes ci-dessous)
  const suiviParDossier = new Map<string, LigneSuivi[]>();
  for (const ligne of suivi.lignes) {
    const cle = dossierKey(ligne.n_doss_4d, ligne.n_doss_erp);
    const liste = suiviParDossier.get(cle) ?? [];
    liste.push(ligne);
    suiviParDossier.set(cle, liste);
  }

  // Retour sur la meme liste (filtres conserves) apres un ajout / retrait de conteneur
  const paramsRetour = new URLSearchParams();
  for (const statut of statutFilter) paramsRetour.append("statut", statut);
  for (const cle of ["article", "code", "doss_erp", "doss_4d", "date_debut", "date_fin"] as const) {
    const valeur = params[cle];
    if (valeur) paramsRetour.set(cle, valeur);
  }
  const urlRetour = `${URL_PAGE_IMPORT_MP}${paramsRetour.toString() ? `?${paramsRetour.toString()}` : ""}`;

  const bcLigneById = new Map(bcLigneRows.map((row) => [row.id, row]));

  const statutByDossier = new Map(
    statutRows.map((row) => [
      dossierKey(row.n_doss_4d, row.n_doss_erp),
      { statut: row.statut, datePrevueReception: row.date_prevue_reception },
    ])
  );

  const byDossier = new Map<string, ImportRow[]>();
  for (const row of rows) {
    const key = dossierKey(row.n_doss_4d_import, row.n_doss_erp_import);
    const list = byDossier.get(key) ?? [];
    list.push(row);
    byDossier.set(key, list);
  }

  const groups: DossierGroup[] = [...byDossier.entries()]
    .map(([key, groupRows]) => {
      const first = groupRows[0];
      const statutInfo = statutByDossier.get(key);
      // Une Reception cree sa propre ligne dans bons_commande_mp_imports
      // (pour l'historique), avec le meme dossier - il ne faut pas la
      // recompter dans "Qte importee"/"Nb articles" en plus du "Creer
      // import" qui l'a fait arriver, sinon les totaux doublent des qu'on
      // receptionne (ex: 50 importes + 50 receptionnes affichait 100).
      const arrivalRows = groupRows.filter((row) => row.lot_stock_id === null);
      const bcLignes = groupRows.map((row) => bcLigneById.get(row.bc_ligne_id)).filter(Boolean) as BcLigneInfo[];
      return {
        nDoss4d: first.n_doss_4d_import,
        nDossErp: first.n_doss_erp_import,
        nbArticles: new Set(arrivalRows.map((row) => row.bc_ligne_id)).size,
        quantiteTotale: arrivalRows.reduce((sum, row) => sum + Number(row.quantite_importee ?? 0), 0),
        dateRecente: groupRows.reduce<string | null>((latest, row) => {
          if (!row.date_import) return latest;
          if (!latest || row.date_import > latest) return row.date_import;
          return latest;
        }, null),
        statut: statutInfo?.statut ?? STATUT_DOSSIER_MP_OPTIONS[0],
        datePrevueReception: statutInfo?.datePrevueReception ?? null,
        modeTransport: transport.parDossier.get(key) ?? null,
        etd: moisPrevus.parDossier.get(key)?.etd ?? null,
        eta: moisPrevus.parDossier.get(key)?.eta ?? null,
        codes: [...new Set(bcLignes.map((ligne) => ligne.code))],
        articles: [...new Set(bcLignes.map((ligne) => ligne.article_label).filter((label): label is string => Boolean(label)))],
      };
    })
    .filter((group) => {
      if (statutFilter.length > 0 && !statutFilter.includes(group.statut)) return false;
      if (codeFilter && !group.codes.some((code) => code.toLowerCase().includes(codeFilter))) return false;
      if (dossErpFilter && !(group.nDossErp || "").toLowerCase().includes(dossErpFilter)) return false;
      if (doss4dFilter && !(group.nDoss4d || "").toLowerCase().includes(doss4dFilter)) return false;
      if (articleFilter && !group.articles.some((article) => matchesArticleSearch(article, articleFilter))) {
        return false;
      }
      if (dateDebutFilter && (!group.dateRecente || group.dateRecente < dateDebutFilter)) return false;
      if (dateFinFilter && (!group.dateRecente || group.dateRecente > dateFinFilter)) return false;
      return true;
    })
    .sort((a, b) => doss4dSortValue(b.nDoss4d) - doss4dSortValue(a.nDoss4d));

  // Conteneurs affiches dont le suivi doit etre mis a jour : le composant ActualisationAuto s'en charge sans clic
  const lignesSuiviAffichees = groups.flatMap((group) => suiviParDossier.get(dossierKey(group.nDoss4d, group.nDossErp)) ?? []);
  const suiviActif = suiviConfigure();
  const idsAActualiser = suiviActif
    ? lignesSuiviAffichees.filter((ligne) => doitActualiser(ligne, false)).map((ligne) => ligne.id)
    : [];
  const suiviEnAttente = lignesSuiviAffichees.some((ligne) => !ligne.etat);

  const articleOptions = [
    ...new Set(
      bcLigneRows
        .map((row) => row.article_label)
        .filter((label): label is string => Boolean(label))
    ),
  ].map((label, index) => ({ id: index, label }));

  const codeOptions = [...new Set(bcLigneRows.map((row) => row.code))].map((label, index) => ({
    id: index,
    label,
  }));

  const dossErpOptions = [
    ...new Set(rows.map((row) => row.n_doss_erp_import).filter((label): label is string => Boolean(label))),
  ].map((label, index) => ({ id: index, label }));

  const doss4dOptions = [
    ...new Set(rows.map((row) => row.n_doss_4d_import).filter((label): label is string => Boolean(label))),
  ].map((label, index) => ({ id: index, label }));

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#edf8ff_0%,#f8fcff_48%,#ffffff_100%)] px-6 py-8 text-slate-900 lg:px-10">
      <div className="mx-auto w-full space-y-6">
        <div className="flex flex-col gap-4 rounded-[2rem] border border-black/5 bg-white/85 p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)] backdrop-blur sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.18em] text-sky-700">
              ERP Rodis
            </p>
            <h1 className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">Import MP</h1>
            <p className="mt-2 text-sm leading-6 text-slate-600 sm:text-base">
              Vue calculee : regroupe automatiquement les imports enregistres depuis les BC qui
              partagent le meme dossier 4D / ERP.
            </p>
          </div>

          <div className="no-print flex flex-wrap gap-3">
            <BackButton href="/stock/matiere-premiere" label="Retour gestion stock MP" />
            <RefreshButton />
            <Link
              href="/stock/matiere-premiere/commande/prix"
              className="rounded-full border border-slate-200 px-5 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              Prix des lots
            </Link>
            {canViewSuivi ? (
              <Link
                href={URL_PAGE_SUIVI_CONTENEURS}
                className="rounded-full border border-sky-200 bg-sky-50 px-5 py-2 text-sm font-semibold text-sky-800 transition hover:bg-sky-100"
              >
                Suivi conteneurs (carte)
              </Link>
            ) : null}
            {groups.length > 0 ? (
              <>
                <SimplePrintButton label="Imprimer la liste" />
                <ImportMpExportButton groups={groups} todayIso={new Date().toISOString().slice(0, 10)} />
              </>
            ) : null}
          </div>
        </div>

        {params.erreur ? (
          <div className="no-print rounded-[1.75rem] border border-red-200 bg-red-50 px-6 py-4 text-sm font-semibold text-red-700">{params.erreur}</div>
        ) : null}
        {params.ok ? (
          <div className="no-print rounded-[1.75rem] border border-emerald-200 bg-emerald-50 px-6 py-4 text-sm font-semibold text-emerald-800">{params.ok}</div>
        ) : null}
        {params.avertissement ? (
          <div className="no-print rounded-[1.75rem] border border-amber-200 bg-amber-50 px-6 py-4 text-sm font-semibold text-amber-900">{params.avertissement}</div>
        ) : null}
        {canEdit && !suivi.tableDisponible ? (
          <div className="no-print rounded-[1.75rem] border border-amber-200 bg-amber-50 px-6 py-4 text-sm font-semibold text-amber-900">
            Suivi des conteneurs pas encore active : lance le SQL <span className="font-mono">create_suivi_conteneurs_import.sql</span> dans
            Supabase (SQL Editor).
          </div>
        ) : null}

        {canEdit && transport.erreur ? (
          <div className="no-print rounded-[1.75rem] border border-amber-200 bg-amber-50 px-6 py-4 text-sm font-semibold text-amber-900">
            {transport.erreur.includes("mode_transport") ? (
              <>
                Mode de transport pas encore active : lance le SQL <span className="font-mono">add_mode_transport_dossiers_import_mp.sql</span> dans
                Supabase (SQL Editor).
              </>
            ) : (
              <>Les modes de transport n&apos;ont pas pu etre lus ({transport.erreur}). Recharge la page.</>
            )}
          </div>
        ) : null}

        {canEdit && moisPrevus.erreur ? (
          <div className="no-print rounded-[1.75rem] border border-amber-200 bg-amber-50 px-6 py-4 text-sm font-semibold text-amber-900">
            {/\b(etd|eta)\b/.test(moisPrevus.erreur) ? (
              <>
                ETD / ETA pas encore actives : lance le SQL <span className="font-mono">add_etd_eta_dossiers_import_mp.sql</span> dans Supabase
                (SQL Editor).
              </>
            ) : (
              <>Les colonnes ETD / ETA n&apos;ont pas pu etre lues ({moisPrevus.erreur}). Recharge la page.</>
            )}
          </div>
        ) : null}

        <section className="no-print rounded-[2rem] border border-black/5 bg-white p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
          <form className="grid gap-3 sm:grid-cols-3">
            <SearchableFilterInput
              name="article"
              defaultValue={params.article || ""}
              options={articleOptions}
              placeholder="Article"
            />
            <SearchableFilterInput
              name="code"
              defaultValue={params.code || ""}
              options={codeOptions}
              placeholder="N commande (BC...)"
            />
            <SearchableFilterInput
              name="doss_erp"
              defaultValue={params.doss_erp || ""}
              options={dossErpOptions}
              placeholder="Doss. ERP"
            />
            <SearchableFilterInput
              name="doss_4d"
              defaultValue={params.doss_4d || ""}
              options={doss4dOptions}
              placeholder="Doss. 4D"
            />
            <fieldset className="rounded-2xl border border-slate-200 px-4 py-2.5">
              <legend className="px-1 text-xs font-semibold text-slate-500">
                Statut (plusieurs possibles)
              </legend>
              <div className="flex flex-wrap gap-x-3 gap-y-1 pt-0.5">
                {STATUT_DOSSIER_MP_OPTIONS.map((option) => (
                  <label key={option} className="flex items-center gap-1.5 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      name="statut"
                      value={option}
                      defaultChecked={statutFilter.includes(option)}
                    />
                    {option}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="grid gap-1 text-xs font-semibold text-slate-500">
              Date recente depuis
              <input
                type="date"
                name="date_debut"
                defaultValue={params.date_debut || ""}
                className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-normal normal-case text-slate-900 outline-none"
              />
            </label>
            <label className="grid gap-1 text-xs font-semibold text-slate-500">
              Date recente jusqu&apos;au
              <input
                type="date"
                name="date_fin"
                defaultValue={params.date_fin || ""}
                className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-normal normal-case text-slate-900 outline-none"
              />
            </label>
            <div className="flex items-end gap-3">
              <button
                type="submit"
                className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white"
              >
                Filtrer
              </button>
              {hasFilters ? (
                <Link
                  href="/stock/matiere-premiere/commande"
                  className="rounded-2xl border border-slate-200 px-5 py-3 text-center text-sm font-semibold text-slate-700"
                >
                  Effacer
                </Link>
              ) : null}
            </div>
          </form>
        </section>

        <section className="overflow-hidden rounded-[2rem] border border-black/5 bg-white shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
          {error ? (
            <div className="px-6 py-8">
              <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                {error.message}
              </p>
            </div>
          ) : groups.length === 0 ? (
            <div className="px-6 py-8 text-sm text-slate-500">
              {hasFilters ? "Aucun resultat pour ce filtre." : "Aucun import pour le moment."}
            </div>
          ) : (
            <div className="max-h-[75vh] overflow-auto">
              <table className="print-readable-table min-w-full border-separate border-spacing-0 text-left text-sm">
                <thead className="bg-slate-50 text-slate-950">
                  <tr>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Doss. 4D</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Doss. ERP</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Mode de transport</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Nb articles</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Qte importee</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Date recente</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Statut</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Date prevue reception</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold" title="Depart prevu">ETD</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold" title="Arrivee prevue">ETA</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Conteneurs (suivi)</th>
                    {canEdit || canDelete ? (
                      <th className="no-print sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Action</th>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {groups.map((group) => {
                    const dossierId = encodeDossierId(group.nDoss4d, group.nDossErp);
                    // Statut final, mis automatiquement par la Reception - le
                    // serveur (updateDossierMpStatutAction) refuse deja toute
                    // modification a ce stade, on evite juste d'afficher un
                    // formulaire qui echouerait.
                    const dossierIsLocked = group.statut === STATUT_DOSSIER_MP_OPTIONS[STATUT_DOSSIER_MP_OPTIONS.length - 1];
                    const conteneurs = suiviParDossier.get(dossierKey(group.nDoss4d, group.nDossErp)) ?? [];
                    const dossierNomme = Boolean(group.nDoss4d || group.nDossErp);

                    return (
                      <tr key={dossierId} className="border-t border-slate-100">
                        <td className="px-6 py-4 font-semibold">
                          <Link
                            href={`/stock/matiere-premiere/commande/${dossierId}`}
                            className="text-sky-700 underline"
                          >
                            {group.nDoss4d || "Sans dossier"}
                          </Link>
                        </td>
                        <td className="px-6 py-4 text-slate-600">{group.nDossErp || "-"}</td>
                        <td className="px-6 py-4">
                          {canEdit && dossierNomme && !transport.erreur ? (
                            <>
                              <form action={updateDossierMpTransportAction} className="no-print flex flex-nowrap items-center gap-2">
                                <input type="hidden" name="n_doss_4d" value={group.nDoss4d ?? ""} />
                                <input type="hidden" name="n_doss_erp" value={group.nDossErp ?? ""} />
                                {/* La cle remet la liste sur la valeur enregistree apres "OK" */}
                                <select
                                  key={group.modeTransport ?? ""}
                                  name="mode_transport"
                                  defaultValue={group.modeTransport ?? ""}
                                  aria-label="Mode de transport"
                                  className="w-[130px] shrink-0 rounded-full border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700 outline-none"
                                >
                                  <option value="">Choisir...</option>
                                  {MODES_TRANSPORT.map((mode) => (
                                    <option key={mode} value={mode}>
                                      {mode}
                                    </option>
                                  ))}
                                </select>
                                <SubmitButton className="shrink-0 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
                                  OK
                                </SubmitButton>
                              </form>
                              <span className="print-only text-slate-600">{group.modeTransport || "-"}</span>
                            </>
                          ) : (
                            <span className="text-slate-600">{group.modeTransport || "-"}</span>
                          )}
                        </td>
                        <td className="px-6 py-4 text-slate-600">{group.nbArticles}</td>
                        <td className="px-6 py-4 text-slate-900">{group.quantiteTotale}</td>
                        <td className="px-6 py-4 text-slate-600">{formatDate(group.dateRecente)}</td>
                        <td className="px-6 py-4">
                          {canEdit && !dossierIsLocked ? (
                            <>
                              {/* Formulaire editable, jamais imprime (voir le
                                  span.print-only juste apres pour la version
                                  texte imprimable). */}
                              <form
                                action={updateDossierMpStatutAction}
                                className="no-print flex flex-wrap items-center gap-2"
                              >
                                <input type="hidden" name="n_doss_4d" value={group.nDoss4d ?? ""} />
                                <input type="hidden" name="n_doss_erp" value={group.nDossErp ?? ""} />
                                {/* Ce formulaire ne touche que le statut, mais l'action ecrit
                                    aussi date_prevue_reception - sans ce champ cache, valider ici
                                    effacait la date deja saisie (elle arrivait "absente" du
                                    formData, donc convertie en null). */}
                                <input
                                  type="hidden"
                                  name="date_prevue_reception"
                                  value={group.datePrevueReception ?? ""}
                                />
                                <select
                                  name="statut"
                                  defaultValue={group.statut}
                                  className={`rounded-full border-none px-3 py-1 text-xs font-semibold outline-none ${statutDossierMpBadgeClass(
                                    group.statut
                                  )}`}
                                >
                                  {STATUT_DOSSIER_MP_OPTIONS.map((option) => (
                                    <option key={option} value={option}>
                                      {option}
                                    </option>
                                  ))}
                                </select>
                                <SubmitButton className="rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold text-white transition hover:bg-slate-800">
                                  OK
                                </SubmitButton>
                                {/* Date deja enregistree, affichee ici (a cote du statut, pas
                                    seulement dans la colonne Date plus loin) pour confirmer
                                    d'un coup d'oeil, sans chercher, que "OK" a bien sauvegarde
                                    la date sur CE dossier precis - la liste se retrie par date
                                    recente a chaque enregistrement, ce qui deplace les lignes. */}
                                <span className="w-full text-xs text-slate-500">
                                  Date prevue :{" "}
                                  {group.datePrevueReception ? formatDate(group.datePrevueReception) : "non saisie"}
                                </span>
                              </form>
                              <span
                                className={`print-only rounded-full px-3 py-1 text-xs font-semibold ${statutDossierMpBadgeClass(
                                  group.statut
                                )}`}
                              >
                                {group.statut}
                              </span>
                            </>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`rounded-full px-3 py-1 text-xs font-semibold ${statutDossierMpBadgeClass(
                                  group.statut
                                )}`}
                              >
                                {group.statut}
                              </span>
                              <span className="w-full text-xs text-slate-500">
                                Date prevue :{" "}
                                {group.datePrevueReception ? formatDate(group.datePrevueReception) : "non saisie"}
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="px-6 py-4">
                          {/* Contrairement au Statut, la date prevue reste modifiable
                              meme apres "Receptionne Rodis" - c'est une info
                              administrative (pas une etape du workflow), et un
                              dossier verrouille AVANT d'avoir eu sa date saisie ne
                              doit jamais rester bloque a "-" pour toujours. */}
                          {canEdit ? (
                            <>
                              <form
                                action={updateDossierMpStatutAction}
                                className="no-print flex items-center gap-2"
                              >
                                <input type="hidden" name="n_doss_4d" value={group.nDoss4d ?? ""} />
                                <input type="hidden" name="n_doss_erp" value={group.nDossErp ?? ""} />
                                <input type="hidden" name="statut" value={group.statut} />
                                <DateJmaFormField
                                  name="date_prevue_reception"
                                  defaultValue={group.datePrevueReception}
                                />
                                <SubmitButton className="rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold text-white transition hover:bg-slate-800">
                                  OK
                                </SubmitButton>
                              </form>
                              <span className="print-only text-slate-600">
                                {formatDate(group.datePrevueReception)}
                              </span>
                            </>
                          ) : (
                            <span className="text-slate-600">{formatDate(group.datePrevueReception)}</span>
                          )}
                        </td>
                        {(["etd", "eta"] as const).map((champ) => (
                          <td key={champ} className="px-6 py-4">
                            <SaisieMoisPrevu
                              champ={champ}
                              valeur={group[champ]}
                              nDoss4d={group.nDoss4d}
                              nDossErp={group.nDossErp}
                              modifiable={canEdit && dossierNomme && !moisPrevus.erreur}
                            />
                          </td>
                        ))}
                        <td className="px-6 py-4 align-top">
                          <div className="grid min-w-[17rem] gap-2">
                            {conteneurs.map((ligne) => (
                              <div key={ligne.id} className="rounded-2xl bg-slate-50 px-3 py-2 text-xs">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono font-semibold text-slate-900">{ligne.numero_conteneur}</span>
                                  {ligne.etat ? (
                                    <span className={`rounded-full px-2 py-0.5 font-semibold ${classePhase(ligne.etat.phase)}`}>
                                      {LIBELLE_PHASE[ligne.etat.phase]}
                                    </span>
                                  ) : (
                                    <span className="rounded-full bg-slate-200 px-2 py-0.5 font-semibold text-slate-700">
                                      {suiviActif ? "Recherche en cours" : "En attente de la cle"}
                                    </span>
                                  )}
                                  {canEdit ? (
                                    <form action={supprimerConteneurSuiviAction} className="no-print ml-auto">
                                      <input type="hidden" name="id" value={ligne.id} />
                                      <input type="hidden" name="retour" value={urlRetour} />
                                      <button type="submit" title="Retirer ce conteneur" className="font-semibold text-slate-400 hover:text-red-600">
                                        x
                                      </button>
                                    </form>
                                  ) : null}
                                </div>
                                {ligne.etat ? (
                                  <p className="mt-1 text-slate-600">
                                    {resumerEtat(ligne.etat)}
                                    {ligne.etat.navire ? ` - ${ligne.etat.navire}` : ""}
                                  </p>
                                ) : ligne.message ? (
                                  <p className="mt-1 text-slate-500">{ligne.message}</p>
                                ) : null}
                              </div>
                            ))}
                            {canEdit && suivi.tableDisponible && dossierNomme ? (
                              <form action={enregistrerConteneursDossierAction} className="no-print grid gap-1.5">
                                <input type="hidden" name="n_doss_4d" value={group.nDoss4d ?? ""} />
                                <input type="hidden" name="n_doss_erp" value={group.nDossErp ?? ""} />
                                <input type="hidden" name="retour" value={urlRetour} />
                                <input
                                  type="text"
                                  name="numeros"
                                  required
                                  placeholder="N° conteneur (MSCU1234567)"
                                  autoComplete="off"
                                  className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs uppercase outline-none"
                                />
                                <div className="flex gap-1.5">
                                  <input
                                    type="text"
                                    name="numero_bl"
                                    placeholder="N° BL (facultatif)"
                                    autoComplete="off"
                                    className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs uppercase outline-none"
                                  />
                                  <SubmitButton
                                    pendingLabel="..."
                                    className="rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold text-white transition hover:bg-slate-800"
                                  >
                                    Suivre
                                  </SubmitButton>
                                </div>
                              </form>
                            ) : null}
                            {canViewSuivi && conteneurs.length > 0 ? (
                              <Link
                                href={`${URL_PAGE_SUIVI_CONTENEURS}?dossier=${dossierId}`}
                                className="no-print text-xs font-semibold text-sky-700 underline"
                              >
                                Voir la carte
                              </Link>
                            ) : null}
                          </div>
                        </td>
                        {canDelete ? (
                          <td className="no-print px-6 py-4">
                            <form action={deleteDossierImportsAction}>
                              <input type="hidden" name="n_doss_4d" value={group.nDoss4d ?? ""} />
                              <input type="hidden" name="n_doss_erp" value={group.nDossErp ?? ""} />
                              <DeleteIconButton label="Supprimer ce dossier" />
                            </form>
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
        {idsAActualiser.length > 0 ? <ActualisationAuto ids={idsAActualiser} enAttente={suiviEnAttente} /> : null}
      </div>
    </main>
  );
}
