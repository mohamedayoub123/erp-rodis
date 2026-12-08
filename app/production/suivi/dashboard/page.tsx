import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { AutoRefresh } from "@/app/_components/auto-refresh";
import { DeleteIconButton } from "@/app/_components/delete-icon-button";
import { SubmitButton } from "@/app/_components/submit-button";
import { SearchableFilterInput } from "@/app/_components/searchable-filter-input";
import { vracLabelFromName } from "@/lib/gamme-families";
import { matchesArticleSearch } from "@/lib/article-search";
import { deleteCodeProgressAction } from "../../suivi-production/actions-suppression";
import { deleteProgrammeLigneDashboardAction } from "../actions-suppression-programme";
import {
  markCartonTermineAction,
  markEmballageTermineAction,
  markVracTermineAction,
} from "../actions-fin-programme";
import { canDeletePageUser, canWritePageUser, getCurrentStockUser, getDashboardProductionUser, isAdminUser } from "@/lib/stock-auth";
import { peutDemanderAutorisation } from "@/lib/autorisations-regles";
import { cleChoix, lireTousLesChoix, type ChoixCodeVrac } from "@/lib/conditionnement-codes-vrac";
import { planifierSynchroVrac } from "@/lib/vrac-stock-depot-b";
import { LotCodeCell } from "./lot-code-cell";
import { CodeVracCell } from "./code-vrac-cell";
import { ChangerContenanceCell } from "./changer-contenance-cell";
import { DiviserCodeCell } from "./diviser-code-cell";
import { QuantiteVracCell } from "./quantite-vrac-cell";
import { SingleDayFilter } from "./single-day-filter";
import { SEUIL_FIN_PROGRAMME_CARTONS } from "./quantites-fin-programme";
import { DeleteProgrammeLigneButton } from "./delete-programme-ligne-button";
import {
  computeProduitParCode,
  formatDate,
  pdLabelsForNumeroLot,
} from "../calcul";
import { type ProgrammeLigneRow } from "../data";
import { fetchDashboardData, type CodeTermineStage } from "./dashboard-data";

function RestantBadge({ restant, prevuIsNull }: { restant: number; prevuIsNull?: boolean }) {
  // Une ligne confirmee dont la quantite prevue n'a jamais ete saisie
  // (vrac_a_fabriquer/qt_carton null, pas juste 0) affichait "Complet" -
  // trompeur, puisque rien n'a en realite ete prevu ni fait (bug reel
  // signale : la ligne disparaissait meme entierement du Dashboard, voir
  // le filtre plus bas ; une fois rendue visible, le badge doit dire
  // clairement qu'il manque la quantite, pas qu'il n'y a rien a faire).
  if (prevuIsNull) {
    return (
      <span className="rounded-full bg-violet-100 px-3 py-1 text-xs font-semibold text-violet-800">
        Quantite non definie
      </span>
    );
  }
  if (restant > 0) {
    return (
      <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">
        Reste {Math.round(restant)}
      </span>
    );
  }
  if (restant < 0) {
    return (
      <span className="rounded-full bg-sky-100 px-3 py-1 text-xs font-semibold text-sky-800">
        Depasse de {Math.round(-restant)}
      </span>
    );
  }
  return (
    <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
      Complet
    </span>
  );
}

function FinProgrammeButton({
  ligneId,
  code,
  action,
}: {
  ligneId: number;
  code: string;
  action: (formData: FormData) => void | Promise<void>;
}) {
  return (
    <form action={action}>
      <input type="hidden" name="ligne_id" value={ligneId} />
      <input type="hidden" name="code" value={code} />
      <SubmitButton
        pendingLabel="Finalisation..."
        className="rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
      >
        Fin programme
      </SubmitButton>
    </form>
  );
}

type CodeRow = {
  ligne: ProgrammeLigneRow;
  pdLabel: string;
  code: string;
  codeCount: number;
  vracPrevu: number;
  vracPrevuIsNull: boolean;
  vracProduit: number;
  vracRestant: number;
  cartonPrevu: number;
  cartonPrevuIsNull: boolean;
  cartonProduit: number;
  cartonRestant: number;
  emballagePrevu: number;
  emballageProduit: number;
  emballageRestant: number;
  // Fiche "+" (Conditionnement ou Emballage) : ligne creee a la main, sans quantite prevue, sans AUCUNE entree Fabrication - elle va
  // directement en colonne Emballage et n'a rien a faire en Fabrication / Conditionnement / salles de pesage et de conditionnement.
  ficheDirecteEmballage: boolean;
};

type SearchParams = Promise<{
  code?: string;
  produit?: string;
  pd?: string;
  gamme?: string;
  date_debut?: string;
  date_fin?: string;
  avertissement?: string;
  tout?: string;
}>;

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

const LIMITE_TABLEAU = 60;
const LIMITE_SALLE = 30;

function TronquePar({
  affiche,
  total,
  href,
}: {
  affiche: number;
  total: number;
  href: string;
}) {
  if (affiche >= total) return null;
  return (
    <div className="flex items-center justify-between gap-3 border-t border-slate-100 bg-slate-50 px-4 py-3 text-xs text-slate-600">
      <span>
        {affiche} plus recents affiches sur {total}.
      </span>
      <Link href={href} className="font-semibold text-sky-700 underline">
        Voir tout ({total})
      </Link>
    </div>
  );
}

export default async function PlanningDashboardPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  noStore();
  const params = await searchParams;
  const codeFilter = (params.code || "").trim().toLowerCase();
  const produitFilter = (params.produit || "").trim().toLowerCase();
  const pdFilter = (params.pd || "").trim().toLowerCase();
  const gammeFilter = (params.gamme || "").trim();
  const dateDebutFilter = (params.date_debut || "").trim();
  const dateFinFilter = (params.date_fin || "").trim();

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

  const {
    lignes: allLignes,
    cartonByLigne,
    vracByLigne,
    emballageByLigne,
    terminatedCodes,
    lignesAvecReserveEnAttente,
    testLaboDoneKeys,
    pdLabelByCode,
    articles,
  } = dashboardData;
  const canEditLotCode = isAdminUser(currentUser);
  // Un utilisateur non admin voit juste le code en texte : pas besoin d'un
  // composant client par ligne (~1000 lignes) juste pour afficher du texte.
  const renderLotCode = (ligneId: number, code: string) =>
    canEditLotCode ? <LotCodeCell key={`${ligneId}-${code}`} ligneId={ligneId} code={code} /> : code;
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
  const choixDeLaLigne = (ligneId: number, code: string) => choixParLigneCode.get(cleChoix(ligneId, code)) ?? [];
  // Des cartons deja saisis sous ce code (ou sous l'ancien code partage "") : la ligne est deja commencee, elle garde son ancien code.
  const aDesCartons = (ligneId: number, code: string) =>
    (cartonByLigne.get(ligneId) ?? []).some((entry) => (entry.code === code || entry.code === "") && Number(entry.quantite) > 0);
  // Ligne d'un programme sans code vrac choisi et sans carton : le Conditionnement attend le choix du code vrac
  const attendChoixCodeVrac = (ligne: { id: number; groupe_id: number | null }, code: string) =>
    choixDisponible && Boolean(ligne.groupe_id) && choixDeLaLigne(ligne.id, code).length === 0 && !aDesCartons(ligne.id, code);
  const renderCodeConditionnement = (ligne: { id: number; groupe_id: number | null }, code: string) => {
    if (!choixDisponible || !ligne.groupe_id) return renderLotCode(ligne.id, code);
    const choix = choixDeLaLigne(ligne.id, code);
    if (choix.length === 0 && aDesCartons(ligne.id, code)) return renderLotCode(ligne.id, code);
    return (
      <CodeVracCell
        peutDemander={peutDemander}
        ligneId={ligne.id}
        code={code}
        choix={choix.map((c) => ({ id: c.id, codeVrac: c.codeVrac, quantite: c.quantite }))}
        // "Entrer" OU "Par ligne" : les 2 saisies demandent d'avoir d'abord choisi le code vrac
        peutModifier={(dash.entrer || dash.entrerParLigne) && peutEcrireConditionnement}
      />
    );
  };
  // Emballage : le numero de lot est le code vrac choisi au Conditionnement (lecture seule), sinon l'ancien code
  const renderCodeEmballage = (ligne: { id: number }, code: string) => {
    const choix = choixDeLaLigne(ligne.id, code);
    if (choix.length === 0) return renderLotCode(ligne.id, code);
    return (
      <div className="flex flex-col gap-1">
        {choix.map((c) => (
          <span key={c.id} className="w-fit rounded-full bg-sky-50 px-2 py-0.5 text-xs font-semibold text-sky-800">
            {c.codeVrac}
          </span>
        ))}
      </div>
    );
  };
  const nbColonnes =[dash.fabrication, dash.conditionnement, dash.emballage].filter(Boolean).length;
  const classeColonnes = nbColonnes >= 3 ? "xl:grid-cols-3" : nbColonnes === 2 ? "xl:grid-cols-2" : "xl:grid-cols-1";
  const colSpanFabrication = canDeleteLigne ? 10 : 9;
  // Bouton Entrer de Fabrication et de Conditionnement : bleu quand le Test labo du code est fait, ROUGE sinon (Fabrication
  // ne peut pas commencer sans Test labo, et Conditionnement suit la couleur de Fabrication).
  const testLaboFait = (ligneId: number, code: string) => testLaboDoneKeys.has(`${ligneId}::${code}`);
  const classeEntrer = (ligneId: number, code: string) =>
    `rounded-full px-3 py-1.5 text-xs font-semibold text-white ${testLaboFait(ligneId, code) ? "bg-sky-700" : "bg-red-600"}`;
  const titreEntrer = (ligneId: number, code: string) => (testLaboFait(ligneId, code) ? undefined : "Test labo pas encore fait");

  // Boutons Entrer et Par ligne du Conditionnement : ROUGE = Test labo pas fait ; JAUNE = Test labo fait mais Entrer Fabrication pas
  // encore fait (le Conditionnement serait refuse) ; BLEU = les deux sont faits. Une ligne qui ne vient pas d'un programme (fiche +
  // manuelle, groupe_id vide) n'attend pas de Fabrication, comme le controle du serveur (messageSiConditionnementInvalide).
  const fabricationEntree = (ligneId: number, code: string) =>
    (vracByLigne.get(ligneId) ?? []).some((entry) => entry.code === code);
  const etatEntrerConditionnement = (ligne: { id: number; groupe_id: number | null }, code: string): "rouge" | "jaune" | "bleu" => {
    // Code vrac choisi (du vrac a conditionner, controle au moment du choix ; le Test labo n'est pas obligatoire) : pret. Pas encore choisi :
    // jaune (le Conditionnement serait refuse tant que le code vrac n'est pas choisi dans la colonne N Lot).
    if (choixDisponible && Boolean(ligne.groupe_id) && choixDeLaLigne(ligne.id, code).length > 0) return "bleu";
    if (attendChoixCodeVrac(ligne, code)) return "jaune";
    if (!testLaboFait(ligne.id, code)) return "rouge";
    if (Boolean(ligne.groupe_id) && !fabricationEntree(ligne.id, code)) return "jaune";
    return "bleu";
  };
  const classeEntrerConditionnement = (ligne: { id: number; groupe_id: number | null }, code: string) => {
    const etat = etatEntrerConditionnement(ligne, code);
    if (etat === "jaune") return "rounded-full bg-yellow-400 px-3 py-1.5 text-xs font-semibold text-slate-900";
    return `rounded-full px-3 py-1.5 text-xs font-semibold text-white ${etat === "rouge" ? "bg-red-600" : "bg-sky-700"}`;
  };
  const classeParLigne = (ligne: { id: number; groupe_id: number | null }, code: string) => {
    const etat = etatEntrerConditionnement(ligne, code);
    if (etat === "rouge") return "whitespace-nowrap rounded-full bg-red-600 px-3 py-1.5 text-xs font-semibold text-white";
    if (etat === "jaune") return "whitespace-nowrap rounded-full bg-yellow-400 px-3 py-1.5 text-xs font-semibold text-slate-900";
    return "whitespace-nowrap rounded-full border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-800";
  };
  const titreEntrerConditionnement = (ligne: { id: number; groupe_id: number | null }, code: string) => {
    const etat = etatEntrerConditionnement(ligne, code);
    if (attendChoixCodeVrac(ligne, code)) return "Choisis d'abord le code vrac dans la colonne N Lot";
    if (etat === "rouge") return "Test labo pas encore fait";
    if (etat === "jaune") return "Entrer Fabrication pas encore fait";
    return undefined;
  };

  // Fabrication : bouton "Diviser" (un code coupe en 2, le nouveau code prend une partie du vrac). Propose seulement tant que le code n'est pas
  // commence : aucune saisie (vrac, cartons, emballage), pas de Besoin valide ni de Fin programme, aucun code vrac choisi au Conditionnement
  // (le serveur controle aussi tout ca).
  const peutDiviserCodes = dash.entrer && peutEcrireFabrication;
  const ETAPES_DU_CODE: CodeTermineStage[] = ["vrac", "carton", "emballage", "pesage", "salle_conditionnement"];
  const codeDivisible = (row: CodeRow) => {
    if (!peutDiviserCodes || !row.ligne.groupe_id) return false;
    if (row.code === "-" || row.vracPrevuIsNull || !(row.vracPrevu > 0)) return false;
    const ligneId = row.ligne.id;
    const saisies = [...(vracByLigne.get(ligneId) ?? []), ...(cartonByLigne.get(ligneId) ?? []), ...(emballageByLigne.get(ligneId) ?? [])];
    if (saisies.some((entry) => entry.code === row.code || entry.code === "")) return false;
    if (ETAPES_DU_CODE.some((etape) => terminatedCodes.has(`${ligneId}::${row.code}::${etape}`))) return false;
    return choixDeLaLigne(ligneId, row.code).length === 0;
  };

  const gammeByArticleId = new Map(articles.map((article) => [article.id, article.gamme || ""]));
  const articleById = new Map(articles.map((article) => [article.id, article]));
  const distinctGammes = [...new Set(articles.map((article) => article.gamme).filter(Boolean))].sort(
    (a, b) => (a as string).localeCompare(b as string)
  ) as string[];
  const articleOptions = articles.map((article) => ({ id: article.id, label: article.nom_article }));

  // Conditionnement : changer la contenance d'une ligne (200 / 300 / 500 ml...) = passer a un autre produit fini du MEME vrac. Propose seulement
  // tant que rien n'a ete saisi sur la ligne (le serveur controle aussi : Besoin valide, matieres reservees...).
  const articlesParVrac = new Map<number, { id: number; label: string }[]>();
  for (const article of articles) {
    if (!article.vrac_article_id) continue;
    const liste = articlesParVrac.get(article.vrac_article_id) ?? [];
    liste.push({ id: article.id, label: article.nom_article });
    articlesParVrac.set(article.vrac_article_id, liste);
  }
  for (const liste of articlesParVrac.values()) liste.sort((a, b) => a.label.localeCompare(b.label, "fr", { numeric: true }));
  const peutChangerContenance = dash.entrer && peutEcrireConditionnement;
  const renderProduitConditionnement = (ligne: ProgrammeLigneRow, code: string) => {
    const texte = ligne.produit || "-";
    if (!peutChangerContenance || !ligne.article_id || !ligne.groupe_id) return texte;
    const vracId = articleById.get(ligne.article_id)?.vrac_article_id ?? null;
    const options = vracId ? articlesParVrac.get(vracId) ?? [] : [];
    if (options.length < 2) return texte;
    // Un lot deja commence (cartons ou emballage saisis) garde sa contenance ; les lots pas encore commences de la meme ligne peuvent changer
    // (ils passent sur une nouvelle ligne si d'autres lots de la ligne sont deja commences - le serveur controle aussi le Besoin valide).
    const lotsLigne = (ligne.numero_lot || "").split(",").map((lot) => lot.trim()).filter(Boolean);
    const commences = new Set([...(cartonByLigne.get(ligne.id) ?? []), ...(emballageByLigne.get(ligne.id) ?? [])].map((entry) => entry.code));
    if (commences.has("")) return texte;
    if (commences.has(code) || (lotsLigne.length === 0 && commences.size > 0)) return texte;
    return (
      <ChangerContenanceCell
        ligneId={ligne.id}
        produit={texte}
        articleId={ligne.article_id}
        options={options}
        code={code}
        lotsAutres={lotsLigne.filter((lot) => lot !== code)}
      />
    );
  };

  // "code" et "pd" n'ont pas de table dediee - ce sont des valeurs derivees
  // de numero_lot (eclate sur la virgule, comme plus bas pour codeRows) et
  // du PD associe a chaque code. On reutilise allLignes (deja recupere)
  // plutot que de refaire une requete, et on prend l'univers complet (pas
  // seulement les lignes deja filtrees) pour que le menu propose toutes les
  // valeurs possibles quel que soit le filtre actif.
  const allCodesAcrossLignes = allLignes.flatMap((ligne) =>
    (ligne.numero_lot || "").split(",").map((code) => code.trim()).filter(Boolean)
  );
  const distinctCodes = [...new Set(allCodesAcrossLignes)].sort((a, b) => a.localeCompare(b));
  const codeOptions = distinctCodes.map((code, index) => ({ id: index, label: code }));

  const distinctPdLabels = [
    ...new Set(
      allCodesAcrossLignes
        .map((code) => pdLabelByCode.get(code))
        .filter((label): label is string => Boolean(label))
    ),
  ].sort((a, b) => a.localeCompare(b));
  const pdOptions = distinctPdLabels.map((label, index) => ({ id: index, label }));

  // Terminer UN code (Fabrication/Conditionnement/Emballage) ne doit jamais
  // cacher les autres codes de la MEME ligne (bug corrige : c'etait avant un
  // seul flag partage sur toute la ligne) - le repli sur l'ancien flag
  // ligne.xxx_termine ne reste valide que pour une ligne qui n'a jamais eu
  // qu'un seul code (aucune ambiguite possible dans ce cas).
  function isCodeTerminated(
    ligneId: number,
    code: string,
    stage: CodeTermineStage,
    codeCount: number,
    legacyLigneFlag: boolean
  ): boolean {
    if (terminatedCodes.has(`${ligneId}::${code}::${stage}`)) return true;
    return codeCount <= 1 && legacyLigneFlag;
  }

  const hasFilters = Boolean(
    codeFilter || produitFilter || pdFilter || gammeFilter || dateDebutFilter || dateFinFilter
  );

  const enrichedLignes = allLignes
    .map((ligne) => ({ ...ligne, pdLabel: pdLabelsForNumeroLot(ligne.numero_lot, pdLabelByCode) }))
    .filter((ligne) => {
      // Le filtre "Code" est applique plus loin, sur le code affiche apres
      // eclatement - pas ici sur numero_lot brut, qui peut contenir
      // plusieurs codes combines pour un meme programme. Filtrer ici ferait
      // ressortir les 3 lots des qu'un seul matche, au lieu du seul lot
      // demande.
      // Le menu du filtre propose le NOM de l'article (ex "DSR PERFECT GLOW 30ML") alors qu'une ligne garde le nom ecrit le jour de
      // sa creation ("DSR PERFECT GLOW 30grs") : chercher dans les deux, sinon la ligne reste introuvable (375 lignes concernees).
      if (produitFilter) {
        const nomArticle = ligne.article_id ? articleById.get(ligne.article_id)?.nom_article : null;
        if (!matchesArticleSearch(ligne.produit, produitFilter) && !matchesArticleSearch(nomArticle, produitFilter)) return false;
      }
      if (pdFilter && !ligne.pdLabel.toLowerCase().includes(pdFilter)) return false;
      if (gammeFilter && gammeByArticleId.get(ligne.article_id ?? -1) !== gammeFilter) return false;
      if (dateDebutFilter && (!ligne.date_jour || ligne.date_jour < dateDebutFilter)) return false;
      if (dateFinFilter && (!ligne.date_jour || ligne.date_jour > dateFinFilter)) return false;
      return true;
    });

  // Fabrication/Conditionnement/Emballage : une ligne decoupee en plusieurs
  // lots (numero_lot = "AA1, AA2, AA3") donne un CODE PAR LOT, chacun avec
  // son propre avancement (voir computeProduitParCode) - chaque code avance
  // INDEPENDAMMENT des 2 autres a chaque etape (bug corrige : un Save sur un
  // seul code faisait auparavant progresser/passer a l'etape suivante les 3
  // codes a la fois, puisque tout partageait le meme rapport/journal cote
  // base). Fabrication suit desormais le meme decoupage que Conditionnement/
  // Emballage - avant, elle restait au niveau de la ligne entiere.
  const codeRows: CodeRow[] = [];

  for (const ligne of enrichedLignes) {
    if (ligne.programme_termine) continue;

    const rawCodes = (ligne.numero_lot || "").split(",").map((c) => c.trim()).filter(Boolean);
    const detail = ligne.numero_lot_detail ?? [];
    const hasDetail = rawCodes.length > 1 && detail.length === rawCodes.length;
    const codes = rawCodes.length > 0 ? rawCodes : [ligne.numero_lot || "-"];

    const vracPrevuByCode = new Map<string, number>();
    const cartonPrevuByCode = new Map<string, number>();
    // Une quantite jamais saisie (null) est differente d'une quantite
    // reellement a zero - les 2 sont sinon confondues par "?? 0" plus bas,
    // ce qui faisait disparaitre du Dashboard une ligne confirmee mais pas
    // encore quantifiee (bug reel signale, code "JBM0443": vrac_a_fabriquer
    // et qt_carton null, confirme_production=true, jamais visible nulle
    // part alors que /production/suivi/calendrier montre "-" pour la meme
    // situation sans jamais cacher la ligne).
    const vracPrevuIsNullByCode = new Map<string, boolean>();
    const cartonPrevuIsNullByCode = new Map<string, boolean>();
    if (hasDetail) {
      for (const entry of detail) {
        vracPrevuByCode.set(entry.code, Number(entry.qt_vrac ?? 0));
        cartonPrevuByCode.set(entry.code, Number(entry.qt_carton ?? 0));
        vracPrevuIsNullByCode.set(entry.code, entry.qt_vrac === null || entry.qt_vrac === undefined);
        cartonPrevuIsNullByCode.set(entry.code, entry.qt_carton === null || entry.qt_carton === undefined);
      }
    } else {
      for (const code of codes) {
        vracPrevuByCode.set(code, ligne.vrac_a_fabriquer ?? 0);
        cartonPrevuByCode.set(code, ligne.qt_carton ?? 0);
        vracPrevuIsNullByCode.set(code, ligne.vrac_a_fabriquer === null || ligne.vrac_a_fabriquer === undefined);
        cartonPrevuIsNullByCode.set(code, ligne.qt_carton === null || ligne.qt_carton === undefined);
      }
    }

    const vracEntriesForLigne = vracByLigne.get(ligne.id) ?? [];
    const cartonEntriesForLigne = cartonByLigne.get(ligne.id) ?? [];
    const emballageEntriesForLigne = emballageByLigne.get(ligne.id) ?? [];

    const vracProduitByCode = computeProduitParCode(
      vracEntriesForLigne,
      codes,
      (code) => vracPrevuByCode.get(code) ?? 0
    );

    const cartonProduitByCode = computeProduitParCode(
      cartonEntriesForLigne,
      codes,
      (code) => cartonPrevuByCode.get(code) ?? 0
    );

    const emballageProduitByCode = computeProduitParCode(
      emballageEntriesForLigne,
      codes,
      (code) => cartonProduitByCode.get(code) ?? 0
    );

    for (const code of codes) {
      const vracPrevu = vracPrevuByCode.get(code) ?? 0;
      const vracProduit = vracProduitByCode.get(code) ?? 0;
      const cartonPrevu = cartonPrevuByCode.get(code) ?? 0;
      const cartonProduit = cartonProduitByCode.get(code) ?? 0;
      const emballagePrevu = cartonProduit;
      const emballageProduit = emballageProduitByCode.get(code) ?? 0;

      // Fiche "+" Conditionnement / Emballage : ligne creee a la main (aucune quantite prevue) qui n'a AUCUNE entree Fabrication mais deja
      // des entrees Conditionnement ou Emballage. Une fiche "+" Emballage n'a rien a emballer ici (0 carton produit) ; une fiche "+"
      // Conditionnement a ses cartons deja saisis : ils sont a emballer directement. Dans les 2 cas, elle ne reste ni en Fabrication
      // ni en Conditionnement (ni dans les salles de pesage / conditionnement), ou elle apparaissait en "Quantite non definie".
      const ficheDirecteEmballage =
        (vracPrevuIsNullByCode.get(code) ?? false) &&
        (cartonPrevuIsNullByCode.get(code) ?? false) &&
        !vracEntriesForLigne.some((entry) => entry.code === code) &&
        (cartonEntriesForLigne.some((entry) => entry.code === code) ||
          emballageEntriesForLigne.some((entry) => entry.code === code));

      codeRows.push({
        ligne,
        pdLabel: pdLabelsForNumeroLot(code, pdLabelByCode),
        code,
        codeCount: codes.length,
        vracPrevu,
        vracPrevuIsNull: vracPrevuIsNullByCode.get(code) ?? false,
        vracProduit,
        vracRestant: vracPrevu - vracProduit,
        cartonPrevu,
        cartonPrevuIsNull: cartonPrevuIsNullByCode.get(code) ?? false,
        cartonProduit,
        cartonRestant: cartonPrevu - cartonProduit,
        emballagePrevu,
        emballageProduit,
        emballageRestant: emballagePrevu - emballageProduit,
        ficheDirecteEmballage,
      });
    }
  }

  // cartonPrevu/emballagePrevu (et vracPrevu, reparti depuis
  // numero_lot_detail) viennent d'une division qui tombe rarement sur un
  // nombre entier, alors que la quantite produite est toujours un nombre
  // entier de cartons (on ne fabrique jamais 0.08 carton) - une ligne
  // entierement realisee garde donc pour toujours un "restant" theorique
  // juste en dessous de 1 et ne disparaissait jamais du Dashboard. Moins
  // d'un carton restant = plus rien a faire concretement.
  // Filtre Code en Conditionnement / Emballage : le code de la ligne OU un des codes vrac choisis (le N Lot affiche).
  const codeConditionnementCorrespond = (row: CodeRow, filtre: string) =>
    row.code.toLowerCase().includes(filtre) ||
    choixDeLaLigne(row.ligne.id, row.code).some((choix) => choix.codeVrac.toLowerCase().includes(filtre));
  const vracRows = codeRows
    .filter(
      (row) =>
        !row.ficheDirecteEmballage &&
        !isCodeTerminated(row.ligne.id, row.code, "vrac", row.codeCount, row.ligne.vrac_termine) &&
        (row.vracRestant >= 1 ||
          row.vracPrevuIsNull ||
          lignesAvecReserveEnAttente.has(`${row.ligne.id}::${row.code}::vrac`))
    )
    .filter((row) => !codeFilter || row.code.toLowerCase().includes(codeFilter));
  const cartonRows = codeRows
    .filter(
      (row) =>
        !row.ficheDirecteEmballage &&
        !isCodeTerminated(row.ligne.id, row.code, "carton", row.codeCount, row.ligne.carton_termine) &&
        (row.cartonRestant >= 1 ||
          row.cartonPrevuIsNull ||
          lignesAvecReserveEnAttente.has(`${row.ligne.id}::${row.code}::carton`))
    )
    .filter((row) => !codeFilter || codeConditionnementCorrespond(row, codeFilter));
  const emballageRows = codeRows
    .filter(
      (row) =>
        !isCodeTerminated(row.ligne.id, row.code, "emballage", row.codeCount, row.ligne.emballage_termine) &&
        row.emballagePrevu > 0 &&
        row.emballageRestant >= 1
    )
    .filter((row) => !codeFilter || codeConditionnementCorrespond(row, codeFilter));

  const totalVracPrevu = vracRows.reduce((sum, row) => sum + row.vracPrevu, 0);
  const totalVracProduit = vracRows.reduce((sum, row) => sum + row.vracProduit, 0);
  const totalCartonPrevu = cartonRows.reduce((sum, row) => sum + row.cartonPrevu, 0);
  const totalCartonProduit = cartonRows.reduce((sum, row) => sum + row.cartonProduit, 0);

  // Salle de pesage / Salle de conditionnement : suivi INDEPENDANT de
  // Fabrication/Conditionnement (stage "pesage"/"salle_conditionnement",
  // jamais "vrac"/"carton" - sinon Valider ici ferait aussi disparaitre la
  // ligne de Fabrication/Conditionnement, qui ont leur propre "Fin
  // programme"). Construit directement depuis codeRows (pas vracRows/
  // cartonRows) pour ne pas heriter de leur propre filtre "vrac"/"carton".
  const pesageRows = codeRows
    .filter(
      (row) =>
        !row.ficheDirecteEmballage &&
        (row.vracPrevu > 0 || row.vracPrevuIsNull) &&
        !isCodeTerminated(row.ligne.id, row.code, "pesage", row.codeCount, false)
    )
    .filter((row) => !codeFilter || row.code.toLowerCase().includes(codeFilter))
    .map((row) => {
      const article = row.ligne.article_id ? articleById.get(row.ligne.article_id) : null;
      const vracArticleId = article?.vrac_article_id ?? null;
      const vracArticle = vracArticleId ? articleById.get(vracArticleId) : null;
      return {
        key: `${row.ligne.id}-${row.code}`,
        ligneId: row.ligne.id,
        date: row.ligne.date_jour,
        code: row.code,
        label: vracArticle?.nom_article || vracLabelFromName(row.ligne.produit) || "-",
        qt: row.vracPrevu,
        qtIsNull: row.vracPrevuIsNull,
        href: `/production/suivi/dashboard/besoin/${row.ligne.id}?code=${encodeURIComponent(row.code)}&stage=vrac&qt=${row.vracPrevu}`,
      };
    });

  const conditionnementRows = codeRows
    .filter(
      (row) =>
        !row.ficheDirecteEmballage &&
        (row.cartonPrevu > 0 || row.cartonPrevuIsNull) &&
        !isCodeTerminated(row.ligne.id, row.code, "salle_conditionnement", row.codeCount, false)
    )
    .filter((row) => !codeFilter || row.code.toLowerCase().includes(codeFilter))
    .map((row) => ({
      key: `${row.ligne.id}-${row.code}`,
      ligneId: row.ligne.id,
      date: row.ligne.date_jour,
      code: row.code,
      label: row.ligne.produit || "-",
      qt: row.cartonPrevu,
      qtIsNull: row.cartonPrevuIsNull,
      href: `/production/suivi/dashboard/besoin/${row.ligne.id}?code=${encodeURIComponent(row.code)}&stage=carton&qt=${row.cartonPrevu}`,
    }));

  const totalEmballagePrevu = emballageRows.reduce((sum, row) => sum + row.emballagePrevu, 0);
  const totalEmballageProduit = emballageRows.reduce((sum, row) => sum + row.emballageProduit, 0);
  // Total des cartons qui restent a emballer dans la colonne (la somme des "Reste n" de tous les codes affiches)
  const totalEmballageRestant = emballageRows.reduce((sum, row) => sum + Math.max(0, row.emballageRestant), 0);

  const toutAffiche = new Set(
    (params.tout || "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
  );
  function limiter<T>(rows: T[], cle: string, max: number): T[] {
    return toutAffiche.has(cle) ? rows : rows.slice(0, max);
  }
  // Garde les filtres actifs en ajoutant le tableau demande a "tout".
  function hrefVoirTout(cle: string) {
    const search = new URLSearchParams();
    if (params.pd) search.set("pd", params.pd);
    if (params.code) search.set("code", params.code);
    if (params.produit) search.set("produit", params.produit);
    if (params.gamme) search.set("gamme", params.gamme);
    if (params.date_debut) search.set("date_debut", params.date_debut);
    if (params.date_fin) search.set("date_fin", params.date_fin);
    search.set("tout", [...new Set([...toutAffiche, cle])].join(","));
    return `/production/suivi/dashboard?${search.toString()}`;
  }
  const vracRowsAffichees = limiter(vracRows, "vrac", LIMITE_TABLEAU);
  const cartonRowsAffichees = limiter(cartonRows, "carton", LIMITE_TABLEAU);
  const emballageRowsAffichees = limiter(emballageRows, "emballage", LIMITE_TABLEAU);
  const pesageRowsAffichees = limiter(pesageRows, "pesage", LIMITE_SALLE);
  const conditionnementRowsAffichees = limiter(conditionnementRows, "salle_cond", LIMITE_SALLE);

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

        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <form className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_1fr_auto_auto]">
            <SearchableFilterInput
              name="pd"
              defaultValue={params.pd || ""}
              options={pdOptions}
              placeholder="N programme (PD1, PD2...)"
            />
            <SearchableFilterInput
              name="code"
              defaultValue={params.code || ""}
              options={codeOptions}
              placeholder="Code"
            />
            <SearchableFilterInput
              name="produit"
              defaultValue={params.produit || ""}
              options={articleOptions}
              placeholder="Produit"
            />
            <select
              name="gamme"
              defaultValue={params.gamme || ""}
              className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
            >
              <option value="">Toutes les gammes</option>
              {distinctGammes.map((gamme) => (
                <option key={gamme} value={gamme}>
                  {gamme}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white"
            >
              Filtrer
            </button>
            {hasFilters ? (
              <Link
                href="/production/suivi/dashboard"
                className="rounded-2xl border border-slate-200 px-5 py-3 text-center text-sm font-semibold text-slate-700"
              >
                Effacer
              </Link>
            ) : null}

            <div className="flex flex-wrap items-end gap-4 sm:col-span-6">
              <SingleDayFilter
                defaultValue={dateDebutFilter && dateDebutFilter === dateFinFilter ? dateDebutFilter : ""}
              />
              <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Date programme depuis
                <input
                  type="date"
                  name="date_debut"
                  defaultValue={params.date_debut || ""}
                  className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-normal normal-case text-slate-900 outline-none"
                />
              </label>
              <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Date programme jusqu&apos;au
                <input
                  type="date"
                  name="date_fin"
                  defaultValue={params.date_fin || ""}
                  className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-normal normal-case text-slate-900 outline-none"
                />
              </label>
            </div>
          </form>
        </section>

        {nbColonnes > 0 ? (
        <section className={`grid gap-6 ${classeColonnes}`}>
          {dash.fabrication ? (
          <div className="rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-slate-900">Fabrication</h2>
                {dash.ajouterFiche ? (
                <Link
                  href="/production/suivi-production/fabrication/nouveau"
                  title="Nouvelle fiche Fabrication (sans programme dispatche)"
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-sky-100 text-base font-bold leading-none text-sky-700 hover:bg-sky-200"
                >
                  +
                </Link>
                ) : null}
              </div>
              <div className="flex items-center gap-3">
                <p className="text-xs text-slate-500">
                  {Math.round(totalVracProduit)} / {Math.round(totalVracPrevu)} produit
                </p>
                {isAdmin ? (
                  <Link
                    href="/production/suivi/dashboard/historique-fin-programme-fabrication"
                    className="text-xs font-semibold text-sky-700 underline"
                  >
                    Historique Fin programme
                  </Link>
                ) : null}
              </div>
            </div>
            <div className="max-h-[70vh] overflow-y-auto">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Date</th>
                    <th className="px-4 py-3 font-semibold">Chaine</th>
                    <th className="px-4 py-3 font-semibold">Vrac prevu</th>
                    <th className="px-4 py-3 font-semibold">Produit</th>
                    <th className="px-4 py-3 font-semibold">N Lot</th>
                    <th className="px-4 py-3 font-semibold">PD</th>
                    <th className="px-4 py-3 font-semibold">Restant</th>
                    <th className="px-4 py-3 font-semibold">Rapport</th>
                    <th className="px-4 py-3 font-semibold">Action</th>
                    {canDeleteLigne ? <th className="px-4 py-3 font-semibold">Suppr.</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {vracRows.length === 0 ? (
                    <tr>
                      <td colSpan={colSpanFabrication} className="px-4 py-6 text-center text-sm text-slate-500">
                        {hasFilters
                          ? "Aucun resultat pour ce filtre."
                          : "Rien en cours (tout est termine ou vide)."}
                      </td>
                    </tr>
                  ) : (
                    vracRowsAffichees.map((row) => (
                      <tr key={`${row.ligne.id}-${row.code}`} className="border-t border-slate-100">
                        <td className="px-4 py-3 text-slate-600">{formatDate(row.ligne.date_jour)}</td>
                        <td className="px-4 py-3 font-medium text-slate-900">
                          {row.ligne.zone} / {row.ligne.chaine}
                        </td>
                        <td className="px-4 py-3 text-slate-900">
                          {row.vracPrevuIsNull ? "-" : Math.round(row.vracPrevu)}
                          {isAdmin && row.ligne.groupe_id && row.code !== "-" ? (
                            <QuantiteVracCell key={`${row.ligne.id}-${row.code}`} ligneId={row.ligne.id} code={row.code} />
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          {vracLabelFromName(row.ligne.produit) || "-"}
                        </td>
                        <td className="px-4 py-3 text-slate-700">
                          {renderLotCode(row.ligne.id, row.code)}
                          {codeDivisible(row) ? (
                            <DiviserCodeCell
                              ligneId={row.ligne.id}
                              code={row.code}
                              vracPrevu={row.vracPrevu}
                              autresCodes={(row.ligne.numero_lot_detail ?? [])
                                .filter((lot) => lot.code !== row.code)
                                .map((lot) => ({ code: lot.code, vrac: Number(lot.qt_vrac ?? 0) }))}
                            />
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-slate-700">{row.pdLabel}</td>
                        <td className="px-4 py-3">
                          <RestantBadge restant={row.vracRestant} prevuIsNull={row.vracPrevuIsNull} />
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-start gap-2">
                            {dash.entrer ? (
                            <Link
                              href={`/production/suivi-production/fabrication/${row.ligne.id}?code=${encodeURIComponent(row.code)}`}
                              title={titreEntrer(row.ligne.id, row.code)}
                              className={classeEntrer(row.ligne.id, row.code)}
                            >
                              Entrer
                            </Link>
                            ) : null}
                            {dash.testLabo ? (
                            <div className="flex flex-col items-start gap-0.5">
                              <Link
                                href={`/production/suivi-production/fabrication/${row.ligne.id}/test-labo?code=${encodeURIComponent(row.code)}`}
                                className={`rounded-full px-3 py-1.5 text-xs font-semibold text-white ${
                                  testLaboDoneKeys.has(`${row.ligne.id}::${row.code}`)
                                    ? "bg-emerald-600"
                                    : "bg-violet-700"
                                }`}
                              >
                                Test labo
                              </Link>
                              {testLaboDoneKeys.get(`${row.ligne.id}::${row.code}`) ? (
                                <span className="text-[0.65rem] text-slate-500">
                                  {testLaboDoneKeys.get(`${row.ligne.id}::${row.code}`)}
                                </span>
                              ) : null}
                            </div>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          {dash.finProgramme ? (
                          <FinProgrammeButton ligneId={row.ligne.id} code={row.code} action={markVracTermineAction} />
                          ) : null}
                        </td>
                        {canDeleteLigne ? (
                          <td className="px-4 py-3">
                            <DeleteProgrammeLigneButton
                              ligneId={row.ligne.id}
                              produit={vracLabelFromName(row.ligne.produit) || row.ligne.produit || row.code}
                              code={row.code}
                              deleteAction={deleteProgrammeLigneDashboardAction}
                            />
                          </td>
                        ) : null}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <TronquePar affiche={vracRowsAffichees.length} total={vracRows.length} href={hrefVoirTout("vrac")} />
          </div>
          ) : null}

          {dash.conditionnement ? (
          <div className="rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-slate-900">Conditionnement</h2>
                {dash.ajouterFiche ? (
                <Link
                  href="/production/suivi-production/conditionnement/nouveau"
                  title="Nouvelle fiche Conditionnement (sans programme dispatche)"
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-sky-100 text-base font-bold leading-none text-sky-700 hover:bg-sky-200"
                >
                  +
                </Link>
                ) : null}
              </div>
              <div className="flex items-center gap-3">
                <p className="text-xs text-slate-500">
                  {Math.round(totalCartonProduit)} / {Math.round(totalCartonPrevu)} produit
                </p>
                {isAdmin ? (
                  <Link
                    href="/production/suivi/dashboard/historique-fin-programme"
                    className="text-xs font-semibold text-sky-700 underline"
                  >
                    Historique Fin programme
                  </Link>
                ) : null}
              </div>
            </div>
            <div className="max-h-[70vh] overflow-y-auto">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Date</th>
                    <th className="px-4 py-3 font-semibold">Chaine</th>
                    <th className="px-4 py-3 font-semibold">Produit</th>
                    <th className="px-4 py-3 font-semibold">N Lot</th>
                    <th className="px-4 py-3 font-semibold">PD</th>
                    <th className="px-4 py-3 font-semibold">Carton prevu</th>
                    <th className="px-4 py-3 font-semibold">Restant</th>
                    <th className="px-4 py-3 font-semibold">Rapport</th>
                    <th className="px-4 py-3 font-semibold">Action</th>
                    {canDeleteLigne ? <th className="px-4 py-3 font-semibold">Suppr.</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {cartonRows.length === 0 ? (
                    <tr>
                      <td colSpan={canDeleteLigne ? 10 : 9} className="px-4 py-6 text-center text-sm text-slate-500">
                        {hasFilters
                          ? "Aucun resultat pour ce filtre."
                          : "Rien en cours (tout est termine ou vide)."}
                      </td>
                    </tr>
                  ) : (
                    cartonRowsAffichees.map((row) => (
                      <tr key={`${row.ligne.id}-${row.code}`} className="border-t border-slate-100">
                        <td className="px-4 py-3 text-slate-600">{formatDate(row.ligne.date_jour)}</td>
                        <td className="px-4 py-3 font-medium text-slate-900">
                          {row.ligne.zone} / {row.ligne.chaine}
                        </td>
                        <td className="px-4 py-3 text-slate-600">{renderProduitConditionnement(row.ligne, row.code)}</td>
                        <td className="px-4 py-3 text-slate-700">
                          {renderCodeConditionnement(row.ligne, row.code)}
                        </td>
                        <td className="px-4 py-3 text-slate-700">{row.pdLabel}</td>
                        <td className="px-4 py-3 text-slate-900">
                          {row.cartonPrevuIsNull ? "-" : Math.round(row.cartonPrevu)}
                        </td>
                        <td className="px-4 py-3">
                          <RestantBadge restant={row.cartonRestant} prevuIsNull={row.cartonPrevuIsNull} />
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            {dash.entrer ? (
                            <Link
                              href={`/production/suivi-production/conditionnement/${row.ligne.id}?code=${encodeURIComponent(row.code)}`}
                              title={titreEntrerConditionnement(row.ligne, row.code)}
                              className={classeEntrerConditionnement(row.ligne, row.code)}
                            >
                              Entrer
                            </Link>
                            ) : null}
                            {dash.entrerParLigne ? (
                            <Link
                              href={`/production/suivi-production/conditionnement/${row.ligne.id}/par-ligne?code=${encodeURIComponent(row.code)}`}
                              title={titreEntrerConditionnement(row.ligne, row.code)}
                              className={classeParLigne(row.ligne, row.code)}
                            >
                              Par ligne
                            </Link>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          {dash.finProgramme ? (
                            !isAdmin &&
                            !dash.finProgrammeSansLimite &&
                            !peutDemander &&
                            !row.cartonPrevuIsNull &&
                            Math.abs(row.cartonRestant) > SEUIL_FIN_PROGRAMME_CARTONS ? (
                              <span
                                title={`Ecart de plus de ${SEUIL_FIN_PROGRAMME_CARTONS} cartons : seul Mayoub peut faire Fin programme`}
                                className="text-xs font-semibold text-slate-400"
                              >
                                Ecart &gt; {SEUIL_FIN_PROGRAMME_CARTONS} : Mayoub
                              </span>
                            ) : (
                              <FinProgrammeButton ligneId={row.ligne.id} code={row.code} action={markCartonTermineAction} />
                            )
                          ) : null}
                        </td>
                        {canDeleteLigne ? (
                          <td className="px-4 py-3">
                            <DeleteProgrammeLigneButton
                              ligneId={row.ligne.id}
                              produit={row.ligne.produit || row.code}
                              code={row.code}
                              deleteAction={deleteProgrammeLigneDashboardAction}
                            />
                          </td>
                        ) : null}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <TronquePar affiche={cartonRowsAffichees.length} total={cartonRows.length} href={hrefVoirTout("carton")} />
          </div>
          ) : null}

          {dash.emballage ? (
          <div className="rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-slate-900">Emballage</h2>
                {dash.ajouterFiche ? (
                <Link
                  href="/production/suivi-production/emballage/nouveau"
                  title="Nouvelle fiche Emballage (sans programme dispatche)"
                  className="flex h-6 w-6 items-center justify-center rounded-full bg-sky-100 text-base font-bold leading-none text-sky-700 hover:bg-sky-200"
                >
                  +
                </Link>
                ) : null}
              </div>
              <div className="flex flex-col items-end gap-1">
                <p className="text-right text-xs text-slate-500">
                  <span className="block text-sm font-bold text-slate-900">{Math.round(totalEmballageRestant)} cartons a emballer</span>
                  {Math.round(totalEmballageProduit)} / {Math.round(totalEmballagePrevu)} produit
                </p>
                {isAdmin ? (
                  <Link
                    href="/production/suivi/dashboard/historique-fin-programme-emballage"
                    className="text-xs font-semibold text-sky-700 underline"
                  >
                    Historique Fin programme
                  </Link>
                ) : null}
              </div>
            </div>
            <div className="max-h-[70vh] overflow-y-auto">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Date</th>
                    <th className="px-4 py-3 font-semibold">Produit</th>
                    <th className="px-4 py-3 font-semibold">Code</th>
                    <th className="px-4 py-3 font-semibold">Qt</th>
                    <th className="px-4 py-3 font-semibold">Rapport</th>
                    <th className="px-4 py-3 font-semibold">Action</th>
                    {isAdmin ? <th className="px-4 py-3 font-semibold">Suppr.</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {emballageRows.length === 0 ? (
                    <tr>
                      <td colSpan={isAdmin ? 7 : 6} className="px-4 py-6 text-center text-sm text-slate-500">
                        {hasFilters
                          ? "Aucun resultat pour ce filtre."
                          : "Rien a emballer pour le moment."}
                      </td>
                    </tr>
                  ) : (
                    emballageRowsAffichees.map((row) => (
                      <tr key={`${row.ligne.id}-${row.code}`} className="border-t border-slate-100">
                        <td className="px-4 py-3 text-slate-600">{formatDate(row.ligne.date_jour)}</td>
                        <td className="px-4 py-3 text-slate-600">{row.ligne.produit || "-"}</td>
                        <td className="px-4 py-3 text-slate-700">
                          {renderCodeEmballage(row.ligne, row.code)}
                        </td>
                        <td className="px-4 py-3">
                          <RestantBadge restant={row.emballageRestant} />
                        </td>
                        <td className="px-4 py-3">
                          {dash.entrer ? (
                          <Link
                            href={`/production/suivi-production/emballage/${row.ligne.id}?code=${encodeURIComponent(row.code)}`}
                            className="rounded-full bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white"
                          >
                            Entrer
                          </Link>
                          ) : null}
                        </td>
                        <td className="px-4 py-3">
                          {dash.finProgramme ? (
                          <FinProgrammeButton ligneId={row.ligne.id} code={row.code} action={markEmballageTermineAction} />
                          ) : null}
                        </td>
                        {/* La SEULE poubelle de la colonne Emballage : le code revient au Conditionnement (les cartons deja emballes, la Fabrication
                            et le Test labo restent). Reservee aux admins (ayoub, mayoub). */}
                        {isAdmin ? (
                          <td className="px-4 py-3">
                            <form action={deleteCodeProgressAction}>
                              <input type="hidden" name="ligne_id" value={row.ligne.id} />
                              <input type="hidden" name="code" value={row.code} />
                              <DeleteIconButton
                                label={`Renvoyer ${row.code} au Conditionnement`}
                                confirmMessage={
                                  Math.round(row.emballageProduit) > 0
                                    ? `Renvoyer au Conditionnement les ${Math.round(row.emballageRestant)} cartons de ${row.code} pas encore emballes ? Les ${Math.round(row.emballageProduit)} cartons deja emballes restent. La Fabrication et le Test labo ne sont pas touches.`
                                    : `Renvoyer au Conditionnement les ${Math.round(row.emballageRestant)} cartons de ${row.code} ? Leur saisie de Conditionnement est effacee. La Fabrication et le Test labo ne sont pas touches.`
                                }
                              />
                            </form>
                          </td>
                        ) : null}
                      </tr>
                    ))
                  )}
                </tbody>
                {emballageRows.length > 0 ? (
                  <tfoot className="sticky bottom-0 bg-slate-50 text-slate-900">
                    <tr className="border-t border-slate-200 font-bold">
                      <td colSpan={3} className="px-4 py-3">
                        Total ({emballageRows.length} codes)
                      </td>
                      <td className="px-4 py-3">{Math.round(totalEmballageRestant)} cartons</td>
                      <td colSpan={isAdmin ? 3 : 2}></td>
                    </tr>
                  </tfoot>
                ) : null}
              </table>
            </div>
            <TronquePar affiche={emballageRowsAffichees.length} total={emballageRows.length} href={hrefVoirTout("emballage")} />
          </div>
          ) : null}
        </section>
        ) : null}

        {dash.sallePesage || dash.salleConditionnement ? (
          <section className="grid gap-6 xl:grid-cols-2">
            {dash.sallePesage ? (
            <div className="rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
              <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                <h2 className="text-lg font-bold text-slate-900">Salle de pesage</h2>
                <div className="flex items-center gap-3">
                  <p className="text-xs text-slate-500">Clique un article pour ouvrir sa formule MP</p>
                  <Link
                    href="/production/suivi/dashboard/validations/pesage"
                    className="text-xs font-semibold text-sky-700 underline"
                  >
                    Historique
                  </Link>
                </div>
              </div>
              <div className="max-h-[50vh] overflow-y-auto">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Date</th>
                      <th className="px-4 py-3 font-semibold">Article</th>
                      <th className="px-4 py-3 font-semibold">N lot</th>
                      <th className="px-4 py-3 font-semibold">Qt vrac</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pesageRows.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-6 text-center text-sm text-slate-500">
                          Rien en cours.
                        </td>
                      </tr>
                    ) : (
                      pesageRowsAffichees.map((row) => (
                        <tr key={row.key} className="border-t border-slate-100">
                          <td className="px-4 py-3 text-slate-600">{formatDate(row.date)}</td>
                          <td className="px-4 py-3">
                            <Link href={row.href} className="font-medium text-sky-700 underline">
                              {row.label}
                            </Link>
                          </td>
                          <td className="px-4 py-3 text-slate-700">
                            {renderLotCode(row.ligneId, row.code)}
                          </td>
                          <td className="px-4 py-3 text-slate-900">
                            {row.qtIsNull ? "-" : Math.round(row.qt)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <TronquePar affiche={pesageRowsAffichees.length} total={pesageRows.length} href={hrefVoirTout("pesage")} />
            </div>
            ) : null}

            {dash.salleConditionnement ? (
            <div className="rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
              <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                <h2 className="text-lg font-bold text-slate-900">Salle de conditionnement</h2>
                <div className="flex items-center gap-3">
                  <p className="text-xs text-slate-500">Clique un article pour ouvrir sa formule</p>
                  <Link
                    href="/production/suivi/dashboard/validations/conditionnement"
                    className="text-xs font-semibold text-sky-700 underline"
                  >
                    Historique
                  </Link>
                </div>
              </div>
              <div className="max-h-[50vh] overflow-y-auto">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Date</th>
                      <th className="px-4 py-3 font-semibold">Article</th>
                      <th className="px-4 py-3 font-semibold">N lot</th>
                      <th className="px-4 py-3 font-semibold">Qt conditionnement</th>
                    </tr>
                  </thead>
                  <tbody>
                    {conditionnementRows.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-6 text-center text-sm text-slate-500">
                          Rien en cours.
                        </td>
                      </tr>
                    ) : (
                      conditionnementRowsAffichees.map((row) => (
                        <tr key={row.key} className="border-t border-slate-100">
                          <td className="px-4 py-3 text-slate-600">{formatDate(row.date)}</td>
                          <td className="px-4 py-3">
                            <Link href={row.href} className="font-medium text-sky-700 underline">
                              {row.label}
                            </Link>
                          </td>
                          <td className="px-4 py-3 text-slate-700">
                            {renderLotCode(row.ligneId, row.code)}
                          </td>
                          <td className="px-4 py-3 text-slate-900">
                            {row.qtIsNull ? "-" : Math.round(row.qt)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <TronquePar affiche={conditionnementRowsAffichees.length} total={conditionnementRows.length} href={hrefVoirTout("salle_cond")} />
            </div>
            ) : null}
          </section>
        ) : null}
      </div>
    </main>
  );
}
