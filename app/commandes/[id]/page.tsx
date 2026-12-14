import Link from "next/link";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { LazyDetails } from "@/app/_components/lazy-details";
import { DeleteIconButton } from "@/app/_components/delete-icon-button";
import { SubmitButton } from "@/app/_components/submit-button";
import { canDeleteCommandesUser, canVoirPrixUser, canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { formatDate } from "@/lib/format-date";
import { extractNumeroBl, formatStatus, getBaseProforma, sortLignesByFamily } from "@/lib/commandes";
import { fetchCoutsParCartonProduitsFinis } from "@/lib/prix-revient";
import { fetchDimensionsProduitsFinis, volumeCartonM3 } from "@/lib/dimensions-produit";
import { updateManualCommandeAction } from "../actions";
import {
  addFifoLigneForNewArticleAction,
  addManualFifoLotAction,
  calculateFifoForCommandeAction,
  cancelFifoBatchAction,
  fetchArticleOptionsAction,
  fetchAvailableCodesForNewArticleAction,
  updateAllFifoResultsAction,
} from "../actions-dispatch";
import { deleteCommandeTruckAction, deliverCommandeAction } from "../actions-statut";
import { extractPreparateur } from "../marqueurs-statut";
import { calculerTotauxCommande, getArticleName, getArticleType, isContainerMode, resumerCamions } from "./calcul";
import {
  fetchAllClientNamesForCommandeDetail,
  fetchMontantFactureCommande,
  findClientPays,
  lireCamionsDeLaProforma,
  lireCommandeDetail,
  lirePaiementsCommande,
  lireResultatsFifo,
  getArticleAvailabilityMap,
  getClosestClarifiantDates,
  type CommandeDetailRow,
  type CommandePaiementRow,
  type FifoResultRow,
} from "./lectures";
import { PrintButton } from "./print-button";
import { LignesCommandeField } from "./lignes-commande-field";
import { FifoResultsTable, type FifoResultRowData } from "./fifo-results-table";
import { FifoAddLigneForm } from "./fifo-add-ligne-form";
import { PaiementsSection } from "./paiements-section";
import { buildAvailableCodesByArticle, fetchReservedByKey, fetchStockGroupsByArticle } from "./stock-codes";

export default async function CommandeDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ erreur?: string }>;
}) {
  const { id } = await params;
  const commandeId = Number(id);
  const { erreur } = await searchParams;

  // getCurrentStockUser() ne depend d'aucune de ces requetes (juste le
  // cookie de session) et rien ci-dessous ne depend de son resultat pour
  // savoir QUOI charger (seulement pour l'affichage plus bas) - les lancer
  // ensemble economise un aller-retour serveur entier par rapport a
  // attendre l'utilisateur d'abord.
  const [currentStockUser, { data: selectedCommandeData }, { data: fifoData }, commandesData] =
    await Promise.all([
      getCurrentStockUser(),
      lireCommandeDetail(commandeId),
      lireResultatsFifo(commandeId),
      fetchAllClientNamesForCommandeDetail(),
    ]);

  // readUsers() (donc getUserPermissions) est deja en cache depuis
  // getCurrentStockUser() ci-dessus (React.cache()) - ces verifications ne
  // font plus aucun aller-retour reseau supplementaire.
  const [canWriteCommandes, canDeleteCommandes, canVoirPrix] = await Promise.all([
    canWritePageUser(currentStockUser, "commandesDetail"),
    canDeleteCommandesUser(currentStockUser),
    canVoirPrixUser(currentStockUser),
  ]);
  const canEditCommandes = canWriteCommandes;

  const selectedCommande = (selectedCommandeData as CommandeDetailRow | null) ?? null;

  if (!selectedCommande) {
    return (
      <main className="min-h-screen bg-[linear-gradient(180deg,#eef6ff_0%,#f8fbff_48%,#ffffff_100%)] px-6 py-8 text-slate-900 lg:px-10">
        <div className="mx-auto w-full space-y-6">
          <section className="rounded-[2rem] border border-black/5 bg-white p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
            <p className="text-sm font-medium text-slate-600">Commande introuvable.</p>
            <div className="mt-4">
              <BackButton href="/commandes" label="Retour aux commandes" />
            </div>
          </section>
        </div>
      </main>
    );
  }

  // Meme ordre partout sur cette page (affichage, manques, impression) - et
  // le Despatcher traite les lignes dans ce meme ordre (voir
  // calculateFifoForCommandeAction), pour que "1ere ligne de la commande" =
  // "1ere ligne dispatchee".
  const sortedCommandeLignes = sortLignesByFamily(selectedCommande.commande_lignes ?? []);

  const fifoResults: FifoResultRow[] = (fifoData as FifoResultRow[] | null) ?? [];

  const selectedArticleIds = [
    ...new Set(
      sortedCommandeLignes.map((ligne) => Number(ligne.article_id)).filter((value) => value > 0)
    ),
  ];

  // UNIQUEMENT les articles reellement presents dans cette commande (lignes
  // + resultats FIFO deja dispatches) - PAS tous les articles du systeme.
  // Avant, ce tableau incluait articleOptions.map(...) (TOUS les articles,
  // pour pre-calculer d'avance les codes disponibles du picker "Ajouter une
  // ligne", une fonctionnalite repliee par defaut et rarement ouverte) - ce
  // qui forcait fetchStockGroupsByArticle/fetchReservedByKey a lire le stock
  // de la totalite des articles a CHAQUE ouverture de commande, quelle que
  // soit sa taille (mesure : ~5s de cout fixe, identique sur une commande a
  // 24 comme a 97 lignes). Le picker recupere maintenant ses codes a la
  // demande (voir fetchAvailableCodesForNewArticleAction).
  const relevantArticleIds = [
    ...new Set([...fifoResults.map((ligne) => ligne.article_id), ...selectedArticleIds]),
  ];

  // Chaque camion d'une commande "Nb de camion > 1" est une commande a part
  // entiere partageant la meme numero_proforma de base (suffixe -2, -3... -
  // voir createManualCommandeAction).
  const baseProformaForSiblings = getBaseProforma(selectedCommande.numero_proforma);

  const isContainer = isContainerMode(selectedCommande.mode_chargement);
  const lignesAvecManque = sortedCommandeLignes
    .map((ligne) => ({ ligne, manque: Number(ligne.qt_non_dispo_total ?? 0) }))
    .filter((entry) => entry.manque > 0);
  const clarifiantShortageArticleIds = [
    ...new Set(
      lignesAvecManque
        .filter((entry) => isContainer && getArticleType(entry.ligne.articles).trim().toLowerCase() === "clarifiant")
        .map((entry) => Number(entry.ligne.article_id))
    ),
  ];

  // Toutes ces requetes sont independantes les unes des autres (aucune ne
  // depend du resultat d'une autre) - les lancer ensemble plutot qu'une
  // apres l'autre evite d'empiler inutilement leurs latences reseau
  // individuelles (l'ouverture d'une commande passait de ~30s a quelques
  // secondes avec ce seul changement, en plus de la pagination parallele
  // de fetchStockGroupsByArticle/getArticleAvailabilityMap ci-dessus).
  const [
    stockGroups,
    reservedByKeyForCommande,
    { data: siblingTrucksData },
    [coutsParCarton, dimensionsParArticle],
    availabilityMap,
    closestDatesMap,
    selectedClientPays,
    { data: paiementsData },
    montantFactureCommande,
  ] = await Promise.all([
    // Stock lu UNE SEULE FOIS pour les articles DEJA presents dans cette
    // commande (modifier une ligne existante) - le picker "Ajouter une
    // ligne" (produit hors commande) recupere ses propres codes a la
    // demande, voir fetchAvailableCodesForNewArticleAction.
    fetchStockGroupsByArticle(relevantArticleIds),
    fetchReservedByKey(relevantArticleIds, commandeId),
    lireCamionsDeLaProforma(baseProformaForSiblings),
    // Prix = cout par carton du produit fini (recette Conditionnement, voir
    // lib/prix-revient.ts) - pas un prix de vente saisi a la main, juste ce
    // que la commande coute a fabriquer.
    Promise.all([
      fetchCoutsParCartonProduitsFinis(selectedArticleIds),
      fetchDimensionsProduitsFinis(selectedArticleIds),
    ]),
    getArticleAvailabilityMap(selectedArticleIds),
    getClosestClarifiantDates(clarifiantShortageArticleIds),
    findClientPays(selectedCommande.client),
    lirePaiementsCommande(selectedCommande.id),
    fetchMontantFactureCommande(selectedCommande.id),
  ]);

  // Pur calcul en memoire (aucun appel reseau) - peut rester synchrone.
  const availableCodesByArticle = buildAvailableCodesByArticle(stockGroups, reservedByKeyForCommande);

  const siblingTrucks = resumerCamions(siblingTrucksData);

  const cartonTotalProforma = siblingTrucks.reduce((sum, truck) => sum + truck.cartonTotal, 0);
  const totalCartonCommande =
    siblingTrucks.find((truck) => truck.id === selectedCommande.id)?.cartonTotal ??
    sortedCommandeLignes.reduce((sum, ligne) => sum + Number(ligne.quantite_demandee ?? 0), 0);

  const { prixTotalCommande, prixCommandeIncomplet, volumeTotalCommande, poidsTotalCommande, dimensionsCommandeIncomplet } =
    calculerTotauxCommande(sortedCommandeLignes, coutsParCarton, dimensionsParArticle);

  const rawStatut = (selectedCommande.statut || "EN_COURS").toUpperCase();
  const isCommandeLivree = rawStatut === "LIVREE";
  // FIFO_PARTIEL/FIFO_CALCULE/SAISIE_WEB sont des statuts "techniques"
  // affiches comme "En cours" partout ailleurs (voir formatStatus) - avant,
  // le <select> ci-dessous ne connaissait que EN_COURS/STAND/BL_TRANSFORME/
  // LIVREE et retombait silencieusement sur EN_COURS pour ces statuts,
  // les ECRASANT des le premier Save meme sans y toucher.
  const KNOWN_STATUTS = ["EN_COURS", "STAND", "BL_TRANSFORME", "LIVREE"];
  const isRawStatutKnown = KNOWN_STATUTS.includes(rawStatut);

  const clientOptions = [
    ...new Set(
      commandesData
        .map((row) => (row.client || "").trim())
        .filter(Boolean)
    ),
  ].sort((a, b) => a.localeCompare(b, "fr"));

  const selectedPreparateur = extractPreparateur(selectedCommande.commentaire);

  const commandePaiements = (paiementsData as CommandePaiementRow[] | null) ?? [];

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#eef6ff_0%,#f8fbff_48%,#ffffff_100%)] px-6 py-8 text-slate-900 lg:px-10">
      <div className="mx-auto w-full space-y-6">
        {erreur ? (
          <div className="rounded-[1.5rem] border border-red-200 bg-red-50 px-6 py-4 text-sm font-semibold text-red-700">
            {erreur}
          </div>
        ) : null}

        <section className="rounded-[2rem] border border-black/5 bg-white p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="flex flex-col gap-2">
              <p className="text-sm font-semibold uppercase tracking-[0.18em] text-sky-700">
                ERP Rodis
              </p>
              <h1 className="text-xl font-bold text-slate-900">
                Detail commande {getBaseProforma(selectedCommande.numero_proforma)}
              </h1>
              <p className="text-sm text-slate-600">
                Client : {selectedCommande.client} | Pays : {selectedClientPays || "-"} | Statut :{" "}
                {formatStatus(selectedCommande.statut)} | Total carton : {totalCartonCommande}
                {siblingTrucks.length > 1 ? ` (proforma : ${cartonTotalProforma})` : ""}
              </p>
              <p className="text-sm text-slate-500">
                Mode : {selectedCommande.mode_chargement || "-"}
              </p>
            </div>

            <div className="no-print flex flex-wrap gap-2">
              <BackButton href="/commandes" label="Retour aux commandes" />
              <RefreshButton />
              <PrintButton mode="commande" label="Imprimer commande" />
              <PrintButton mode="dispatch" label="Imprimer dispatch" />
              {canWriteCommandes ? (
                <form action={calculateFifoForCommandeAction}>
                  <input type="hidden" name="commande_id" value={selectedCommande.id} />
                  <SubmitButton
                    pendingLabel="Despatch..."
                    className="rounded-full bg-slate-950 px-4 py-2 text-sm font-semibold text-white"
                  >
                    Despatcher
                  </SubmitButton>
                </form>
              ) : null}
              {canWriteCommandes && !isCommandeLivree && fifoResults.length > 0 ? (
                <form action={cancelFifoBatchAction}>
                  <input type="hidden" name="commande_id" value={selectedCommande.id} />
                  <SubmitButton
                    pendingLabel="Annulation..."
                    className="rounded-full border border-red-300 bg-red-50 px-4 py-2 text-sm font-semibold text-red-800"
                  >
                    Annuler batch
                  </SubmitButton>
                </form>
              ) : null}
              {canEditCommandes ? (
                <>
                  <form action={deliverCommandeAction} className="flex items-center gap-2">
                    <input type="hidden" name="commande_id" value={selectedCommande.id} />
                    <input
                      type="text"
                      name="numero_bl"
                      key={`bl-${selectedCommande.id}`}
                      defaultValue={extractNumeroBl(selectedCommande.commentaire)}
                      placeholder="Numero BL (optionnel)"
                      className="w-40 rounded-full border border-slate-200 px-4 py-2 text-sm outline-none"
                    />
                    <SubmitButton
                      pendingLabel="Livraison..."
                      className="rounded-full bg-emerald-700 px-4 py-2 text-sm font-semibold text-white"
                    >
                      Livrer
                    </SubmitButton>
                  </form>
                </>
              ) : null}
            </div>
          </div>

          <div className="print-section-commande mt-5 overflow-hidden rounded-[1.5rem] border border-slate-200 bg-slate-50">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-white text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-semibold">Article</th>
                  <th className="px-4 py-3 font-semibold">Qt demandee</th>
                  <th className="px-4 py-3 font-semibold">Disponible</th>
                  <th className="px-4 py-3 font-semibold">Disponible 2 mois</th>
                  <th className="px-4 py-3 font-semibold">Disponible 4 mois</th>
                  <th className="px-4 py-3 font-semibold">Disponible 6 mois</th>
                  <th className="px-4 py-3 font-semibold">Manque total</th>
                  {canVoirPrix ? (
                    <>
                      <th className="px-4 py-3 font-semibold">Prix/carton</th>
                      <th className="px-4 py-3 font-semibold">Prix ligne</th>
                    </>
                  ) : null}
                  <th className="px-4 py-3 font-semibold">Volume (m3)</th>
                  <th className="px-4 py-3 font-semibold">Poids brut (kg)</th>
                </tr>
              </thead>
              <tfoot>
                <tr className="border-t border-slate-200 bg-white">
                  <td className="px-4 py-3 font-semibold text-slate-900" colSpan={7}>
                    Total commande
                  </td>
                  {canVoirPrix ? (
                    <td className="px-4 py-3 font-semibold text-slate-900" colSpan={2}>
                      {prixTotalCommande.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} FCFA
                      {prixCommandeIncomplet ? (
                        <span className="ml-1 font-normal text-amber-700">(partiel - articles sans prix)</span>
                      ) : null}
                    </td>
                  ) : null}
                  <td className="px-4 py-3 font-semibold text-slate-900">
                    {volumeTotalCommande.toLocaleString("fr-FR", { maximumFractionDigits: 3 })} m3
                  </td>
                  <td className="px-4 py-3 font-semibold text-slate-900">
                    {poidsTotalCommande.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} kg
                    {dimensionsCommandeIncomplet ? (
                      <span className="ml-1 font-normal text-amber-700">(partiel)</span>
                    ) : null}
                  </td>
                </tr>
              </tfoot>
              <tbody>
                {sortedCommandeLignes.map((ligne) => {
                  const articleAvailability = availabilityMap.get(Number(ligne.article_id)) ?? {
                    total: 0,
                    twoMonths: 0,
                    fourMonths: 0,
                    sixMonths: 0,
                  };
                  const manqueTotal = Math.max(
                    0,
                    Number(ligne.quantite_demandee || 0) - Number(articleAvailability.total || 0)
                  );
                  const coutInfo = coutsParCarton.get(Number(ligne.article_id));
                  const prixLigne =
                    coutInfo?.coutParCarton !== null && coutInfo?.coutParCarton !== undefined
                      ? Number(ligne.quantite_demandee ?? 0) * coutInfo.coutParCarton
                      : null;
                  const dim = dimensionsParArticle.get(Number(ligne.article_id));
                  const volumeCartonLigne = volumeCartonM3(dim);
                  const volumeLigne =
                    volumeCartonLigne !== null ? Number(ligne.quantite_demandee ?? 0) * volumeCartonLigne : null;
                  const poidsLigne =
                    dim?.poidsBrut !== null && dim?.poidsBrut !== undefined
                      ? Number(ligne.quantite_demandee ?? 0) * dim.poidsBrut
                      : null;

                  return (
                    <tr key={ligne.id} className="border-t border-slate-200">
                      <td className="px-4 py-3 font-medium text-slate-900">
                        {getArticleName(ligne.articles)}
                      </td>
                      <td className="px-4 py-3 text-slate-700">{ligne.quantite_demandee}</td>
                      <td className="px-4 py-3 font-semibold text-emerald-700">
                        {Number(articleAvailability.total || 0)}
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {Number(articleAvailability.twoMonths || 0)}
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {Number(articleAvailability.fourMonths || 0)}
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {Number(articleAvailability.sixMonths || 0)}
                      </td>
                      <td className="px-4 py-3 font-semibold text-red-600">{manqueTotal}</td>
                      {canVoirPrix ? (
                        <>
                          <td className="px-4 py-3 text-slate-600">
                            {coutInfo?.coutParCarton !== null && coutInfo?.coutParCarton !== undefined
                              ? `${coutInfo.coutParCarton.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} FCFA`
                              : "-"}
                          </td>
                          <td className="px-4 py-3 font-semibold text-slate-900">
                            {prixLigne !== null
                              ? `${prixLigne.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} FCFA`
                              : "-"}
                          </td>
                        </>
                      ) : null}
                      <td className="px-4 py-3 text-slate-700">
                        {volumeLigne !== null
                          ? volumeLigne.toLocaleString("fr-FR", { maximumFractionDigits: 3 })
                          : "-"}
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {poidsLigne !== null
                          ? poidsLigne.toLocaleString("fr-FR", { maximumFractionDigits: 1 })
                          : "-"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {lignesAvecManque.length > 0 ? (
            <div className="print-section-hide-both mt-5 rounded-[1.5rem] border border-red-200 bg-red-50 p-4">
              <h3 className="text-lg font-bold text-red-900">
                Articles manquants pour cette commande
              </h3>
              <p className="mt-1 text-sm text-red-800">
                Apres calcul FIFO, ces articles n&apos;ont pas assez de stock disponible.
              </p>

              <div className="mt-3 max-h-[32rem] space-y-3 overflow-y-auto pr-2">
                {lignesAvecManque.map(({ ligne, manque }) => {
                  const candidates = closestDatesMap.get(Number(ligne.article_id)) ?? [];

                  return (
                    <div key={ligne.id} className="rounded-xl bg-white px-4 py-3 text-sm">
                      <p className="font-semibold text-slate-900">
                        {getArticleName(ligne.articles)}{" "}
                        <span className="font-semibold text-red-600">- manque {manque}</span>
                      </p>

                      {candidates.length > 0 ? (
                        <div className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                          <p className="font-semibold">
                            Aucun stock a moins de 2 mois - dates disponibles les plus proches
                            (a valider manuellement) :
                          </p>
                          <ul className="no-print mt-1 max-h-48 space-y-1.5 overflow-y-auto pr-2">
                            {candidates.map((candidate) => (
                              <li
                                key={candidate.lot_stock_id}
                                className="flex flex-wrap items-center gap-2"
                              >
                                <span>
                                  {candidate.numero_lot} - {formatDate(candidate.date_fabrication)} - qt{" "}
                                  {candidate.qty}
                                </span>
                                {canEditCommandes ? (
                                  <form action={addManualFifoLotAction}>
                                    <input type="hidden" name="commande_id" value={selectedCommande.id} />
                                    <input type="hidden" name="commande_ligne_id" value={ligne.id} />
                                    <input
                                      type="hidden"
                                      name="lot_stock_id"
                                      value={candidate.lot_stock_id}
                                    />
                                    <SubmitButton
                                      pendingLabel="Confirmation..."
                                      className="rounded-full bg-amber-600 px-3 py-1 text-xs font-semibold text-white"
                                    >
                                      Confirmer
                                    </SubmitButton>
                                  </form>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="print-section-dispatch mt-5 rounded-[1.5rem] border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-lg font-bold text-slate-900">
                Resultat FIFO avec numeros de lot
              </h3>
              <p className="text-sm text-slate-500">
                Meme logique que ton Excel: FIFO + regles continair.
              </p>
            </div>

            <FifoResultsTable
              // Force un vrai remontage (et donc un state local frais) des
              // qu'un Despatcher/Ajouter/Enregistrer change le JEU de lignes
              // FIFO (nouveaux ids en base a chaque recalcul complet) -
              // sinon useState garde son etat initial et les lignes
              // remontees avec de nouveaux ids ne trouvent plus leur code/
              // quantite/preparateur dans le state (tout semble "vide").
              key={fifoResults.map((ligne) => ligne.id).join("-")}
              commandeId={selectedCommande.id}
              initialRows={fifoResults.map(
                (ligne): FifoResultRowData => ({
                  id: ligne.id,
                  articleId: ligne.article_id,
                  articleName: getArticleName(ligne.articles),
                  numeroLot: ligne.numero_lot || "",
                  dateFabrication: ligne.date_fabrication,
                  chambre: ligne.chambre,
                  preparateur: ligne.preparateur || selectedPreparateur,
                  quantiteChargee: ligne.quantite_chargee,
                  regleAppliquee: ligne.regle_appliquee,
                })
              )}
              availableCodesByArticle={availableCodesByArticle}
              canEdit={canEditCommandes}
              saveAction={updateAllFifoResultsAction}
            />

            {canEditCommandes ? (
              <LazyDetails
                className="no-print mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-4"
                summary="Ajouter une ligne (produit qui n'est pas dans cette commande)"
              >
                <FifoAddLigneForm
                  commandeId={selectedCommande.id}
                  defaultPreparateur={selectedPreparateur}
                  addAction={addFifoLigneForNewArticleAction}
                  fetchCodesAction={fetchAvailableCodesForNewArticleAction}
                  fetchArticlesAction={fetchArticleOptionsAction}
                />
              </LazyDetails>
            ) : null}
          </div>

          {siblingTrucks.length > 1 ? (
            <div className="no-print mt-5 rounded-[1.5rem] border border-slate-200 bg-white p-4">
              <h3 className="text-sm font-semibold text-slate-800">
                Camions de cette commande ({siblingTrucks.length}) - Total {cartonTotalProforma}{" "}
                carton(s)
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                Chaque camion est une commande suivie separement. Pour reduire le nombre de
                camions (ex: 3 vers 2), supprime celui en trop ci-dessous.
              </p>
              <div className="mt-3 flex flex-col gap-2">
                {siblingTrucks.map((truck) => (
                  <div
                    key={truck.id}
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-2 text-sm ${
                      truck.id === selectedCommande.id
                        ? "border-sky-300 bg-sky-50"
                        : "border-slate-200"
                    }`}
                  >
                    <span className="font-semibold text-slate-800">
                      Camion {truck.truckNumber}
                      {truck.id === selectedCommande.id ? " (actuel)" : ""}
                    </span>
                    <span className="text-slate-600">{formatStatus(truck.statut)}</span>
                    <span className="text-slate-500">{truck.lignesCount} ligne(s)</span>
                    <span className="text-slate-500">{truck.cartonTotal} carton(s)</span>
                    <div className="flex items-center gap-2">
                      {truck.id !== selectedCommande.id ? (
                        <Link
                          href={`/commandes/${truck.id}`}
                          className="rounded-full border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700"
                        >
                          Ouvrir
                        </Link>
                      ) : null}
                      {canDeleteCommandes ? (
                        <form action={deleteCommandeTruckAction}>
                          <input type="hidden" name="commande_id" value={truck.id} />
                          <input
                            type="hidden"
                            name="current_viewed_id"
                            value={selectedCommande.id}
                          />
                          <DeleteIconButton
                            label={`Supprimer camion ${truck.truckNumber}`}
                            confirmMessage={`Supprimer le camion ${truck.truckNumber} de la proforma ${getBaseProforma(selectedCommande.numero_proforma)} ? Cette action est definitive.`}
                          />
                        </form>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {canEditCommandes && !isCommandeLivree ? (
            <LazyDetails
              className="no-print mt-5 rounded-[1.5rem] border border-slate-200 bg-white p-4"
              summary="Modifier cette commande"
            >
              <form action={updateManualCommandeAction} className="mt-4 grid gap-4">
                <input type="hidden" name="commande_id" value={selectedCommande.id} />

                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                  <input
                    type="text"
                    name="numero_proforma"
                    defaultValue={selectedCommande.numero_proforma}
                    placeholder="Numero proforma"
                    className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
                    required
                  />
                  <input
                    type="text"
                    name="client"
                    defaultValue={selectedCommande.client}
                    list="clients-commandes"
                    placeholder="Client"
                    className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
                    required
                  />
                  <select
                    name="statut"
                    defaultValue={isRawStatutKnown ? rawStatut : "EN_COURS"}
                    className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
                  >
                    <option value="EN_COURS">En cours</option>
                    <option value="STAND">Stand</option>
                    <option value="BL_TRANSFORME">BL transforme</option>
                    <option value="LIVREE">Livree</option>
                  </select>
                  <select
                    name="mode_chargement"
                    defaultValue={selectedCommande.mode_chargement || "CAMION"}
                    className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
                  >
                    <option value="CAMION">Camion</option>
                    <option value="CONTINAIR">Continair</option>
                    <option value="TC">TC</option>
                    <option value="TC20">TC20</option>
                    <option value="TC40">TC40</option>
                  </select>
                  <label className="grid gap-1 text-xs font-semibold text-slate-600">
                    Nb de camion
                    <input
                      type="number"
                      name="type_tc"
                      min="1"
                      step="1"
                      defaultValue={selectedCommande.type_tc || "1"}
                      className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
                    />
                  </label>
                </div>

                <p className="text-xs text-slate-500">
                  Attention : la quantite de chaque ligne ci-dessous est deja la quantite totale
                  (elle n&apos;est pas remultipliee si tu changes ce nombre ici).
                </p>

                <LignesCommandeField
                  fetchArticlesAction={fetchArticleOptionsAction}
                  defaultValue={sortedCommandeLignes
                    .map((ligne) => `${getArticleName(ligne.articles)} | ${ligne.quantite_demandee}`)
                    .join("\n")}
                />

                <datalist id="clients-commandes">
                  {clientOptions.map((client) => (
                    <option key={client} value={client} />
                  ))}
                </datalist>

                <div>
                  <SubmitButton
                    pendingLabel="Enregistrement..."
                    className="rounded-full bg-amber-600 px-5 py-3 text-sm font-semibold text-white"
                  >
                    Enregistrer modification
                  </SubmitButton>
                </div>
              </form>
            </LazyDetails>
          ) : isCommandeLivree ? (
            <p className="mt-5 rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
              Commande livree : modification desactivee (le stock a deja ete sorti).
            </p>
          ) : (
            <p className="mt-5 rounded-2xl bg-slate-100 px-4 py-3 text-sm font-medium text-slate-600">
              Lecture seule : modification de commande cachee pour cet utilisateur.
            </p>
          )}
        </section>

        <section className="rounded-[2rem] border border-black/5 bg-white p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
          <h3 className="text-lg font-bold text-slate-900">Paiements</h3>
          <p className="mt-1 text-sm text-slate-500">
            Paiements recus du client sur cette commande (Banque ou Caisse).
          </p>

          <PaiementsSection
            commandeId={selectedCommande.id}
            paiements={commandePaiements.map((paiement) => ({
              id: paiement.id,
              montant: Number(paiement.montant ?? 0),
              compteCode: paiement.compte_code,
              datePaiement: paiement.date_paiement,
              reference: paiement.reference,
            }))}
            montantFacture={montantFactureCommande}
            canEdit={canEditCommandes}
          />
        </section>
      </div>
    </main>
  );
}
