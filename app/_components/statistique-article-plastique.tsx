import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { ExportExcelButton } from "@/app/_components/export-excel-button";
import { SearchableFilterInput } from "@/app/_components/searchable-filter-input";
import { SubmitButton } from "@/app/_components/submit-button";
import { SaveCommandeButton } from "@/app/_components/save-commande-plastique-button";
import { matchesArticleSearch } from "@/lib/article-search";
import {
  updateAvisFabricationAction,
  updateMachinePlastiqueAction,
  updateTypeMachinePlastiqueAction,
  updateNbCavitesAction,
  saveCommandeArticlePlastiqueAction,
} from "@/app/_components/statistique-article-plastique-actions";
import {
  SQL_TYPE_MACHINE_PLASTIQUE,
  TYPES_MACHINE_PLASTIQUE,
  libelleTypeMachine,
  repartirParTypeMachine,
} from "@/lib/type-machine-plastique";
import {
  SQL_ARTICLE_MACHINES_PLASTIQUE,
  SQL_EQUIPEMENTS_PLASTIQUE,
  fetchEquipementsPlastique,
  fetchMachinesParArticle,
  type MachineArticle,
} from "@/lib/equipements-plastique";
import {
  lireQuantiteCommande,
} from "@/lib/livraisons-depot-f-vers-e";
import { formaterNombre } from "@/lib/formats";
import { fetchPlastiqueRows, displayCategorie, resteEncoreAFabriquer, doitArreterProduction, type PlastiqueRow, computeStockCritique, computeSeuilArret, formaterAFabriquer } from "./statistique-plastique-donnees";
import { CelluleMachines } from "./cellule-machines-plastique";

export async function StatistiqueArticlePlastique({
  pageHref,
  canEdit,
  searchParams,
}: {
  pageHref: string;
  canEdit: boolean;
  searchParams: Promise<{
  q?: string;
  categorie?: string;
  type?: string;
  gamme?: string;
  machine?: string;
  typemachine?: string;
  afabriquer?: string;
  demarrage?: string;
}>;
}) {
  noStore();
  const params = await searchParams;
  const q = (params.q || "").trim();
  const categorieFilter = (params.categorie || "").trim();
  const typeFilter = (params.type || "").trim();
  const gammeFilter = (params.gamme || "").trim();
  // Filtres a 3 choix (tous / avec / sans) : toute autre valeur de l'adresse est ignoree
  const machineFilter = params.machine === "avec" || params.machine === "sans" ? params.machine : "";
  // Type de machine : un des 3 types, ou "sans" (pas encore renseigne - pratique pour remplir les articles restants)
  const typeMachineFilter =
    params.typemachine === "sans" || TYPES_MACHINE_PLASTIQUE.some((type) => type.code === params.typemachine)
      ? (params.typemachine ?? "")
      : "";
  const aFabriquerFilter = params.afabriquer === "avec" || params.afabriquer === "sans" ? params.afabriquer : "";
  const demarrageFilter =
    params.demarrage === "demarrer" || params.demarrage === "ne_pas_demarrer" ? params.demarrage : "";
  const hasFilters = Boolean(
    q ||
      categorieFilter ||
      typeFilter ||
      gammeFilter ||
      machineFilter ||
      typeMachineFilter ||
      aFabriquerFilter ||
      demarrageFilter
  );

  const [{ rows: allRows, error, machineCavitesPret, typeMachinePret, derniereCommandeCode }, equipementsPlastique] =
    await Promise.all([fetchPlastiqueRows(), fetchEquipementsPlastique()]);
  // Machine en cours : liste des equipements de la Production Plastique (page Equipements) ; tant que cette liste n'existe
  // pas (SQL pas lance), la machine reste une saisie libre
  const nomsEquipements = equipementsPlastique.equipements.map((equipement) => equipement.nom);
  // Plusieurs machines par article, chacune avec ses cavites (table article_machines_plastique) ; tant qu'elle n'existe pas
  // (SQL pas lance), une seule machine et un seul nombre de cavites par article comme avant
  const machinesResult = equipementsPlastique.pret
    ? await fetchMachinesParArticle(equipementsPlastique.equipements)
    : { pret: false, parArticle: new Map<number, MachineArticle[]>() };
  const machinesPret = machinesResult.pret;
  const machinesDe = (articleId: number): MachineArticle[] => machinesResult.parArticle.get(articleId) ?? [];

  const rows = allRows
    .filter((row) => !q || matchesArticleSearch(row.nom_article, q))
    .filter((row) => !categorieFilter || displayCategorie(row.categorie) === categorieFilter)
    // Type : un article utilise par plusieurs types (ex. "Clarifiant, Hydratant") ressort pour chacun
    .filter(
      (row) =>
        !typeFilter || row.types_produit.some((type) => type.toLowerCase() === typeFilter.toLowerCase())
    )
    .filter((row) => !gammeFilter || (row.gamme || "").toLowerCase() === gammeFilter.toLowerCase())
    // Machine : "avec" = au moins une machine est renseignee
    .filter(
      (row) =>
        !machineFilter ||
        (machinesPret ? machinesDe(row.article_id).length > 0 : Boolean(row.machine?.trim())) === (machineFilter === "avec")
    )
    // Type de machine : un des 3 types, ou "sans" = pas encore choisi
    .filter(
      (row) =>
        !typeMachineFilter || (typeMachineFilter === "sans" ? !row.type_machine : row.type_machine === typeMachineFilter)
    )
    // A fabriquer : "avec" = l'article est dans la derniere commande ET il en reste a fabriquer (tout livre = "sans")
    .filter((row) => !aFabriquerFilter || resteEncoreAFabriquer(row.a_fabriquer) === (aFabriquerFilter === "avec"))
    // Production : "Demarrer" ou "Ne pas demarrer" (les articles sans stock max n'ont ni l'un ni l'autre)
    .filter((row) => {
      if (!demarrageFilter) return true;
      const arret = doitArreterProduction(row);
      return arret !== null && arret === (demarrageFilter === "ne_pas_demarrer");
    });

  const articleOptions = allRows.map((row, index) => ({ id: index, label: row.nom_article }));
  const categorieOptions = [...new Set(allRows.map((row) => displayCategorie(row.categorie)))].map(
    (label, index) => ({ id: index, label })
  );
  const typeOptions = [...new Set(allRows.flatMap((row) => row.types_produit))]
    .sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }))
    .map((label, index) => ({ id: index, label }));
  const gammeOptions = [...new Set(allRows.map((row) => row.gamme).filter((g): g is string => Boolean(g)))].map(
    (label, index) => ({ id: index, label })
  );

  const exportColumns = [
    { label: "Article", key: "article" },
    { label: "Machine en cours", key: "machine" },
    { label: "Cavites", key: "cavites" },
    { label: "Gamme", key: "gamme" },
    { label: "Sous famille", key: "categorie" },
    { label: "Type", key: "type" },
    { label: "Utilisation", key: "utilisation" },
    { label: "Unite", key: "unite" },
    { label: "Stock actuel (Depot E moins TO)", key: "stock" },
    { label: "Stock Depot E (avant TO)", key: "stockDepotE" },
    { label: "TO deduits", key: "toDeduits" },
    { label: "Stock min", key: "min" },
    { label: "Stock critique", key: "critique" },
    { label: "Stock max", key: "max" },
    { label: "Stock max - 20 %", key: "seuilArret" },
    { label: "Demarrer la production ?", key: "arret" },
    { label: "A fabriquer (reste)", key: "aFabriquer" },
    { label: "Commandes enregistrees (total)", key: "commandeQt" },
    { label: "Livre Depot F vers E", key: "livreDepotE" },
    { label: "Avis de fabrication", key: "avis" },
    { label: "Type de machine", key: "typeMachine" },
  ];
  const versLigneExport = (row: PlastiqueRow) => ({
    article: row.nom_article,
    gamme: row.gamme || "-",
    categorie: displayCategorie(row.categorie),
    type: row.types_produit.length > 0 ? row.types_produit.join(", ") : "-",
    // une utilisation par ligne dans la cellule Excel (retour a la ligne, texte a la ligne dans le classeur)
    utilisation: row.utilisations.length > 0 ? row.utilisations.join("\n") : "-",
    unite: row.unite || "-",
    stock: row.stock_actuel,
    stockDepotE: row.stock_depot_e,
    toDeduits: row.to_deduits,
    min: row.min_stock ?? "-",
    critique: computeStockCritique(row) ?? "-",
    max: row.max_stock ?? "-",
    seuilArret: computeSeuilArret(row) ?? "-",
    arret: (() => {
      const arret = doitArreterProduction(row);
      return arret === null ? "-" : arret ? "Ne pas demarrer" : "Demarrer";
    })(),
    aFabriquer: formaterAFabriquer(row.a_fabriquer),
    commandeQt: formaterAFabriquer(row.commande_qt),
    livreDepotE: row.commande_qt !== null ? row.livre_a_e : "-",
    avis: row.avis_fabrication || "-",
    typeMachine: libelleTypeMachine(row.type_machine),
    // Plusieurs machines : une par ligne dans la cellule Excel, et ses cavites sur la MEME ligne de la colonne Cavites
    machine: machinesPret
      ? machinesDe(row.article_id).length > 0
        ? machinesDe(row.article_id)
            .map((machine) => machine.nom)
            .join("\n")
        : "-"
      : row.machine || "-",
    cavites: machinesPret
      ? machinesDe(row.article_id).length > 0
        ? machinesDe(row.article_id)
            .map((machine) => machine.nbCavites ?? "-")
            .join("\n")
        : "-"
      : (row.nb_cavites ?? "-"),
  });
  const exportRows = rows.map(versLigneExport);
  // Excel en 3 feuilles : Injection, Soufflage, PET (d'apres la colonne Type de machine) ; les articles sans type, s'il y en a,
  // sont dans une 4e feuille "Sans type"
  const exportFeuilles = repartirParTypeMachine(rows).map((feuille) => ({
    name: feuille.nom,
    rows: feuille.rows.map(versLigneExport),
  }));

  return (
    <div className="space-y-6">
      <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
        <form className="grid gap-3 sm:grid-cols-4">
          <SearchableFilterInput name="q" defaultValue={q} options={articleOptions} placeholder="Article..." />
          <SearchableFilterInput
            name="categorie"
            defaultValue={categorieFilter}
            options={categorieOptions}
            placeholder="Sous famille..."
          />
          <SearchableFilterInput name="type" defaultValue={typeFilter} options={typeOptions} placeholder="Type..." />
          <SearchableFilterInput name="gamme" defaultValue={gammeFilter} options={gammeOptions} placeholder="Gamme..." />
          <select
            name="machine"
            defaultValue={machineFilter}
            aria-label="Filtre machine"
            className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none"
          >
            <option value="">Machine : tous les articles</option>
            <option value="avec">Avec machine</option>
            <option value="sans">Sans machine</option>
          </select>
          <select
            name="typemachine"
            defaultValue={typeMachineFilter}
            aria-label="Filtre type de machine"
            className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none"
          >
            <option value="">Type de machine : tous</option>
            {TYPES_MACHINE_PLASTIQUE.map((type) => (
              <option key={type.code} value={type.code}>
                {type.libelle}
              </option>
            ))}
            <option value="sans">Type de machine non renseigne</option>
          </select>
          <select
            name="afabriquer"
            defaultValue={aFabriquerFilter}
            aria-label="Filtre a fabriquer"
            className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none"
          >
            <option value="">A fabriquer : tous les articles</option>
            <option value="avec">Avec a fabriquer</option>
            <option value="sans">Sans a fabriquer</option>
          </select>
          <select
            name="demarrage"
            defaultValue={demarrageFilter}
            aria-label="Filtre demarrer la production"
            className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none"
          >
            <option value="">Production : tous les articles</option>
            <option value="demarrer">Demarrer</option>
            <option value="ne_pas_demarrer">Ne pas demarrer</option>
          </select>
          <div className="flex flex-wrap gap-3 sm:col-span-4">
            <button
              type="submit"
              className="rounded-2xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white transition hover:bg-slate-800"
            >
              Filtrer
            </button>
            {hasFilters ? (
              <Link
                href={pageHref}
                className="rounded-2xl border border-slate-200 px-5 py-3 text-center text-sm font-semibold text-slate-700"
              >
                Effacer
              </Link>
            ) : null}
            <div className="ml-auto flex items-center gap-2">
              {canEdit ? <SaveCommandeButton saveAction={saveCommandeArticlePlastiqueAction} /> : null}
              <ExportExcelButton
                rows={exportRows}
                sheets={exportFeuilles}
                columns={exportColumns}
                filename={`statistique-article-plastique-${new Date().toISOString().slice(0, 10)}.xlsx`}
              />
            </div>
          </div>
        </form>
      </section>

      {!error && !machineCavitesPret ? (
        <p className="rounded-2xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
          Machine et Cavites ne sont pas encore actives : lance d&apos;abord le script SQL
          add_machine_cavites_articles_matiere_premiere.sql dans Supabase (SQL Editor).
        </p>
      ) : null}
      {!error && machineCavitesPret && !equipementsPlastique.pret ? (
        <p className="rounded-2xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
          La liste des equipements n&apos;est pas encore active : lance d&apos;abord le script SQL{" "}
          {SQL_EQUIPEMENTS_PLASTIQUE.replace("scripts/sql/", "")} dans Supabase (SQL Editor). En attendant, la machine se
          tape a la main.
        </p>
      ) : null}
      {!error && equipementsPlastique.pret && !machinesPret ? (
        <p className="rounded-2xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
          Plusieurs machines par article (chacune avec ses cavites) ne sont pas encore actives : lance d&apos;abord le script SQL{" "}
          {SQL_ARTICLE_MACHINES_PLASTIQUE.replace("scripts/sql/", "")} dans Supabase (SQL Editor). En attendant, un article n&apos;a
          qu&apos;une machine et un nombre de cavites.
        </p>
      ) : null}
      {!error && machineCavitesPret && !typeMachinePret ? (
        <p className="rounded-2xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
          Type de machine n&apos;est pas encore actif : lance d&apos;abord le script SQL{" "}
          {SQL_TYPE_MACHINE_PLASTIQUE.replace("scripts/sql/", "")} dans Supabase (SQL Editor).
        </p>
      ) : null}

      <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
        {error ? (
          <p className="px-6 py-8 text-sm font-medium text-red-700">{error}</p>
        ) : rows.length === 0 ? (
          <p className="px-6 py-8 text-sm text-slate-500">
            {hasFilters ? "Aucun resultat pour ce filtre." : "Aucun article plastique trouve."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="sticky top-0 z-10 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-6 py-4 font-semibold">Article</th>
                  {machinesPret ? (
                    <th className="px-6 py-4 font-semibold">
                      Machines en cours et cavites
                      <span className="block text-xs font-normal text-slate-400">1 ligne par machine, avec ses cavites</span>
                    </th>
                  ) : (
                    <>
                      <th className="px-6 py-4 font-semibold">Machine en cours</th>
                      <th className="px-6 py-4 font-semibold">Cavites</th>
                    </>
                  )}
                  <th className="px-6 py-4 font-semibold">Gamme</th>
                  <th className="px-6 py-4 font-semibold">Sous famille</th>
                  <th className="px-6 py-4 font-semibold">Type</th>
                  <th className="px-6 py-4 font-semibold">Avis de fabrication</th>
                  <th className="px-6 py-4 font-semibold">
                    A fabriquer
                    {derniereCommandeCode ? (
                      <span className="block text-xs font-normal text-slate-400">
                        total des commandes (derniere {derniereCommandeCode}) moins livre F vers E
                      </span>
                    ) : null}
                  </th>
                  <th className="px-6 py-4 font-semibold">Utilisation</th>
                  <th className="px-6 py-4 font-semibold">Unite</th>
                  <th className="px-6 py-4 font-semibold">
                    Stock actuel
                    <span className="block text-xs font-normal text-slate-400">Depot E moins les TO</span>
                  </th>
                  <th className="px-6 py-4 font-semibold">Stock min</th>
                  <th className="px-6 py-4 font-semibold">Stock critique</th>
                  <th className="px-6 py-4 font-semibold">Stock max</th>
                  <th className="px-6 py-4 font-semibold">Stock max - 20 %</th>
                  <th className="px-6 py-4 font-semibold">Demarrer la production ?</th>
                  <th className="px-6 py-4 font-semibold">Type de machine</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  // Rouge = sous le minimum (a commander/produire), ambre =
                  // au-dessus du maximum (surstock), vert = dans la
                  // fourchette - memes couleurs que Stock Alert MP, seuils
                  // ignores quand min/max ne sont pas renseignes pour cet
                  // article.
                  const belowMin = row.min_stock !== null && row.stock_actuel < row.min_stock;
                  const aboveMax = row.max_stock !== null && row.stock_actuel > row.max_stock;
                  const badgeClass = belowMin
                    ? "bg-rose-100 text-rose-800"
                    : aboveMax
                      ? "bg-amber-100 text-amber-800"
                      : "bg-emerald-100 text-emerald-800";
                  const critique = computeStockCritique(row);
                  const seuilArret = computeSeuilArret(row);
                  const arret = doitArreterProduction(row);
                  return (
                    <tr key={row.article_id} className="border-t border-slate-100">
                      <td className="px-6 py-4 font-medium text-slate-900">{row.nom_article}</td>
                      {machinesPret ? (
                        <td className="min-w-[22rem] px-6 py-4 align-top">
                          <CelluleMachines
                            articleId={row.article_id}
                            machines={machinesDe(row.article_id)}
                            nbCavitesAvant={row.nb_cavites}
                            canEdit={canEdit}
                          />
                        </td>
                      ) : (
                        <>
                      <td className="px-6 py-4">
                        {canEdit && machineCavitesPret ? (
                          <div className="flex items-center gap-2">
                            {/* key : le champ se remet a jour apres Enregistrer / Supprimer */}
                            <form
                              key={`machine-${row.machine ?? ""}`}
                              action={updateMachinePlastiqueAction}
                              className="flex items-center gap-2"
                            >
                              <input type="hidden" name="article_id" value={row.article_id} />
                              {equipementsPlastique.pret ? (
                                <select
                                  name="machine"
                                  defaultValue={row.machine ?? ""}
                                  aria-label="Machine en cours (equipements de la production plastique)"
                                  className="w-40 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm outline-none"
                                >
                                  <option value="">Machine...</option>
                                  {nomsEquipements.map((nom) => (
                                    <option key={nom} value={nom}>
                                      {nom}
                                    </option>
                                  ))}
                                  {/* Machine saisie avant la liste et absente de celle-ci : on la garde visible */}
                                  {row.machine && !nomsEquipements.includes(row.machine) ? (
                                    <option value={row.machine}>{row.machine} (hors liste)</option>
                                  ) : null}
                                </select>
                              ) : (
                                <input
                                  type="text"
                                  name="machine"
                                  defaultValue={row.machine ?? ""}
                                  placeholder="Machine..."
                                  maxLength={100}
                                  className="w-40 rounded-lg border border-slate-200 px-2 py-1.5 text-sm outline-none"
                                />
                              )}
                              <SubmitButton
                                pendingLabel="..."
                                className="rounded-full bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800"
                              >
                                OK
                              </SubmitButton>
                            </form>
                            {row.machine ? (
                              // Machine vide = plus aucune machine ne travaille sur cet article
                              <form action={updateMachinePlastiqueAction}>
                                <input type="hidden" name="article_id" value={row.article_id} />
                                <input type="hidden" name="machine" value="" />
                                <SubmitButton
                                  pendingLabel="..."
                                  className="rounded-full border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-600 transition hover:bg-red-50"
                                >
                                  Supprimer
                                </SubmitButton>
                              </form>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-slate-600">{row.machine || "-"}</span>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        {canEdit && machineCavitesPret ? (
                          <form action={updateNbCavitesAction} className="flex items-center gap-2">
                            <input type="hidden" name="article_id" value={row.article_id} />
                            <input
                              type="number"
                              name="nb_cavites"
                              defaultValue={row.nb_cavites ?? ""}
                              placeholder="Nb"
                              min="1"
                              max="999"
                              step="1"
                              className="w-20 rounded-lg border border-slate-200 px-2 py-1.5 text-sm outline-none"
                            />
                            <SubmitButton
                              pendingLabel="..."
                              className="rounded-full bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800"
                            >
                              OK
                            </SubmitButton>
                          </form>
                        ) : (
                          <span className="text-slate-600">{row.nb_cavites ?? "-"}</span>
                        )}
                      </td>
                        </>
                      )}
                      <td className="px-6 py-4 text-slate-600">{row.gamme || "-"}</td>
                      <td className="px-6 py-4 text-slate-600">{displayCategorie(row.categorie)}</td>
                      <td className="px-6 py-4 text-slate-600">
                        {row.types_produit.length > 0 ? row.types_produit.join(", ") : "-"}
                      </td>
                      <td className="px-6 py-4">
                        {canEdit ? (
                          <form action={updateAvisFabricationAction} className="flex items-center gap-2">
                            <input type="hidden" name="article_id" value={row.article_id} />
                            <input
                              type="text"
                              name="avis_fabrication"
                              defaultValue={row.avis_fabrication ?? ""}
                              placeholder="Avis..."
                              className="w-40 rounded-lg border border-slate-200 px-2 py-1.5 text-sm outline-none"
                            />
                            <SubmitButton
                              pendingLabel="..."
                              className="rounded-full bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800"
                            >
                              OK
                            </SubmitButton>
                          </form>
                        ) : (
                          <span className="text-slate-600">{row.avis_fabrication || "-"}</span>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        {/* Tout livre (reste a 0) : en vert, la commande de cet article est terminee */}
                        <span
                          className={`font-bold ${
                            row.a_fabriquer !== null && !resteEncoreAFabriquer(row.a_fabriquer) ? "text-emerald-700" : "text-red-600"
                          }`}
                        >
                          {formaterAFabriquer(row.a_fabriquer)}
                        </span>
                        {row.commande_qt !== null &&
                        lireQuantiteCommande(row.commande_qt) !== null &&
                        (row.livre_a_e > 0 || row.commandes.length > 1) ? (
                          // Les commandes de l'article (elles s'additionnent) moins ce qui est deja arrive au Depot E : les Transfer
                          // Invoice valides du Depot F au Depot E
                          <details className="mt-1">
                            <summary className="cursor-pointer whitespace-nowrap text-xs font-semibold text-sky-700">
                              {row.commandes.length > 1 ? "Commandes" : "Commande"} {formaterAFabriquer(row.commande_qt)} - livre{" "}
                              {formaterNombre(row.livre_a_e)}
                            </summary>
                            <ul className="mt-1 space-y-1 text-xs font-normal text-slate-700">
                              {row.commandes.length > 1
                                ? row.commandes.map((commande) => (
                                    <li key={commande.code}>
                                      Commande {commande.code} : {formaterAFabriquer(commande.quantite)}
                                    </li>
                                  ))
                                : null}
                              {row.tis.map((ti) => (
                                <li key={ti.code}>
                                  <Link href={ti.href} className="font-semibold text-sky-700 hover:underline">
                                    {ti.code}
                                  </Link>{" "}
                                  : {formaterNombre(ti.quantite)}
                                </li>
                              ))}
                            </ul>
                          </details>
                        ) : null}
                      </td>
                      {/* Une utilisation par ligne, chacune dans son cadre (jamais collees les unes aux autres) */}
                      <td className="min-w-[14rem] max-w-xs px-6 py-4 text-slate-600">
                        {row.utilisations.length === 0 ? (
                          "-"
                        ) : (
                          <ul className="space-y-1">
                            {row.utilisations.map((utilisation, index) => (
                              <li
                                key={`${index}-${utilisation}`}
                                className="rounded-md border border-slate-300 px-2 py-0.5 text-xs text-slate-700"
                              >
                                {utilisation}
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td className="px-6 py-4 text-slate-600">{row.unite || "-"}</td>
                      <td className="px-6 py-4">
                        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${badgeClass}`}>
                          {formaterNombre(row.stock_actuel)}
                        </span>
                        {row.to_deduits > 0 ? (
                          // Ce qui a ete retire du stock du Depot E : les Transfer Orders qui en partent et ne l'ont pas encore sorti
                          <details className="mt-1">
                            <summary className="cursor-pointer whitespace-nowrap text-xs font-semibold text-sky-700">
                              Depot E {formaterNombre(row.stock_depot_e)} - TO {formaterNombre(row.to_deduits)}
                            </summary>
                            <ul className="mt-1 space-y-1 text-xs text-slate-700">
                              {row.tos.map((to) => (
                                <li key={to.code}>
                                  <Link href={to.href} className="font-semibold text-sky-700 hover:underline">
                                    {to.code}
                                  </Link>{" "}
                                  : {formaterNombre(to.quantite)} <span className="text-slate-500">{to.detail}</span>
                                </li>
                              ))}
                            </ul>
                          </details>
                        ) : null}
                      </td>
                      <td className="px-6 py-4 text-slate-600">
                        {row.min_stock !== null ? formaterNombre(row.min_stock) : "-"}
                      </td>
                      <td className="px-6 py-4 text-slate-600">
                        {critique !== null ? formaterNombre(critique) : "-"}
                      </td>
                      <td className="px-6 py-4 text-slate-600">
                        {row.max_stock !== null ? formaterNombre(row.max_stock) : "-"}
                      </td>
                      <td className="px-6 py-4 text-slate-600">
                        {seuilArret !== null ? formaterNombre(seuilArret) : "-"}
                      </td>
                      <td className="px-6 py-4">
                        {arret === null ? (
                          <span className="text-slate-400">-</span>
                        ) : (
                          <span
                            className={`rounded-full px-3 py-1 text-xs font-semibold ${
                              arret ? "bg-rose-100 text-rose-800" : "bg-emerald-100 text-emerald-800"
                            }`}
                          >
                            {arret ? "Ne pas demarrer" : "Demarrer"}
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        {canEdit && typeMachinePret && !row.type_machine ? (
                          // Le type est FIXE : on ne le choisit qu'une fois (liste montree seulement tant qu'il est vide) ;
                          // key : la cellule se remet a jour apres OK
                          <form
                            key={`type-machine-${row.type_machine ?? ""}`}
                            action={updateTypeMachinePlastiqueAction}
                            className="flex items-center gap-2"
                          >
                            <input type="hidden" name="article_id" value={row.article_id} />
                            <select
                              name="type_machine"
                              defaultValue={row.type_machine ?? ""}
                              aria-label="Type de machine : injection, soufflage ou PET"
                              className="w-32 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm outline-none"
                            >
                              <option value="">Type...</option>
                              {TYPES_MACHINE_PLASTIQUE.map((type) => (
                                <option key={type.code} value={type.code}>
                                  {type.libelle}
                                </option>
                              ))}
                            </select>
                            <SubmitButton
                              pendingLabel="..."
                              className="rounded-full bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800"
                            >
                              OK
                            </SubmitButton>
                          </form>
                        ) : row.type_machine ? (
                          <span
                            title="Type de machine fixe : il ne peut plus etre change"
                            className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700"
                          >
                            {libelleTypeMachine(row.type_machine)}
                          </span>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {machinesPret && canEdit ? (
              // Les machines proposees quand on tape (une seule liste pour toutes les lignes)
              <datalist id="equipements-e3">
                {nomsEquipements.map((nom) => (
                  <option key={nom} value={nom} />
                ))}
              </datalist>
            ) : null}
          </div>
        )}
      </section>
    </div>
  );
}
