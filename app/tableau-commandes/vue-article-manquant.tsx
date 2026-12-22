// La vue « Article manquant » du Tableau de commandes.

import Link from "next/link";
import { TYPES_COMPOSANTS, type ComposantArticle } from "@/lib/composants-types";
import { LienColonnesConditionnement, WHITE_SECRET_TURQUOISE, formatDateCell, formatTruckCount, getStatusCellClass, renderCellulesComposants } from "./cellules";
import { getStatusLabel, type CommandColumn } from "./family-data";
import { BanniereProduits, ChampFiltreProduit, FiltreProduitProvider } from "./filtre-produit";
import { FAMILY_BUTTON_STYLES } from "./family-lib";
import { HighlightableRow } from "./highlightable-row";
import { LienParType } from "./lien-par-type";
import { LienListeClients } from "./lien-liste-clients";
import type { ManquantFamilySection } from "./manquant-data";
import { CommandeNoteCell } from "./note-cell";
import { normalizeArticle } from "./stock-articles";
import { TableauExportButton, type ExportCommandColumn, type ExportDataRow } from "./tableau-export-button";
import { formatQuantity } from "@/lib/formats";

export function renderArticleManquantInsideTableau(
  families: string[],
  availableFamilies: string[],
  selectedFamille: string,
  commandColumns: CommandColumn[],
  sections: ManquantFamilySection[],
  qtEnCoursConditionnementByArticleKey: Map<string, number>,
  hideStand: boolean = false,
  onlyNegatif: boolean = false,
  canEditNote: boolean = false,
  colonnesRetirees: string[] = [],
  composants: Map<string, ComposantArticle[]> = new Map(),
  composantsIndisponibles: boolean = false
) {
  // Ligne "Remarque" (tout en haut, au-dessus de Note) : seulement quand sa colonne existe en base (SQL de la remarque execute)
  const avecRemarque = commandColumns.some((column) => column.remarque !== null);
  const nbColComposants = TYPES_COMPOSANTS.length * 2;
  const columnsAfterStand = commandColumns.filter(
    (column) => !hideStand || String(column.statut || "").toUpperCase() !== "STAND"
  );

  // Colonnes retirees a la demande (croix de l'en-tete ou panneau "Colonnes") :
  // comme pour "Supprimer stand", ces commandes ne comptent plus dans le TOTAL
  // ni le RESTE, et l'export Excel reprend exactement ce qui est affiche.
  const retireesSet = new Set(colonnesRetirees);
  const retireesPresentes = columnsAfterStand.filter((column) => retireesSet.has(column.key));
  const visibleCommandColumns = columnsAfterStand.filter((column) => !retireesSet.has(column.key));

  // gardeFiltres=false : les boutons de famille repartent sans Stand / manques seulement, comme avant.
  const lienManquant = (retirees: string[], options: { famille?: string; gardeFiltres?: boolean } = {}) => {
    const query = new URLSearchParams({ vue: "manquant" });
    const famille = options.famille ?? selectedFamille;
    const gardeFiltres = options.gardeFiltres ?? true;
    if (famille) query.set("famille", famille);
    if (gardeFiltres && hideStand) query.set("hideStand", "1");
    if (gardeFiltres && onlyNegatif) query.set("negatif", "1");
    for (const key of retirees) query.append("retirees", key);
    return `/tableau-commandes?${query.toString()}`;
  };
  const retireesActuelles = retireesPresentes.map((column) => column.key);
  const champsRetirees = retireesActuelles.map((key) => (
    <input key={`retiree-${key}`} type="hidden" name="retirees" value={key} />
  ));
  const libelleColonne = (column: CommandColumn) =>
    [column.client || "-", column.numero_proforma ? `#${column.numero_proforma}` : ""].filter(Boolean).join(" ");

  // Total/reste recalcule en excluant les commandes Stand quand le bouton
  // "Supprimer stand" est actif - une ligne qui n'est en manque qu'a cause
  // du Stand ne doit plus apparaitre du tout dans la liste. "Voir seulement
  // les manques" affine encore : ne garde que les articles dont le manque
  // reste reel meme apres avoir ajoute ce qui est deja en cours de
  // Conditionnement (demande explicite).
  const visibleSections = sections
    .map(({ family, rows }) => ({
      family,
      rows: rows
        .map((row) => {
          const totalCommande = visibleCommandColumns.reduce(
            (sum, column) => sum + Number(row.quantitiesByCommand.get(column.key) ?? 0),
            0
          );
          const reste = row.stock - totalCommande;
          const qtEnCours = Number(qtEnCoursConditionnementByArticleKey.get(normalizeArticle(row.article)) ?? 0);
          return { ...row, totalCommande, reste, resteApresConditionnement: reste + qtEnCours };
        })
        .filter((row) => row.reste < 0 && (!onlyNegatif || row.resteApresConditionnement < 0)),
    }))
    .filter((section) => section.rows.length > 0);

  // Meme donnees, meme formules que le rendu ecran juste en dessous -
  // aplaties en objets simples pour l'export Excel (bouton place dans
  // l'en-tete de la page).
  const exportCommandColumns: ExportCommandColumn[] = visibleCommandColumns.map((column) => ({
    key: column.key,
    client: column.client,
    nombreCamion: column.nombre_camion,
    numeroProforma: column.numero_proforma,
    dateEcriture: column.date_ecriture,
    statut: getStatusLabel(column.statut),
    statutCode: String(column.statut || ""),
    note: column.note,
    remarque: column.remarque,
  }));

  const exportRows: ExportDataRow[] = visibleSections.flatMap(({ family, rows }) => {
    const familyRows: ExportDataRow[] = [{ kind: "banner", label: family }];
    for (const row of rows) {
      const quantitiesByColumn: Record<string, number> = {};
      for (const column of visibleCommandColumns) {
        quantitiesByColumn[column.key] = Number(row.quantitiesByCommand.get(column.key) ?? 0);
      }
      const qtEnCours = Number(qtEnCoursConditionnementByArticleKey.get(normalizeArticle(row.article)) ?? 0);
      familyRows.push({
        kind: "article",
        article: row.article,
        quantitiesByColumn,
        total: row.totalCommande,
        stock: row.stock,
        reste: row.reste,
        qtEnCours,
        resteApresConditionnement: row.resteApresConditionnement,
        composants: composants.get(normalizeArticle(row.article)),
      });
    }
    return familyRows;
  });

  return (
    // key : la recherche repart a vide quand on change de famille
    <FiltreProduitProvider key={`manquant-${selectedFamille}`}>
    <main className="min-h-screen bg-[#f4f6f8] px-4 py-6 text-slate-900 lg:px-6">
      <div className="mx-auto w-full space-y-5">
        {/* Carte d'en-tete : w-fit = elle prend seulement la largeur de son contenu (au lieu de toute la largeur de l'ecran) ; les boutons sont a cote du titre, sur la meme ligne (sous le titre seulement sur petit ecran) */}
        <section className="w-fit max-w-full rounded-[1.75rem] border border-slate-200 bg-white px-6 py-5 shadow-[0_12px_30px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-8">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.22em] text-[#b95b16]">
                ERP Rodis
              </p>
              <h1 className="mt-1 text-3xl font-medium tracking-tight">Tableau de commande</h1>
            </div>

            <div className="flex flex-wrap gap-2">
              <Link
                href="/tableau-commandes"
                className="rounded-full border border-slate-200 px-4 py-2 text-[16px] font-medium text-slate-700"
              >
                Familles
              </Link>
              <Link
                href="/tableau-commandes?vue=manquant"
                className="rounded-full bg-red-700 px-4 py-2 text-[16px] font-medium text-white"
              >
                Article manquant
              </Link>
              <Link
                href="/tableau-commandes/articles-sans-gamme"
                className="rounded-full bg-amber-600 px-4 py-2 text-[16px] font-medium text-white"
              >
                Gerer les gammes
              </Link>
              <LienParType />
              <LienListeClients />
              <Link
                href="/commandes"
                className="rounded-full bg-slate-950 px-4 py-2 text-[16px] font-medium text-white"
              >
                Commandes
              </Link>
              <LienParType />
              <LienListeClients />
              <LienColonnesConditionnement />
              <TableauExportButton
                title={selectedFamille ? `Article manquant - ${selectedFamille}` : "Article manquant"}
                commandColumns={exportCommandColumns}
                rows={exportRows}
                fileName={`article-manquant-${selectedFamille || "toutes-familles"}-${formatDateCell(new Date())}.xlsx`}
              />
              <form action="/tableau-commandes">
                <input type="hidden" name="vue" value="manquant" />
                {selectedFamille ? <input type="hidden" name="famille" value={selectedFamille} /> : null}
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
                <input type="hidden" name="vue" value="manquant" />
                {selectedFamille ? <input type="hidden" name="famille" value={selectedFamille} /> : null}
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

        <section className="rounded-[1.75rem] border border-slate-200 bg-white px-5 py-5 shadow-[0_12px_30px_rgba(15,23,42,0.06)]">
          <div className="flex flex-wrap gap-2">
            <Link
              href={lienManquant(retireesActuelles, { famille: "", gardeFiltres: false })}
              className={
                selectedFamille
                  ? "rounded-xl bg-slate-100 px-4 py-2 text-[16px] font-medium leading-none text-slate-700 shadow-sm transition hover:scale-[1.02] hover:opacity-90"
                  : "rounded-xl bg-slate-950 px-4 py-2 text-[16px] font-medium leading-none text-white shadow-sm transition hover:scale-[1.02] hover:opacity-90"
              }
            >
              Tous
            </Link>
            {availableFamilies.map((family) => {
              const buttonStyle = FAMILY_BUTTON_STYLES[family] || "bg-slate-200 text-slate-950";
              const active = family === selectedFamille;

              return (
                <Link
                  key={family}
                  href={lienManquant(retireesActuelles, { famille: family, gardeFiltres: false })}
                  className={`rounded-xl px-4 py-2 text-[16px] font-medium leading-none shadow-sm transition hover:scale-[1.02] hover:opacity-90 ${buttonStyle} ${active ? "ring-2 ring-slate-950/30" : ""}`}
                >
                  {family}
                </Link>
              );
            })}
          </div>
        </section>

        <section className="rounded-[1.75rem] border border-slate-200 bg-white px-5 py-5 shadow-[0_12px_30px_rgba(15,23,42,0.06)]">
          {composantsIndisponibles ? (
            <p className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-[16px] font-medium text-amber-800">
              Les colonnes articles de conditionnement (capsule, flacon, etiquette...) n&apos;ont pas pu etre calculees. Recharge la
              page pour reessayer.
            </p>
          ) : null}
          {columnsAfterStand.length > 0 ? (
            <div className="mb-4 flex flex-wrap items-start gap-3">
              <details className="rounded-xl border border-slate-300 bg-slate-50 px-4 py-2">
                <summary className="cursor-pointer select-none text-[16px] font-medium text-slate-800">
                  Colonnes ({visibleCommandColumns.length} affichees sur {columnsAfterStand.length})
                </summary>
                <form action="/tableau-commandes" className="mt-3 space-y-3">
                  <input type="hidden" name="vue" value="manquant" />
                  {selectedFamille ? <input type="hidden" name="famille" value={selectedFamille} /> : null}
                  {hideStand ? <input type="hidden" name="hideStand" value="1" /> : null}
                  {onlyNegatif ? <input type="hidden" name="negatif" value="1" /> : null}
                  <p className="text-sm text-slate-600">
                    Cochez les colonnes a retirer. Le TOTAL, le RESTE et l&apos;export Excel sont recalcules sans elles.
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
                  <Link href={lienManquant([])} className="font-medium underline">
                    Remettre toutes les colonnes
                  </Link>
                </div>
              ) : null}
            </div>
          ) : null}
          {visibleSections.length === 0 ? (
            <div className="rounded-[1.5rem] border border-emerald-200 bg-emerald-50 px-5 py-6 text-center text-[16px] font-medium text-emerald-900">
              Aucun article manquant pour le filtre actuel.
            </div>
          ) : (
            <>
            <div className="mb-4">
              <ChampFiltreProduit produits={visibleSections.flatMap((section) => section.rows.map((row) => row.article))} />
            </div>
            <div className="overflow-hidden rounded-[1.35rem] border border-slate-300 bg-white shadow-[0_8px_24px_rgba(15,23,42,0.05)]">
              <div className="max-h-[75vh] overflow-auto">
                <table
                  className="min-w-[1660px] w-full border-separate border-spacing-0 text-[16px]"
                  style={{ minWidth: 1660 + nbColComposants * 96 }}
                >
                  <colgroup>
                    <col style={{ width: "280px" }} />
                    {visibleCommandColumns.length > 0 ? (
                      visibleCommandColumns.map((column) => (
                        <col key={`manquant-col-${column.key}`} style={{ width: "52px" }} />
                      ))
                    ) : (
                      <col style={{ width: "120px" }} />
                    )}
                    <col style={{ width: "64px" }} />
                    <col style={{ width: "64px" }} />
                    <col style={{ width: "64px" }} />
                    <col style={{ width: "84px" }} />
                    <col style={{ width: "84px" }} />
                    {TYPES_COMPOSANTS.flatMap((type) => [
                      <col key={`manquant-col-${type.cle}-stock`} style={{ width: "96px" }} />,
                      <col key={`manquant-col-${type.cle}-besoin`} style={{ width: "96px" }} />,
                    ])}
                  </colgroup>
                  {/* Toute la thead colle en UN seul bloc (au lieu d'une
                  sticky top-[Npx] par ligne) - les offsets en pixels fixes
                  ne correspondaient pas toujours a la hauteur reelle des
                  lignes (texte client qui passe sur 2 lignes...), ce qui
                  laissait un filet blanc entre 2 lignes d'en-tete au clic
                  (bug reel signale). Sticky sur la thead entiere empile les
                  lignes normalement, sans calcul de decalage a maintenir. */}
                  <thead className="sticky top-0 z-40">
                    {/* Remarque : toute premiere ligne, au-dessus de Note. Elle ne couvre que les colonnes de commandes : a droite, une case vide
                    (les cases TOTAL, STOCK... commencent a la ligne Note et gardent leur hauteur d'origine). */}
                    {avecRemarque ? (
                      <tr>
                        <th className={`sticky left-0 z-60 border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-3 py-2 text-left font-medium uppercase text-slate-950`}>
                          Remarque
                        </th>
                        {visibleCommandColumns.map((column) => (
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
                        ))}
                        <th colSpan={5 + nbColComposants} className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-2 py-2`} />
                      </tr>
                    ) : null}
                    <tr>
                      <th className={`sticky left-0 z-60 border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-3 py-2 text-left font-medium uppercase text-slate-950`}>
                        Note
                      </th>
                      {visibleCommandColumns.map((column) => (
                        <th
                          key={`note-${column.key}`}
                          className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-1 text-center text-[16px] font-medium normal-case text-slate-950`}
                        >
                          <CommandeNoteCell commandeId={column.id} initialValue={column.note} canEdit={canEditNote} />
                        </th>
                      ))}
                      <th rowSpan={6} className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-2 text-[16px] font-medium uppercase text-slate-950`}>
                        TOTAL
                      </th>
                      <th rowSpan={6} className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-2 text-[16px] font-medium uppercase text-slate-950`}>
                        STOCK
                      </th>
                      <th rowSpan={6} className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-2 text-[16px] font-medium uppercase text-slate-950`}>
                        RESTE
                      </th>
                      <th rowSpan={6} className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-2 text-[16px] font-medium uppercase leading-tight text-slate-950`}>
                        Qt en cours de Conditionnement
                      </th>
                      <th rowSpan={6} className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-2 text-[16px] font-medium uppercase leading-tight text-slate-950`}>
                        Reste apres Conditionnement
                      </th>
                      {TYPES_COMPOSANTS.map((type, index) => (
                        <th
                          key={`manquant-type-${type.cle}`}
                          id={index === 0 ? "colonnes-conditionnement" : undefined}
                          colSpan={2}
                          rowSpan={3}
                          className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-2 text-center text-[16px] font-medium uppercase leading-tight whitespace-normal break-words text-slate-950`}
                        >
                          {type.libelle}
                        </th>
                      ))}
                    </tr>
                    <tr>
                      <th className={`sticky left-0 z-60 border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-3 py-2 text-left font-medium uppercase text-slate-950`}>
                        Statut
                      </th>
                      {visibleCommandColumns.map((column) => (
                        <th
                          key={`status-${column.key}`}
                          className={`border border-slate-700 px-1 py-2 text-center text-[16px] font-medium uppercase leading-tight whitespace-normal break-words ${getStatusCellClass(column.statut)}`}
                        >
                          <Link
                            href={lienManquant([...retireesActuelles, column.key])}
                            title={`Retirer la colonne ${libelleColonne(column)}`}
                            aria-label={`Retirer la colonne ${libelleColonne(column)}`}
                            className="mb-1 block text-[16px] font-bold leading-none text-red-800 hover:text-red-600"
                          >
                            ×
                          </Link>
                          {getStatusLabel(column.statut)}
                        </th>
                      ))}
                    </tr>
                    <tr>
                      <th className={`sticky left-0 z-60 border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-3 py-2 text-left font-medium uppercase text-slate-950`}>
                        Client
                      </th>
                      {visibleCommandColumns.map((column) => (
                        <th
                          key={`client-${column.key}`}
                          className={`border border-slate-700 px-1 py-2 text-center text-[16px] font-medium uppercase leading-tight whitespace-normal break-words ${getStatusCellClass(column.statut)}`}
                        >
                          {column.client || "-"}
                        </th>
                      ))}
                    </tr>
                    <tr>
                      <th className={`sticky left-0 z-60 border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-3 py-2 text-left font-medium uppercase text-slate-950`}>
                        Nb camion
                      </th>
                      {visibleCommandColumns.map((column) => (
                        <th
                          key={`camion-${column.key}`}
                          className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-2 text-center text-[16px] font-medium leading-tight whitespace-normal break-words text-slate-950`}
                        >
                          {formatTruckCount(column.nombre_camion)}
                        </th>
                      ))}
                      {TYPES_COMPOSANTS.flatMap((type) =>
                        ["Stock", "Besoin"].map((genre) => (
                          <th
                            key={`manquant-sous-${type.cle}-${genre}`}
                            rowSpan={3}
                            title={genre === "Stock" ? "Stock du Depot E" : "Besoin pour toutes les commandes ouvertes"}
                            className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-2 text-center text-[14px] font-medium leading-tight text-slate-950`}
                          >
                            {genre}
                          </th>
                        ))
                      )}
                    </tr>
                    <tr>
                      <th className={`sticky left-0 z-60 border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-3 py-2 text-left font-medium uppercase text-slate-950`}>
                        Proforma #
                      </th>
                      {visibleCommandColumns.map((column) => (
                        <th
                          key={`proforma-${column.key}`}
                          className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-2 text-center text-[16px] font-medium leading-tight whitespace-normal break-words text-slate-950`}
                        >
                          {column.numero_proforma || "-"}
                        </th>
                      ))}
                    </tr>
                    <tr>
                      <th className={`sticky left-0 z-60 border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-3 py-2 text-left font-medium uppercase text-slate-950`}>
                        Date de commande
                      </th>
                      {visibleCommandColumns.map((column) => (
                        <th
                          key={`date-${column.key}`}
                          className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-1 py-2 text-center text-[16px] font-medium leading-tight whitespace-normal break-words text-slate-950`}
                        >
                          {column.date_ecriture ? formatDateCell(new Date(column.date_ecriture)) : "-"}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleSections.flatMap(({ family, rows }) => [
                      <BanniereProduits key={`banner-${family}`} produits={rows.map((row) => row.article)}>
                        <td
                          colSpan={1 + visibleCommandColumns.length + 5 + nbColComposants}
                          className={`border border-slate-700 ${WHITE_SECRET_TURQUOISE} px-4 py-2 text-left text-lg font-medium text-slate-950`}
                        >
                          {family}
                        </td>
                      </BanniereProduits>,
                      ...rows.map((row) => {
                        const { totalCommande, reste, resteApresConditionnement } = row;
                        const qtEnCoursConditionnement = Number(
                          qtEnCoursConditionnementByArticleKey.get(normalizeArticle(row.article)) ?? 0
                        );
                        const resteApresConditionnementClass =
                          resteApresConditionnement < 0
                            ? "bg-red-600 text-white"
                            : "bg-emerald-600 text-white";
                        const isGreenRow = row.article.toLowerCase().includes("bl transforme");
                        const articleCellClass =
                          reste < 0
                            ? "bg-[#fff59d] text-slate-950"
                            : row.article.toLowerCase().includes("stand") ||
                                row.article.toLowerCase().includes("production")
                              ? "bg-[#ffe01b] text-slate-950"
                              : isGreenRow
                                ? "bg-[#62ff1b] text-[#0d6b0d]"
                                : `${WHITE_SECRET_TURQUOISE} text-slate-950`;
                        const lineFillClass = reste < 0 ? "bg-[#fff59d] text-slate-950" : "bg-white";
                        const summaryFillClass =
                          reste < 0 ? "bg-[#fff59d] text-red-700" : `${WHITE_SECRET_TURQUOISE} text-slate-950`;

                        return (
                          <HighlightableRow key={`${family}-${row.article}`} produit={row.article}>
                            <td
                              className={`sticky left-0 z-20 border border-slate-300 px-2 py-1 text-left text-[16px] font-medium leading-tight whitespace-nowrap ${articleCellClass}`}
                            >
                              {row.article}
                            </td>
                            {visibleCommandColumns.map((column) => {
                              const qty = Number(row.quantitiesByCommand.get(column.key) ?? 0);
                              return (
                                <td
                                  key={`${family}-${row.article}-${column.key}`}
                                  className={`border border-slate-300 px-1 py-1 font-medium leading-tight whitespace-normal break-words ${lineFillClass}`}
                                >
                                  {qty > 0 ? formatQuantity(qty) : ""}
                                </td>
                              );
                            })}
                            <td className={`border border-slate-700 px-2 py-1 text-center font-medium ${summaryFillClass}`}>
                              {formatQuantity(totalCommande)}
                            </td>
                            <td className={`border border-slate-700 px-2 py-1 text-center font-medium ${summaryFillClass}`}>
                              {formatQuantity(row.stock)}
                            </td>
                            <td className={`border border-slate-700 px-2 py-1 text-center font-medium ${summaryFillClass}`}>
                              {formatQuantity(reste)}
                            </td>
                            <td className={`border border-slate-700 px-2 py-1 text-center font-medium ${summaryFillClass}`}>
                              {qtEnCoursConditionnement > 0 ? formatQuantity(qtEnCoursConditionnement) : ""}
                            </td>
                            <td className={`border border-slate-700 px-2 py-1 text-center font-medium ${resteApresConditionnementClass}`}>
                              {formatQuantity(resteApresConditionnement)}
                            </td>
                            {renderCellulesComposants(
                              `${family}-${row.article}`,
                              composants.get(normalizeArticle(row.article)) ?? [],
                              lineFillClass
                            )}
                          </HighlightableRow>
                        );
                      }),
                    ])}
                  </tbody>
                </table>
              </div>
            </div>
            </>
          )}
        </section>
      </div>
    </main>
    </FiltreProduitProvider>
  );
}
