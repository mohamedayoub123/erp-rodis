import Link from "next/link";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { DeleteIconButton } from "@/app/_components/delete-icon-button";
import { SubmitButton } from "@/app/_components/submit-button";
import { SearchableFilterInput } from "@/app/_components/searchable-filter-input";
import {
  canChangeStatusCommandesUser,
  canDeleteCommandesUser,
  canVoirPrixUser,
  canViewPageUser,
  canWritePageUser,
  getCurrentStockUser,
} from "@/lib/stock-auth";
import { formatDate } from "@/lib/format-date";
import { extractNumeroBl, extractTransitionDate, formatStatus } from "@/lib/commandes";
import { lireValeursDistinctes } from "@/lib/lire-valeurs-distinctes";
import { fetchDimensionsProduitsFinis } from "@/lib/dimensions-produit";
import { cancelFifoBatchAction } from "./actions-dispatch";
import { changeCommandeStatusAction, deleteProformaGroupAction, togglePretStockAction } from "./actions-statut";
import { calculerLignesListe, moisDeLivraison, regrouperParProforma, totauxLivrees } from "./calcul";
import { peutEcrireNumeroBl } from "./commun";
import { guerirEcrituresVente } from "./guerir-ecritures-vente";
import { fetchAllCommandeLignes, fetchDispatchedCommandeIds, lireCommandes, lireCommandesLivrees, lirePrixVente } from "./lectures";
import { PretStockToggle } from "./pret-stock-toggle";
import { MoisPlanifieCell } from "./mois-planifie-cell";
import { NumeroBlCell } from "./numero-bl-cell";
import { moisPlanifieDisponible } from "@/lib/mois-planifie-commande";
import { listeDesMois, moisDeLaDate } from "@/lib/pdp-calcul";
import { formaterNombre } from "@/lib/formats";
import { moisLabel } from "@/lib/mois";

type SearchParams = Promise<{
  q?: string;
  statut?: string;
  mois_livraison?: string;
  avertissement?: string;
}>;

function statusClasses(value: string | null) {
  const status = (value || "").toUpperCase();

  if (status === "LIVREE") {
    return "bg-emerald-50 text-emerald-900";
  }

  if (status === "BL_TRANSFORME") {
    return "bg-green-100 text-green-900";
  }

  if (status === "STAND") {
    return "bg-amber-50 text-amber-900";
  }

  return "bg-sky-50 text-sky-900";
}

export default async function CommandesPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const currentStockUser = await getCurrentStockUser();
  const canWriteCommandes = await canWritePageUser(currentStockUser, "commandesNouvelle");
  // Meme permission que le bouton "Annuler batch" de la page detail
  // (requireCommandesEditAccess verifie "commandesDetail", pas
  // "commandesNouvelle" utilise juste au-dessus pour "Ajouter commande").
  const canEditCommandeDetail = await canWritePageUser(currentStockUser, "commandesDetail");
  const canDeleteCommandes = await canDeleteCommandesUser(currentStockUser);
  const canChangeStatusCommandes = await canChangeStatusCommandesUser(currentStockUser);
  const canVoirPrix = await canVoirPrixUser(currentStockUser);
  const peutEcrireBl = await peutEcrireNumeroBl(currentStockUser);
  // Colonne "Mois planifie" du PDP : seulement pour ceux qui ont le PDP, et une fois le SQL execute
  const montrerMois = (await canViewPageUser(currentStockUser, "productionPdp")) && (await moisPlanifieDisponible());
  const peutChoisirMois = montrerMois && (await canWritePageUser(currentStockUser, "productionPdp"));
  const moisListe = listeDesMois(moisDeLaDate(new Date()));
  const params = await searchParams;
  const q = (params.q || "").trim();
  const statut = (params.statut || "").trim().toUpperCase();
  const avertissement = params.avertissement || "";
  const moisLivraison = /^\d{4}-\d{2}$/.test(params.mois_livraison || "") ? String(params.mois_livraison) : "";

  const [liste, lectureLivrees, { values: proformaValues }, { values: clientValues }] = await Promise.all([
    // Avec un mois de livraison, la liste vient des commandes livrees
    moisLivraison ? Promise.resolve(null) : lireCommandes(q, statut),
    lireCommandesLivrees(q),
    lireValeursDistinctes("commandes", "numero_proforma"),
    lireValeursDistinctes("commandes", "client"),
  ]);
  const livrees = lectureLivrees.rows;
  const livreesDuMois = moisLivraison ? livrees.filter((commande) => moisDeLivraison(commande.commentaire) === moisLivraison) : livrees;
  const moisLivraisonOptions = [...new Set([...livrees.map((commande) => moisDeLivraison(commande.commentaire)), moisLivraison].filter(Boolean))]
    .sort()
    .reverse();
  const error = liste ? liste.error : lectureLivrees.error;
  const searchOptions = [...new Set([...proformaValues, ...clientValues])].map((label, index) => ({
    id: index,
    label,
  }));
  const commandeListRows = liste ? (liste.data ?? []) : livreesDuMois;
  const commandeIds = commandeListRows.map((commande) => commande.id);

  // Recree l'ecriture Vente des commandes livrees qui n'en ont pas (voir guerir-ecritures-vente.ts).
  // Limitee aux 300 plus recentes : elle ecrit en comptabilite et ne lit que 1000 lignes a la fois.
  await guerirEcrituresVente(commandeListRows.slice(0, 300), currentStockUser);

  // La liste affiche compte de lignes + total carton + prix total par
  // commande - il faut donc aussi l'article_id de chaque ligne (pas juste
  // quantite_demandee) pour chiffrer le prix (cout par carton, voir
  // lib/prix-revient.ts) par article commande.
  // Les lignes des commandes livrees sont deja lues avec elles : on ne relit que celles des autres
  const listees = new Set(commandeIds);
  const dejaLues = new Set(livrees.map((commande) => commande.id));
  const lignesDejaLues = livrees
    .filter((commande) => listees.has(commande.id))
    .flatMap((commande) => (commande.commande_lignes ?? []).map((ligne) => ({ ...ligne, commande_id: commande.id })));
  const [autresLignes, dispatchedCommandeIds] = await Promise.all([
    fetchAllCommandeLignes(commandeIds.filter((id) => !dejaLues.has(id))),
    fetchDispatchedCommandeIds(commandeIds),
  ]);
  const lignesRows = [...autresLignes, ...lignesDejaLues];

  const articleIdsPourLignes = [
    ...new Set(
      [...lignesRows, ...livreesDuMois.flatMap((commande) => commande.commande_lignes ?? [])]
        .map((row) => row.article_id)
        .filter((id): id is number => id !== null)
    ),
  ];
  // Le cout de revient (FEFO + recette, voir fetchCoutsParCartonProduitsFinis)
  // est trop couteux pour cette liste - demande explicite : cette page doit
  // ouvrir en quelques secondes, pas en 28s. A la place : le prix de VENTE
  // (articles.prix_vente, une simple colonne - pas de calcul FEFO) suffit
  // pour un total indicatif ici, le vrai montant facture reste sur la page
  // detail de chaque commande (ecriture Vente reelle, voir fetchMontantFactureCommande).
  const [dimensionsParArticle, prixVenteByArticle] = await Promise.all([
    fetchDimensionsProduitsFinis(articleIdsPourLignes),
    lirePrixVente(articleIdsPourLignes),
  ]);

  const commandes = calculerLignesListe(commandeListRows, lignesRows, prixVenteByArticle, dimensionsParArticle);
  const proformaGroups = regrouperParProforma(commandes);
  const totaux = totauxLivrees(livreesDuMois, prixVenteByArticle, dimensionsParArticle);
  const montrerTotaux = Boolean(moisLivraison) || statut === "" || statut === "LIVREE";
  const partiel = (part: number) => (part < 100 ? `Partiel : connu pour ${part} % des cartons` : "");
  const cartesTotaux = [
    { libelle: "Commandes livrees", valeur: formaterNombre(totaux.commandes), note: `camions / conteneurs, ${totaux.proformas} proforma${totaux.proformas > 1 ? "s" : ""}` },
    { libelle: "Qt livree", valeur: formaterNombre(totaux.qtLivree), note: "cartons charges" },
    { libelle: "Qt commandee", valeur: formaterNombre(totaux.qtCommandee), note: "cartons" },
    ...(canVoirPrix && totaux.prix > 0
      ? [{ libelle: "Prix de vente", valeur: `${totaux.prix.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} FCFA`, note: partiel(totaux.partPrix) }]
      : []),
    { libelle: "Volume (m3)", valeur: totaux.volume.toLocaleString("fr-FR", { maximumFractionDigits: 3 }), note: partiel(totaux.partVolume) },
    { libelle: "Poids brut (kg)", valeur: totaux.poids.toLocaleString("fr-FR", { maximumFractionDigits: 1 }), note: partiel(totaux.partPoids) },
  ];

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#eef6ff_0%,#f8fbff_48%,#ffffff_100%)] px-6 py-8 text-slate-900 lg:px-10">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[2rem] border border-black/5 bg-white p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.18em] text-sky-700">
                ERP Rodis
              </p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">
                Commandes
              </h1>
              <p className="mt-2 text-sm text-slate-600">
                Liste simple des commandes avec date d&apos;enregistrement et statut.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <BackButton href="/" label="Retour accueil" />
              <RefreshButton />
              {canWriteCommandes ? (
                <Link
                  href="/commandes/nouvelle"
                  className="rounded-full bg-amber-500 px-5 py-2 text-sm font-semibold text-white"
                >
                  Ajouter commande
                </Link>
              ) : null}
            </div>
          </div>
        </section>

        {avertissement ? (
          <section className="rounded-[1.75rem] border border-amber-200 bg-amber-50 px-6 py-4 text-sm font-semibold text-amber-800">
            {avertissement}
          </section>
        ) : null}

        <section className="rounded-[2rem] border border-black/5 bg-white p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
          <form className="grid gap-3 md:grid-cols-[2fr_1fr_1fr_auto_auto]">
            <SearchableFilterInput
              name="q"
              defaultValue={q}
              options={searchOptions}
              placeholder="Chercher proforma ou client..."
            />
            <select
              name="statut"
              defaultValue={moisLivraison ? "LIVREE" : statut}
              className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
            >
              <option value="">Tous statuts</option>
              <option value="EN_COURS">En cours</option>
              <option value="STAND">Stand</option>
              <option value="BL_TRANSFORME">BL transforme</option>
              <option value="LIVREE">Livree</option>
            </select>
            <select
              name="mois_livraison"
              defaultValue={moisLivraison}
              aria-label="Mois de livraison"
              className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
            >
              <option value="">Mois de livraison (tous)</option>
              {moisLivraisonOptions.map((cle) => (
                <option key={cle} value={cle}>
                  Livre en {moisLabel(cle)}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white"
            >
              Filtrer
            </button>
            <Link
              href="/commandes"
              className="rounded-2xl border border-slate-200 px-5 py-3 text-center text-sm font-semibold text-slate-700"
            >
              Effacer
            </Link>
          </form>
        </section>

        {montrerTotaux ? (
          <section className="rounded-[2rem] border border-black/5 bg-white p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
            <h2 className="text-xl font-bold text-slate-900">
              Total des commandes livrees{moisLivraison ? ` - ${moisLabel(moisLivraison)}` : " - tous les mois"}
              {q ? <span className="font-normal text-slate-500"> (recherche : {q})</span> : null}
            </h2>
            {lectureLivrees.error ? (
              <p className="mt-3 rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700">{lectureLivrees.error.message}</p>
            ) : (
              <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                {cartesTotaux.map((carte) => (
                  <div key={carte.libelle} className="rounded-2xl border border-emerald-100 bg-emerald-50/60 px-4 py-3">
                    <p className="text-xs font-semibold uppercase tracking-[0.1em] text-emerald-800">{carte.libelle}</p>
                    <p className="mt-1 text-2xl font-black tabular-nums text-slate-900">{carte.valeur}</p>
                    {carte.note ? <p className="mt-1 text-xs text-slate-500">{carte.note}</p> : null}
                  </div>
                ))}
              </div>
            )}
          </section>
        ) : null}

        <section className="overflow-hidden rounded-[2rem] border border-black/5 bg-white shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
          <div className="border-b border-slate-100 px-6 py-5">
            <h2 className="text-xl font-bold text-slate-900">Liste des commandes</h2>
          </div>

          {error ? (
            <div className="p-6">
              <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                {error.message}
              </p>
            </div>
          ) : proformaGroups.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">Aucune commande trouvee.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full table-fixed text-left text-sm">
                <colgroup>
                  <col style={{ width: "100px" }} />
                  <col style={{ width: "90px" }} />
                  <col style={{ width: "200px" }} />
                  <col style={{ width: "360px" }} />
                  <col style={{ width: "160px" }} />
                  {montrerMois ? <col style={{ width: "190px" }} /> : null}
                  <col style={{ width: "340px" }} />
                  <col style={{ width: "90px" }} />
                  <col style={{ width: "110px" }} />
                  <col style={{ width: "70px" }} />
                  <col style={{ width: "110px" }} />
                  <col style={{ width: "150px" }} />
                  {canVoirPrix ? <col style={{ width: "110px" }} /> : null}
                  <col style={{ width: "120px" }} />
                  <col style={{ width: "170px" }} />
                </colgroup>
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Date</th>
                    <th className="px-4 py-3 font-semibold">Proforma</th>
                    <th className="px-4 py-3 font-semibold">Client</th>
                    <th className="px-4 py-3 font-semibold">Statut</th>
                    <th className="px-4 py-3 font-semibold">N° BL</th>
                    {montrerMois ? <th className="px-4 py-3 font-semibold">Mois planifie</th> : null}
                    <th className="px-4 py-3 font-semibold">Dates</th>
                    <th className="px-4 py-3 font-semibold">Nb camion</th>
                    <th className="px-4 py-3 font-semibold">Type camion</th>
                    <th className="px-4 py-3 font-semibold">Lignes</th>
                    <th className="px-4 py-3 font-semibold">Total carton</th>
                    {canVoirPrix ? <th className="px-4 py-3 font-semibold">Prix de vente</th> : null}
                    <th className="px-4 py-3 font-semibold">Volume (m3)</th>
                    <th className="px-4 py-3 font-semibold">Poids brut (kg)</th>
                    <th className="px-4 py-3 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {proformaGroups.map((group) => (
                    <tr key={group.numeroProforma} className="border-t border-slate-100">
                      <td className="px-4 py-3 text-slate-600">{formatDate(group.createdAt)}</td>
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/commandes/${group.openTargetId}`}
                            className="truncate hover:text-sky-700"
                          >
                            {group.numeroProforma}
                          </Link>
                          {canChangeStatusCommandes ? (
                            <PretStockToggle
                              numeroProforma={group.numeroProforma}
                              checked={group.pretStock}
                              date={group.pretStockDate}
                              action={togglePretStockAction}
                            />
                          ) : group.pretStock ? (
                            <span
                              className="text-[10px] font-semibold text-emerald-700"
                              title={`Pret en stock depuis le ${formatDate(group.pretStockDate)}`}
                            >
                              ✓ stock
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        <Link
                          href={`/commandes?q=${encodeURIComponent(group.client)}`}
                          className="block truncate hover:text-sky-700"
                          title={group.client}
                        >
                          {group.client}
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col gap-2">
                          {group.rows.map((row) => (
                            <div key={row.id} className="flex flex-nowrap items-center gap-2">
                              <span
                                className={`w-[128px] shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-left text-xs font-semibold ${statusClasses(
                                  row.statut
                                )}`}
                              >
                                {formatStatus(row.statut)}
                              </span>
                              {canChangeStatusCommandes && (row.statut || "").toUpperCase() !== "LIVREE" ? (
                                (() => {
                                  const rowStatut = (row.statut || "EN_COURS").toUpperCase();
                                  const knownStatuts = ["EN_COURS", "STAND", "BL_TRANSFORME", "LIVREE"];
                                  return (
                                    <form
                                      action={changeCommandeStatusAction}
                                      className="flex flex-nowrap items-center gap-2"
                                    >
                                      <input type="hidden" name="commande_id" value={row.id} />
                                      <select
                                        name="statut"
                                        defaultValue={knownStatuts.includes(rowStatut) ? rowStatut : "EN_COURS"}
                                        className="w-[140px] shrink-0 rounded-full border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700 outline-none"
                                      >
                                        <option value="EN_COURS">En cours</option>
                                        <option value="STAND">Stand</option>
                                        <option value="BL_TRANSFORME">BL transforme</option>
                                        <option value="LIVREE">Livree</option>
                                      </select>
                                      <SubmitButton className="shrink-0 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
                                        OK
                                      </SubmitButton>
                                    </form>
                                  );
                                })()
                              ) : null}
                              {canEditCommandeDetail &&
                              (row.statut || "").toUpperCase() !== "LIVREE" &&
                              dispatchedCommandeIds.has(row.id) ? (
                                <form action={cancelFifoBatchAction}>
                                  <input type="hidden" name="commande_id" value={row.id} />
                                  <SubmitButton
                                    pendingLabel="Annulation..."
                                    className="shrink-0 rounded-full border border-red-300 bg-red-50 px-3 py-1 text-xs font-semibold text-red-800"
                                  >
                                    Annuler dispatch
                                  </SubmitButton>
                                </form>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col gap-2">
                          {group.rows.map((row) => (
                            <NumeroBlCell
                              key={row.id}
                              commandeId={row.id}
                              valeur={extractNumeroBl(row.commentaire)}
                              modifiable={peutEcrireBl && (row.statut || "").toUpperCase() !== "LIVREE"}
                            />
                          ))}
                        </div>
                      </td>
                      {montrerMois ? (
                        <td className="px-4 py-3">
                          <div className="flex flex-col gap-2">
                            {group.rows.map((row) => (
                              <MoisPlanifieCell
                                key={row.id}
                                commandeId={row.id}
                                valeur={row.mois_planifie ?? null}
                                mois={moisListe}
                                modifiable={peutChoisirMois && ["EN_COURS", "BL_TRANSFORME"].includes((row.statut || "").toUpperCase())}
                              />
                            ))}
                          </div>
                        </td>
                      ) : null}
                      <td className="px-4 py-3 text-slate-600">
                        <div className="flex flex-col gap-2">
                          {group.rows.map((row) => {
                            const standDate = extractTransitionDate(row.commentaire, "STAND_ENCOURS");
                            const blDate = extractTransitionDate(row.commentaire, "ENCOURS_BLTRANSFORME");
                            const livreeDate = extractTransitionDate(row.commentaire, "ENCOURS_LIVREE");

                            return (
                              <div key={row.id} className="flex flex-nowrap gap-3 whitespace-nowrap text-xs leading-5">
                                <span>
                                  <span className="text-slate-400">En cours:</span> {formatDate(standDate || null)}
                                </span>
                                <span>
                                  <span className="text-slate-400">BL:</span> {formatDate(blDate || null)}
                                </span>
                                <span>
                                  <span className="text-slate-400">Livre:</span> {formatDate(livreeDate || null)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {moisLivraison || group.rows.length > 1
                          ? group.rows.length
                          : Number(group.rows[0]?.type_tc) || group.rows[0]?.type_tc || "-"}
                      </td>
                      <td className="truncate px-4 py-3 text-slate-600">
                        {group.modeChargement || "-"}
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        <div className="flex flex-col gap-2">
                          {group.rows.map((row) => (
                            <div key={row.id} className="whitespace-nowrap">
                              {row.lignes_count}
                            </div>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        <div className="flex flex-col gap-2">
                          {group.rows.map((row) => (
                            <div key={row.id} className="whitespace-nowrap">
                              {row.carton_total}
                            </div>
                          ))}
                        </div>
                      </td>
                      {canVoirPrix ? (
                        <td className="px-4 py-3 font-semibold text-slate-900">
                          <div className="flex flex-col gap-2">
                            {group.rows.map((row) => (
                              <div key={row.id} className="whitespace-nowrap">
                                {row.prix_total !== null
                                  ? `${row.prix_total.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} FCFA`
                                  : "-"}
                                {row.prix_incomplet ? (
                                  <span className="ml-1 text-xs font-normal text-amber-700">(partiel)</span>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        </td>
                      ) : null}
                      <td className="px-4 py-3 text-slate-700">
                        <div className="flex flex-col gap-2">
                          {group.rows.map((row) => (
                            <div key={row.id} className="whitespace-nowrap">
                              {row.volume_total !== null
                                ? row.volume_total.toLocaleString("fr-FR", { maximumFractionDigits: 3 })
                                : "-"}
                              {row.dimensions_incomplet ? (
                                <span className="ml-1 text-xs font-normal text-amber-700">(partiel)</span>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        <div className="flex flex-col gap-2">
                          {group.rows.map((row) => (
                            <div key={row.id} className="whitespace-nowrap">
                              {row.poids_total !== null
                                ? row.poids_total.toLocaleString("fr-FR", { maximumFractionDigits: 1 })
                                : "-"}
                            </div>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/commandes/${group.openTargetId}`}
                            className="rounded-full bg-slate-950 px-3 py-1.5 text-xs font-semibold text-white"
                          >
                            Ouvrir
                          </Link>
                          {/* Pas de suppression avec un mois choisi : la ligne ne montre que les camions de ce mois, la suppression les efface tous */}
                          {canDeleteCommandes && !moisLivraison ? (
                            <form action={deleteProformaGroupAction}>
                              <input type="hidden" name="numero_proforma" value={group.numeroProforma} />
                              <DeleteIconButton
                                confirmMessage={`Supprimer toute la commande ${group.numeroProforma} (${group.client}) ? Ca efface les ${group.rows.length} camion${group.rows.length > 1 ? "s" : ""} et tout ce qui a deja ete despatche dessus. Cette action est definitive.`}
                              />
                            </form>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
