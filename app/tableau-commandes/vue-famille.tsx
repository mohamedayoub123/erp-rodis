// Le tableau d'une famille.

import Link from "next/link";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { TYPES_COMPOSANTS, type ComposantArticle } from "@/lib/composants-types";
import { LienColonnesConditionnement, WHITE_SECRET_TURQUOISE, formatDateCell, formatTruckCount, getStatusCellClass, renderCellulesComposants } from "./cellules";
import { ToutesFamillesExportButton } from "./export-toutes-familles-button";
import { getStatusLabel, type CommandColumn } from "./family-data";
import { BanniereProduits, ChampFiltreProduit, FiltreProduitProvider } from "./filtre-produit";
import { FAMILY_BUTTON_STYLES } from "./family-lib";
import { buildFamilyView } from "./family-view";
import { HighlightableRow } from "./highlightable-row";
import { LienParType } from "./lien-par-type";
import { LienListeClients } from "./lien-liste-clients";
import { CommandeNoteCell } from "./note-cell";
import { normalizeArticle } from "./stock-articles";
import { TableauExportButton } from "./tableau-export-button";
import { formatQuantity } from "@/lib/formats";

export function renderGenericFamilyTemplate(
  families: string[],
  selectedFamille: string,
  articleRows: string[],
  commandColumns: CommandColumn[],
  quantitiesByArticle: Map<string, Map<string, number>>,
  stockByArticle: Map<string, number>,
  qtEnCoursConditionnementByArticleKey: Map<string, number>,
  subGammeByArticleKey?: Map<string, { label: string; bannerClass: string }>,
  hideStand: boolean = false,
  onlyNegatif: boolean = false,
  canEditNote: boolean = false,
  colonnesRetirees: string[] = [],
  composants: Map<string, ComposantArticle[]> = new Map(),
  composantsIndisponibles: boolean = false
) {
  // Ligne "Remarque" (tout en haut, au-dessus de Note) : seulement quand sa colonne existe en base (SQL de la remarque execute)
  const avecRemarque = commandColumns.some((column) => column.remarque !== null);
  // Lignes du tableau + lignes d'export Excel : meme calcul que l'export de
  // toutes les familles (voir buildFamilyView dans family-view.ts).
  const { columnsAfterStand, visibleCommandColumns, rowsWithSubGamme, exportCommandColumns, exportRows } = buildFamilyView(
    articleRows,
    commandColumns,
    quantitiesByArticle,
    stockByArticle,
    qtEnCoursConditionnementByArticleKey,
    subGammeByArticleKey,
    hideStand,
    onlyNegatif,
    colonnesRetirees,
    composants
  );

  // Colonnes articles de conditionnement : les 7 types, toujours affichees (stock du Depot E + besoin pour toutes les commandes
  // ouvertes, voir lib/composants-conditionnement.ts) ; vides pour un article sans Recette Conditionnement
  const typesAffiches = TYPES_COMPOSANTS;
  const nbColComposants = typesAffiches.length * 2;
  const enteteVide = (prefixe: string) =>
    typesAffiches.flatMap((type) =>
      ["stock", "besoin"].map((genre) => (
        <th key={`${prefixe}-${type.cle}-${genre}`} className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
      ))
    );

  // Annuler une proforma = retirer sa colonne, comme dans la vue "Article manquant" (croix de l'en-tete ou panneau "Colonnes") :
  // le TOTAL, le RESTE et l'export Excel sont recalcules sans elle. Reglage d'affichage (dans le lien de la page), rien n'est
  // modifie en base : les autres modules (Besoin Conditionnement...) ne changent pas.
  const retireesSet = new Set(colonnesRetirees);
  const retireesPresentes = columnsAfterStand.filter((column) => retireesSet.has(column.key));
  const retireesActuelles = retireesPresentes.map((column) => column.key);
  const champsRetirees = retireesActuelles.map((key) => (
    <input key={`retiree-${key}`} type="hidden" name="retirees" value={key} />
  ));
  // gardeFiltres=false : les boutons de famille repartent sans Stand / manques seulement, comme avant ; les colonnes retirees sont gardees
  const lienFamille = (retirees: string[], options: { famille?: string; gardeFiltres?: boolean } = {}) => {
    const query = new URLSearchParams();
    const famille = options.famille ?? selectedFamille;
    const gardeFiltres = options.gardeFiltres ?? true;
    if (famille) query.set("famille", famille);
    if (gardeFiltres && hideStand) query.set("hideStand", "1");
    if (gardeFiltres && onlyNegatif) query.set("negatif", "1");
    for (const key of retirees) query.append("retirees", key);
    return `/tableau-commandes?${query.toString()}`;
  };
  // Vers "Article manquant" : les proformas deja retirees le restent (meme reglage dans les deux vues)
  const lienVersManquant = () => {
    const query = new URLSearchParams({ vue: "manquant" });
    for (const key of retireesActuelles) query.append("retirees", key);
    return `/tableau-commandes?${query.toString()}`;
  };
  const libelleColonne = (column: CommandColumn) =>
    [column.client || "-", column.numero_proforma ? `#${column.numero_proforma}` : ""].filter(Boolean).join(" ");

  return (
    // key : la recherche repart a vide quand on change de famille
    <FiltreProduitProvider key={selectedFamille}>
    <main className="min-h-screen bg-[#f4f6f8] px-4 py-6 text-slate-900 lg:px-6">
      <div className="mx-auto w-full space-y-4">
        <section className="rounded-[1.5rem] border border-slate-200 bg-white px-5 py-4 shadow-[0_12px_30px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.22em] text-[#b95b16]">
                ERP Rodis
              </p>
              <h1 className="mt-1 text-3xl font-medium tracking-tight">{selectedFamille}</h1>
              <p className="mt-2 text-sm text-slate-600">
                Tableau automatique de la famille.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <BackButton href="/tableau-commandes" label="Retour aux familles" />
              <RefreshButton />
              <Link
                href={lienVersManquant()}
                className="rounded-full bg-red-700 px-4 py-2 text-[16px] font-medium text-white"
              >
                Article manquant
              </Link>
              <LienParType />
              <LienListeClients />
              <LienColonnesConditionnement />
              <TableauExportButton
                title={selectedFamille}
                commandColumns={exportCommandColumns}
                rows={exportRows}
                fileName={`tableau-commande-${selectedFamille}-${formatDateCell(new Date())}.xlsx`}
              />
              <ToutesFamillesExportButton />
              <form action="/tableau-commandes">
                <input type="hidden" name="famille" value={selectedFamille} />
                {hideStand ? null : <input type="hidden" name="hideStand" value="1" />}
                {onlyNegatif ? <input type="hidden" name="negatif" value="1" /> : null}
                {champsRetirees}
                <button
                  type="submit"
                  className="rounded-full border border-amber-200 bg-amber-50 px-4 py-2 text-[16px] font-medium text-amber-800"
                >
                  {hideStand ? "Afficher stand" : "Supprimer stand"}
                </button>
              </form>
              <form action="/tableau-commandes">
                <input type="hidden" name="famille" value={selectedFamille} />
                {hideStand ? <input type="hidden" name="hideStand" value="1" /> : null}
                {onlyNegatif ? null : <input type="hidden" name="negatif" value="1" />}
                {champsRetirees}
                <button
                  type="submit"
                  className="rounded-full border border-red-200 bg-red-50 px-4 py-2 text-[16px] font-medium text-red-800"
                >
                  {onlyNegatif ? "Voir tout" : "Voir seulement les manques"}
                </button>
              </form>
            </div>
          </div>
        </section>

        <section className="rounded-[1.5rem] border border-slate-200 bg-white px-4 py-4 shadow-[0_12px_30px_rgba(15,23,42,0.06)]">
          <div className="flex flex-wrap gap-2">
            <Link
              href={lienVersManquant()}
              className="rounded-md bg-red-700 px-3 py-1.5 text-sm font-bold leading-none text-white shadow-sm transition hover:opacity-90"
            >
              Article manquant
            </Link>
            {families.map((family) => {
              const isActive = family === selectedFamille;
              const buttonStyle = FAMILY_BUTTON_STYLES[family] || "bg-slate-200 text-slate-950";

              return (
                <Link
                  key={family}
                  href={lienFamille(retireesActuelles, { famille: family, gardeFiltres: false })}
                  className={`rounded-md px-3 py-1.5 text-sm font-bold leading-none shadow-sm transition hover:opacity-90 ${buttonStyle} ${
                    isActive ? "ring-2 ring-slate-950/30" : ""
                  }`}
                >
                  {family}
                </Link>
              );
            })}
          </div>
        </section>

        {composantsIndisponibles ? (
          <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-[16px] font-medium text-amber-800">
            Les colonnes articles de conditionnement (capsule, flacon, etiquette...) n&apos;ont pas pu etre calculees. Recharge la page
            pour reessayer.
          </p>
        ) : composants.size === 0 ? (
          <p className="rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-[16px] font-medium text-sky-900">
            Les colonnes articles de conditionnement (a droite du tableau) sont vides : aucun article de cette famille n&apos;a encore de
            Recette Conditionnement. Elles se remplissent des que les recettes sont ecrites.
          </p>
        ) : null}

        {columnsAfterStand.length > 0 ? (
          <section className="rounded-[1.5rem] border border-slate-200 bg-white px-4 py-4 shadow-[0_12px_30px_rgba(15,23,42,0.06)]">
            <div className="flex flex-wrap items-start gap-3">
              <details className="rounded-xl border border-slate-300 bg-slate-50 px-4 py-2">
                <summary className="cursor-pointer select-none text-[16px] font-medium text-slate-800">
                  Colonnes ({visibleCommandColumns.length} affichees sur {columnsAfterStand.length})
                </summary>
                <form action="/tableau-commandes" className="mt-3 space-y-3">
                  <input type="hidden" name="famille" value={selectedFamille} />
                  {hideStand ? <input type="hidden" name="hideStand" value="1" /> : null}
                  {onlyNegatif ? <input type="hidden" name="negatif" value="1" /> : null}
                  <p className="text-sm text-slate-600">
                    Cochez les proformas a annuler (colonnes a retirer). Le TOTAL, le RESTE et l&apos;export Excel sont recalcules sans elles.
                  </p>
                  <div className="grid max-h-[40vh] gap-x-6 gap-y-1 overflow-auto sm:grid-cols-2 xl:grid-cols-3">
                    {columnsAfterStand.map((column) => (
                      <label key={`choix-${column.key}`} className="flex items-center gap-2 text-[16px] text-slate-800">
                        <input
                          type="checkbox"
                          name="retirees"
                          value={column.key}
                          defaultChecked={retireesSet.has(column.key)}
                          className="h-4 w-4"
                        />
                        <span className="truncate">{libelleColonne(column)}</span>
                      </label>
                    ))}
                  </div>
                  <button
                    type="submit"
                    className="rounded-full bg-slate-950 px-4 py-2 text-[16px] font-medium text-white"
                  >
                    Appliquer
                  </button>
                </form>
              </details>
              {retireesPresentes.length > 0 ? (
                <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-[16px] text-amber-900">
                  <span>
                    {retireesPresentes.length} colonne{retireesPresentes.length > 1 ? "s" : ""} retiree
                    {retireesPresentes.length > 1 ? "s" : ""}
                  </span>
                  <Link href={lienFamille([])} className="font-medium underline">
                    Remettre toutes les colonnes
                  </Link>
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        <ChampFiltreProduit produits={rowsWithSubGamme.map((ligne) => ligne.article)} />

        <section className="overflow-hidden rounded-[1.5rem] border border-slate-300 bg-white shadow-[0_12px_30px_rgba(15,23,42,0.06)]">
          <div className="max-h-[75vh] overflow-auto">
            <table
              className="min-w-[2260px] w-full border-separate border-spacing-0 text-center text-[17px]"
              style={{ minWidth: 2260 + nbColComposants * 96 }}
            >
              <colgroup>
                <col style={{ width: "280px" }} />
                {visibleCommandColumns.length > 0 ? (
                  visibleCommandColumns.map((column) => (
                    <col key={`col-${column.key}`} style={{ width: "44px" }} />
                  ))
                ) : (
                  <col style={{ width: "120px" }} />
                )}
                <col style={{ width: "64px" }} />
                <col style={{ width: "64px" }} />
                <col style={{ width: "64px" }} />
                <col style={{ width: "84px" }} />
                <col style={{ width: "84px" }} />
                {typesAffiches.flatMap((type) => [
                  <col key={`col-${type.cle}-stock`} style={{ width: "96px" }} />,
                  <col key={`col-${type.cle}-besoin`} style={{ width: "96px" }} />,
                ])}
              </colgroup>
              <thead>
                {/* Remarque : toute premiere ligne, au-dessus de Note (meme presentation que Note) */}
                {avecRemarque ? (
                  <tr>
                    <th className="border border-slate-700 bg-white px-3 py-2 text-left text-[16px] font-medium uppercase text-slate-950">
                      Remarque
                    </th>
                    {commandColumns.length > 0 ? (
                      visibleCommandColumns.map((column) => (
                        <th
                          key={`remarque-${column.key}`}
                          className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-1 text-center text-[16px] font-medium normal-case text-slate-950`}
                        >
                          <CommandeNoteCell
                            commandeId={column.id}
                            initialValue={column.remarque ?? ""}
                            canEdit={canEditNote}
                            champ="remarque"
                          />
                        </th>
                      ))
                    ) : (
                      <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                    )}
                    <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                    <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                    <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                    <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                    <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                    {enteteVide("remarque")}
                  </tr>
                ) : null}
                <tr>
                  <th className="border border-slate-700 bg-white px-3 py-2 text-left text-[16px] font-medium uppercase text-slate-950">
                    Note
                  </th>
                  {commandColumns.length > 0 ? (
                    visibleCommandColumns.map((column) => (
                      <th
                        key={`note-${column.key}`}
                        className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-1 text-center text-[16px] font-medium normal-case text-slate-950`}
                      >
                        <CommandeNoteCell commandeId={column.id} initialValue={column.note} canEdit={canEditNote} />
                      </th>
                    ))
                  ) : (
                    <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  )}
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                
                  {enteteVide("note")}
                </tr>
                <tr>
                  <th className="border border-slate-700 bg-white px-3 py-2 text-left text-xl font-medium text-slate-900">
                    {formatDateCell(new Date())}
                  </th>
                  <th
                    colSpan={Math.max(visibleCommandColumns.length, 1) + 5 + nbColComposants}
                    className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-3 py-2 text-center text-lg font-medium text-slate-950`}
                  >
                    {selectedFamille}
                  </th>
                </tr>
                <tr>
                  <th className="border border-slate-700 bg-[#62ff1b] px-2 py-1 text-center text-[16px] font-medium uppercase leading-4 text-[#0d6b0d]">
                    &nbsp;
                  </th>
                  {commandColumns.length > 0 ? (
                    visibleCommandColumns.map((column) => {
                      return (
                        <th
                          key={`status-${column.key}`}
                          className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-2 whitespace-normal break-words`}
                        >
                          <Link
                            href={lienFamille([...retireesActuelles, column.key])}
                            title={`Annuler la proforma : retirer la colonne ${libelleColonne(column)}`}
                            aria-label={`Annuler la proforma : retirer la colonne ${libelleColonne(column)}`}
                            className="mb-1 block text-[16px] font-bold leading-none text-red-800 hover:text-red-600"
                          >
                            ×
                          </Link>
                          <span
                            className={`inline-block rounded-sm px-3 py-1 text-[16px] font-medium uppercase ${getStatusCellClass(column.statut)}`}
                          >
                            {getStatusLabel(column.statut)}
                          </span>
                        </th>
                      );
                    })
                  ) : (
                    <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  )}
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2 font-medium text-slate-950`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2 font-medium text-slate-950`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2 font-medium text-slate-950`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2 font-medium text-slate-950`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2 font-medium text-slate-950`} />
                
                  {enteteVide("statut")}
                </tr>
                <tr>
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-3 py-3 font-medium text-slate-950`}>
                    Client
                  </th>
                  {commandColumns.length > 0 ? (
                    visibleCommandColumns.map((column) => (
                      <th
                        key={`client-${column.key}`}
                        className={`border border-slate-700 px-1 py-3 text-[16px] font-medium uppercase leading-tight whitespace-normal break-words ${getStatusCellClass(column.statut)}`}
                      >
                        {column.client || "\u00A0"}
                      </th>
                    ))
                  ) : (
                    <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-3`} />
                  )}
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-3 text-[16px] font-medium uppercase leading-tight whitespace-normal break-words text-slate-950`}>
                    TOTAL
                  </th>
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-3 text-[16px] font-medium uppercase leading-tight whitespace-normal break-words text-slate-950`}>
                    STOCK
                  </th>
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-3 text-[16px] font-medium uppercase leading-tight whitespace-normal break-words text-slate-950`}>
                    RESTE
                  </th>
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-3 text-[16px] font-medium uppercase leading-tight whitespace-normal break-words text-slate-950`}>
                    Qt en cours de Conditionnement
                  </th>
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-3 text-[16px] font-medium uppercase leading-tight whitespace-normal break-words text-slate-950`}>
                    Reste apres Conditionnement
                  </th>
                
                  {typesAffiches.map((type, index) => (
                    <th
                      key={`type-${type.cle}`}
                      id={index === 0 ? "colonnes-conditionnement" : undefined}
                      colSpan={2}
                      className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-3 text-[16px] font-medium uppercase leading-tight whitespace-normal break-words text-slate-950`}
                    >
                      {type.libelle}
                    </th>
                  ))}
                </tr>
                <tr>
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-3 py-2 font-medium uppercase text-slate-950`}>
                    NOMBRE DE CAMION
                  </th>
                  {commandColumns.length > 0 ? (
                    visibleCommandColumns.map((column) => (
                      <th
                        key={`truck-${column.key}`}
                        className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-2 text-[16px] whitespace-normal break-words`}
                      >
                        {formatTruckCount(column.nombre_camion)}
                      </th>
                    ))
                  ) : (
                    <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  )}
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                
                  {typesAffiches.flatMap((type) =>
                    ["Stock", "Besoin"].map((genre) => (
                      <th
                        key={`sous-${type.cle}-${genre}`}
                        title={genre === "Stock" ? "Stock du Depot E" : "Besoin pour toutes les commandes ouvertes"}
                        className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-2 text-[14px] font-medium leading-tight text-slate-950`}
                      >
                        {genre}
                      </th>
                    ))
                  )}
                </tr>
                <tr>
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-3 py-2 font-medium uppercase text-slate-950`}>
                    tC
                  </th>
                  {commandColumns.length > 0 ? (
                    visibleCommandColumns.map((column) => (
                      <th
                        key={`tc-${column.key}`}
                        className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-2 text-[16px] whitespace-normal break-words`}
                      >
                        {column.mode_chargement || "\u00A0"}
                      </th>
                    ))
                  ) : (
                    <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  )}
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                
                  {enteteVide("tc")}
                </tr>
                <tr>
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-3 py-2 font-medium text-slate-950`}>
                    Proforma #
                  </th>
                  {commandColumns.length > 0 ? (
                    visibleCommandColumns.map((column) => (
                      <th
                        key={`proforma-${column.key}`}
                        className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-2 text-[16px] font-medium leading-tight whitespace-normal break-words text-slate-950`}
                      >
                        {column.numero_proforma || "-"}
                      </th>
                    ))
                  ) : (
                    <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  )}
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                
                  {enteteVide("proforma")}
                </tr>
                <tr>
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-3 py-2 font-medium text-slate-950`}>
                    Date commande
                  </th>
                  {commandColumns.length > 0 ? (
                    visibleCommandColumns.map((column) => (
                      <th
                        key={`date-${column.key}`}
                        className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-2 text-[16px] font-medium leading-tight whitespace-normal break-words text-slate-950`}
                      >
                        {column.date_ecriture ? formatDateCell(new Date(column.date_ecriture)) : "-"}
                      </th>
                    ))
                  ) : (
                    <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  )}
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                  <th className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                
                  {enteteVide("date")}
                </tr>
              </thead>
              <tbody>
                {rowsWithSubGamme.flatMap(({ article, subGamme, showSubGammeBanner }, index) => {
                  const articleKey = normalizeArticle(article);
                  const articleQuantities = quantitiesByArticle.get(articleKey);
                  const totalCommande = visibleCommandColumns.reduce(
                    (sum, column) => sum + Number(articleQuantities?.get(column.key) ?? 0),
                    0
                  );
                  const stock = Number(stockByArticle.get(articleKey) ?? 0);
                  const reste = stock - totalCommande;
                  const qtEnCoursConditionnement = Number(
                    qtEnCoursConditionnementByArticleKey.get(articleKey) ?? 0
                  );
                  const resteApresConditionnement = reste + qtEnCoursConditionnement;
                  const resteApresConditionnementClass =
                    resteApresConditionnement < 0
                      ? "bg-red-600 text-white"
                      : "bg-emerald-600 text-white";
                  const isGreenRow = article.toLowerCase().includes("bl transforme");
                  const articleCellClass =
                    reste < 0
                      ? "bg-[#fff59d] text-slate-950"
                      : article.toLowerCase().includes("stand") || article.toLowerCase().includes("production")
                        ? "bg-[#ffe01b] text-slate-950"
                        : isGreenRow
                          ? "bg-[#62ff1b] text-[#0d6b0d]"
                          : `${WHITE_SECRET_TURQUOISE} text-slate-950`;
                  const lineFillClass = reste < 0 ? "bg-[#fff59d] text-slate-950" : "bg-white";
                  const summaryFillClass =
                    reste < 0 ? "bg-[#fff59d] text-red-700" : `${WHITE_SECRET_TURQUOISE} text-slate-950`;

                  const rows: React.ReactNode[] = [];

                  if (showSubGammeBanner && subGamme) {
                    const suite = rowsWithSubGamme.slice(index);
                    const fin = suite.findIndex((ligne) => ligne.subGamme?.label !== subGamme.label);
                    const produitsDuBandeau = (fin === -1 ? suite : suite.slice(0, fin)).map((ligne) => ligne.article);
                    rows.push(
                      <BanniereProduits key={`subgamme-${subGamme.label}`} produits={produitsDuBandeau}>
                        <td
                          colSpan={1 + visibleCommandColumns.length + 5 + nbColComposants}
                          className={`border border-slate-700 px-4 py-2 text-center text-base font-bold uppercase italic ${subGamme.bannerClass}`}
                        >
                          {subGamme.label}
                        </td>
                      </BanniereProduits>
                    );
                  }

                  rows.push(
                    <HighlightableRow key={article} produit={article}>
                      <td
                        className={`sticky left-0 z-20 border border-slate-300 px-2 py-1 text-left text-[16px] font-medium leading-tight whitespace-nowrap ${articleCellClass}`}
                      >
                        {article}
                      </td>
                      {visibleCommandColumns.length > 0 ? (
                        visibleCommandColumns.map((column) => {
                          const qty = Number(
                            quantitiesByArticle.get(articleKey)?.get(column.key) ?? 0
                          );

                          return (
                            <td
                              key={`${article}-${column.key}`}
                              className={`border border-slate-300 px-1 py-1 font-medium leading-tight whitespace-normal break-words ${lineFillClass}`}
                            >
                              {qty > 0 ? formatQuantity(qty) : ""}
                            </td>
                          );
                        })
                      ) : (
                        <td className={`border border-slate-300 px-1 py-1 ${lineFillClass}`} />
                      )}
                      <td className={`border border-slate-700 px-2 py-1 font-medium ${summaryFillClass}`}>
                        {formatQuantity(totalCommande)}
                      </td>
                      <td className={`border border-slate-700 px-2 py-1 font-medium ${summaryFillClass}`}>
                        {formatQuantity(stock)}
                      </td>
                      <td className={`border border-slate-700 px-2 py-1 font-medium ${summaryFillClass}`}>
                        {formatQuantity(reste)}
                      </td>
                      <td className={`border border-slate-700 px-2 py-1 font-medium ${summaryFillClass}`}>
                        {qtEnCoursConditionnement > 0 ? formatQuantity(qtEnCoursConditionnement) : ""}
                      </td>
                      <td className={`border border-slate-700 px-2 py-1 font-medium ${resteApresConditionnementClass}`}>
                        {formatQuantity(resteApresConditionnement)}
                      </td>
                      {renderCellulesComposants(article, composants.get(articleKey) ?? [], lineFillClass)}
                    </HighlightableRow>
                  );

                  return rows;
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </main>
    </FiltreProduitProvider>
  );
}
