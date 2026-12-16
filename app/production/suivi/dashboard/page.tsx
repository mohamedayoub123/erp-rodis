import { unstable_noStore as noStore } from "next/cache";
import { AutoRefresh } from "@/app/_components/auto-refresh";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { peutDemanderAutorisation } from "@/lib/autorisations-regles";
import { lireTousLesChoix, type ChoixCodeVrac } from "@/lib/conditionnement-codes-vrac";
import type { RepartitionEmballage } from "@/lib/emballage-par-code-vrac";
import { lireRepartitionsEmballage } from "@/lib/emballage-par-code-vrac-lecture";
import { canDeletePageUser, canWritePageUser, getCurrentStockUser, getDashboardProductionUser, isAdminUser } from "@/lib/stock-auth";
import { planifierSynchroVrac } from "@/lib/vrac-stock-depot-b";
import {
  construireColonnes,
  limiterTableaux,
  lireFiltres,
  optionsDesFiltres,
  type ParametresDashboard,
} from "./calcul-dashboard";
import { creerCellules } from "./cellules-dashboard";
import { ColonneConditionnement } from "./colonne-conditionnement";
import { ColonneEmballage } from "./colonne-emballage";
import { ColonneFabrication } from "./colonne-fabrication";
import { fetchDashboardData } from "./dashboard-data";
import { creerEtatsBoutons } from "./etats-boutons";
import { FiltresDashboard } from "./filtres-dashboard";
import { TableauSalle } from "./tableau-salle";

type SearchParams = Promise<ParametresDashboard>;

// Affichage limite aux lignes les plus RECENTES de chaque tableau (les
// requetes sont deja triees par date de programme decroissante) - le
// Dashboard rendait avant TOUT (jusqu'a ~930 lignes + ~4000 pour Salle de
// pesage/conditionnement chez l'admin, soit plusieurs Mo de HTML a generer,
// envoyer et hydrater a chaque recherche ou enregistrement : ~15 s). Les
// totaux en tete de tableau et les filtres portent toujours sur TOUT ; le
// lien "Voir tout" (parametre "tout") rend le tableau complet a la demande.
// Hors du composant : la regle de lint "rendu pur" refuse Date.now() en direct
// dans le rendu, mais cette page est de toute facon dynamique (noStore) et
// l'heure de generation est exactement ce qu'on veut transmettre.
function instantDeRendu() {
  return Date.now();
}

export default async function PlanningDashboardPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  noStore();
  const params = await searchParams;
  const filtres = lireFiltres(params);

  // Choix de code vrac + vrac consomme (calcul avec les cartons) : lances tout de suite, en parallele avec le chargement principal, au lieu
  // d'attendre la fin de celui-ci (la lecture ne depend de rien d'autre).
  const choixPromise = lireTousLesChoix();
  // Rattrapage : au plus un recalcul du stock de vrac du Depot B toutes les 10 minutes, apres la reponse (les saisies le recalculent deja)
  planifierSynchroVrac(600_000);
  const [currentUser, { data: dashboardData, error: dashboardError }] = await Promise.all([
    getCurrentStockUser(),
    fetchDashboardData(),
  ]);

  if (!dashboardData) {
    return (
      <main className="min-h-screen bg-[linear-gradient(180deg,#edf8ff_0%,#f8fcff_48%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
        <div className="mx-auto w-full max-w-3xl space-y-4">
          <div className="flex items-center gap-3">
            <BackButton href="/production/suivi" label="Retour planning production" />
            <RefreshButton />
          </div>
          <div className="rounded-[1.75rem] border border-red-200 bg-red-50 px-6 py-4 text-sm font-semibold text-red-700">
            Le Dashboard n&apos;a pas pu charger ses donnees : {dashboardError}
          </div>
        </div>
      </main>
    );
  }

  const { testLaboDoneKeys, articles } = dashboardData;
  const canEditLotCode = isAdminUser(currentUser);
  // Salle de pesage/Salle de conditionnement : reservees aux comptes admin
  // pour le moment (meme verification que canEditLotCode) - tous les autres
  // utilisateurs voient le Dashboard exactement comme avant, ces 2 sections
  // en moins.
  const isAdmin = canEditLotCode;
  // Compte qui peut demander une autorisation : les boutons bloques restent cliquables, le serveur refuse puis propose la demande
  const peutDemander = peutDemanderAutorisation(currentUser);
  const canDeleteLigne = await canDeletePageUser(currentUser, "productionSuiviDashboard");
  // Ce que la personne voit du Dashboard (cases de l'ecran Admin > permissions de l'utilisateur) : colonnes, boutons, salles
  const dash = await getDashboardProductionUser(currentUser);
  // Conditionnement : colonne N Lot = codes VRAC choisis (voir lib/conditionnement-codes-vrac.ts). Table absente (script SQL pas encore lance)
  // = ancien fonctionnement, rien ne change.
  const [resultatChoix, peutEcrireConditionnement, peutEcrireFabrication] = await Promise.all([
    choixPromise,
    canWritePageUser(currentUser, "productionSuiviProductionConditionnement"),
    canWritePageUser(currentUser, "productionSuiviProductionFabrication"),
  ]);
  const choixDisponible = resultatChoix.ok;
  const choixParLigneCode: Map<string, ChoixCodeVrac[]> = resultatChoix.ok ? resultatChoix.parLigneCode : new Map();
  const articleById = new Map(articles.map((article) => [article.id, article]));

  const peutDiviserCodes = dash.entrer && peutEcrireFabrication;
  const etats = creerEtatsBoutons(dashboardData, choixDisponible, choixParLigneCode, peutDiviserCodes);
  const cellules = creerCellules({
    data: dashboardData,
    articleById,
    canEditLotCode,
    choixDisponible,
    choixDeLaLigne: etats.choixDeLaLigne,
    aDesCartons: etats.aDesCartons,
    peutDemander,
    peutModifierCodeVrac: (dash.entrer || dash.entrerParLigne) && peutEcrireConditionnement,
    // "Changer la contenance" d'une ligne : reserve aux administrateurs (ayoub, mayoub), meme regle que la modification du code de lot
    peutChangerContenance: isAdminUser(currentUser) && dash.entrer && peutEcrireConditionnement,
  });

  // Emballage : les lignes qui ont plusieurs codes vrac choisis sont montrees code par code. Lecture en erreur : une seule ligne, comme avant.
  const plusieursCodesVrac = [...choixParLigneCode.values()].filter((liste) => liste.length > 1).map(([choix]) => ({ ligneId: choix.ligneId, code: choix.code }));
  const repartitionsEmballage = dash.emballage
    ? await lireRepartitionsEmballage(plusieursCodesVrac).catch((erreur) => {
        console.error("Emballage par code vrac illisible :", erreur);
        return new Map<string, RepartitionEmballage>();
      })
    : new Map<string, RepartitionEmballage>();

  const colonnes = construireColonnes(dashboardData, filtres, etats.choixDeLaLigne, articleById, repartitionsEmballage);
  const {
    hrefVoirTout,
    vracRowsAffichees,
    cartonRowsAffichees,
    emballageRowsAffichees,
    pesageRowsAffichees,
    conditionnementRowsAffichees,
  } = limiterTableaux(params, colonnes);

  const nbColonnes = [dash.fabrication, dash.conditionnement, dash.emballage].filter(Boolean).length;
  const classeColonnes = nbColonnes >= 3 ? "xl:grid-cols-3" : nbColonnes === 2 ? "xl:grid-cols-2" : "xl:grid-cols-1";

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#edf8ff_0%,#f8fcff_48%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <AutoRefresh renderedAt={instantDeRendu()} />
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">
                ERP Rodis
              </p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">
                Dashboard Production
              </h1>
              <p className="mt-2 text-sm text-slate-600">
                Fabrication, Conditionnement et Emballage, chacun dans sa colonne.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/production/suivi" label="Retour planning production" />
              <RefreshButton />
            </div>
          </div>
        </section>

        {params.avertissement ? (
          <div className="rounded-[1.75rem] border border-amber-200 bg-amber-50 px-6 py-4 text-sm font-semibold text-amber-800">
            {params.avertissement}
          </div>
        ) : null}
        <FiltresDashboard params={params} filtres={filtres} options={optionsDesFiltres(dashboardData)} />

        {nbColonnes > 0 ? (
          <section className={`grid gap-6 ${classeColonnes}`}>
            {dash.fabrication ? (
              <ColonneFabrication
                colonnes={colonnes}
                vracRowsAffichees={vracRowsAffichees}
                hrefVoirTout={hrefVoirTout}
                dash={dash}
                isAdmin={isAdmin}
                canDeleteLigne={canDeleteLigne}
                hasFilters={filtres.hasFilters}
                testLaboDoneKeys={testLaboDoneKeys}
                renderLotCode={cellules.renderLotCode}
                codeDivisible={etats.codeDivisible}
                classeEntrer={etats.classeEntrer}
                titreEntrer={etats.titreEntrer}
              />
            ) : null}

            {dash.conditionnement ? (
              <ColonneConditionnement
                colonnes={colonnes}
                cartonRowsAffichees={cartonRowsAffichees}
                hrefVoirTout={hrefVoirTout}
                dash={dash}
                isAdmin={isAdmin}
                canDeleteLigne={canDeleteLigne}
                hasFilters={filtres.hasFilters}
                renderProduitConditionnement={cellules.renderProduitConditionnement}
                renderCodeConditionnement={cellules.renderCodeConditionnement}
                classeEntrerConditionnement={etats.classeEntrerConditionnement}
                classeParLigne={etats.classeParLigne}
                titreEntrerConditionnement={etats.titreEntrerConditionnement}
              />
            ) : null}

            {dash.emballage ? (
              <ColonneEmballage
                colonnes={colonnes}
                emballageRowsAffichees={emballageRowsAffichees}
                hrefVoirTout={hrefVoirTout}
                dash={dash}
                isAdmin={isAdmin}
                hasFilters={filtres.hasFilters}
                renderCodeEmballage={cellules.renderCodeEmballage}
              />
            ) : null}
          </section>
        ) : null}

        {dash.sallePesage || dash.salleConditionnement ? (
          <section className="grid gap-6 xl:grid-cols-2">
            {dash.sallePesage ? (
              <TableauSalle
                titre="Salle de pesage"
                aide="Clique un article pour ouvrir sa formule MP"
                historique="/production/suivi/dashboard/validations/pesage"
                colonneQuantite="Qt vrac"
                cle="pesage"
                rows={colonnes.pesageRows}
                rowsAffichees={pesageRowsAffichees}
                hrefVoirTout={hrefVoirTout}
                renderLotCode={cellules.renderLotCode}
              />
            ) : null}

            {dash.salleConditionnement ? (
              <TableauSalle
                titre="Salle de conditionnement"
                aide="Clique un article pour ouvrir sa formule"
                historique="/production/suivi/dashboard/validations/conditionnement"
                colonneQuantite="Qt conditionnement"
                cle="salle_cond"
                rows={colonnes.conditionnementRows}
                rowsAffichees={conditionnementRowsAffichees}
                hrefVoirTout={hrefVoirTout}
                renderLotCode={cellules.renderLotCode}
              />
            ) : null}
          </section>
        ) : null}
      </div>
    </main>
  );
}
