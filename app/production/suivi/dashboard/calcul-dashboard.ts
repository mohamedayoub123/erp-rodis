// Tableau de bord : les lignes de chaque colonne et leurs totaux (calculs seuls, aucune lecture).
import { vracLabelFromName } from "@/lib/gamme-families";
import { matchesArticleSearch } from "@/lib/article-search";
import { cleChoix, type ChoixCodeVrac } from "@/lib/conditionnement-codes-vrac";
import type { RepartitionEmballage } from "@/lib/emballage-par-code-vrac";
import { computeProduitParCode, pdLabelsForNumeroLot } from "../calcul";
import type { ProgrammeLigneRow } from "../data";
import type { ArticleOption, CodeTermineStage, DashboardData } from "./dashboard-data";

export type CodeRow = {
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

// Colonne Emballage : une ligne avec plusieurs codes vrac choisis est montree code par code (lib/emballage-par-code-vrac.ts)
export type VracDeLigne = {
  choixId: number;
  codeVrac: string;
  // les autres codes vrac de la meme ligne, et leurs cartons pas encore emballes
  autres: { codeVrac: string; restant: number }[];
  // total du code programme, tous codes vrac reunis
  totalEmballe: number;
  totalRestant: number;
};
export type LigneEmballage = CodeRow & { vrac?: VracDeLigne };

function separerParCodeVrac(row: CodeRow, repartition: RepartitionEmballage | undefined): LigneEmballage[] {
  if (!repartition || repartition.parts.length < 2) return [row];
  return repartition.parts.map((part) => ({
    ...row,
    emballagePrevu: part.cartons,
    emballageProduit: part.emballe,
    emballageRestant: part.cartons - part.emballe,
    vrac: {
      choixId: part.choixId,
      codeVrac: part.codeVrac,
      autres: repartition.parts.filter((p) => p !== part).map((p) => ({ codeVrac: p.codeVrac, restant: p.cartons - p.emballe })),
      totalEmballe: row.emballageProduit,
      totalRestant: row.emballageRestant,
    },
  }));
}

export type ParametresDashboard = {
  code?: string;
  produit?: string;
  pd?: string;
  gamme?: string;
  date_debut?: string;
  date_fin?: string;
  avertissement?: string;
  tout?: string;
};

const LIMITE_TABLEAU = 60;
const LIMITE_SALLE = 30;

export function lireFiltres(params: ParametresDashboard) {
  const codeFilter = (params.code || "").trim().toLowerCase();
  const produitFilter = (params.produit || "").trim().toLowerCase();
  const pdFilter = (params.pd || "").trim().toLowerCase();
  const gammeFilter = (params.gamme || "").trim();
  const dateDebutFilter = (params.date_debut || "").trim();
  const dateFinFilter = (params.date_fin || "").trim();
  const hasFilters = Boolean(
    codeFilter || produitFilter || pdFilter || gammeFilter || dateDebutFilter || dateFinFilter
  );
  return { codeFilter, produitFilter, pdFilter, gammeFilter, dateDebutFilter, dateFinFilter, hasFilters };
}

export type Filtres = ReturnType<typeof lireFiltres>;

// Les valeurs proposees par les menus des filtres
export function optionsDesFiltres({ lignes: allLignes, articles, pdLabelByCode }: DashboardData) {
  const distinctGammes = [...new Set(articles.map((article) => article.gamme).filter(Boolean))].sort(
    (a, b) => (a as string).localeCompare(b as string)
  ) as string[];
  const articleOptions = articles.map((article) => ({ id: article.id, label: article.nom_article }));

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

  return { distinctGammes, articleOptions, codeOptions, pdOptions };
}

// Les colonnes du tableau de bord et les deux salles, filtres appliques
export function construireColonnes(
  data: DashboardData,
  filtres: Filtres,
  choixDeLaLigne: (ligneId: number, code: string) => ChoixCodeVrac[],
  articleById: Map<number, ArticleOption>,
  repartitionsEmballage: Map<string, RepartitionEmballage> = new Map()
) {
  const {
    lignes: allLignes,
    cartonByLigne,
    vracByLigne,
    emballageByLigne,
    terminatedCodes,
    lignesAvecReserveEnAttente,
    pdLabelByCode,
    articles,
  } = data;
  const { codeFilter, produitFilter, pdFilter, gammeFilter, dateDebutFilter, dateFinFilter } = filtres;
  const gammeByArticleId = new Map(articles.map((article) => [article.id, article.gamme || ""]));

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
  // Ligne separee par code vrac : le filtre Code vise le code vrac (le code programme seulement si aucun autre code vrac ne correspond)
  const codeEmballageCorrespond = (row: LigneEmballage, filtre: string) =>
    row.vrac
      ? row.vrac.codeVrac.toLowerCase().includes(filtre) ||
        (row.code.toLowerCase().includes(filtre) && !row.vrac.autres.some((autre) => autre.codeVrac.toLowerCase().includes(filtre)))
      : codeConditionnementCorrespond(row, filtre);
  const emballageRows = codeRows
    .filter((row) => !isCodeTerminated(row.ligne.id, row.code, "emballage", row.codeCount, row.ligne.emballage_termine))
    .flatMap((row) => separerParCodeVrac(row, repartitionsEmballage.get(cleChoix(row.ligne.id, row.code))))
    .filter((row) => row.emballagePrevu > 0 && row.emballageRestant >= 1)
    .filter((row) => !codeFilter || codeEmballageCorrespond(row, codeFilter));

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

  return {
    vracRows,
    cartonRows,
    emballageRows,
    pesageRows,
    conditionnementRows,
    totalVracPrevu,
    totalVracProduit,
    totalCartonPrevu,
    totalCartonProduit,
    totalEmballagePrevu,
    totalEmballageProduit,
    totalEmballageRestant,
  };
}

export type Colonnes = ReturnType<typeof construireColonnes>;
export type LigneSalle = Colonnes["pesageRows"][number] | Colonnes["conditionnementRows"][number];

// Chaque tableau n'affiche que les lignes les plus recentes, sauf si "Voir tout" a ete demande
export function limiterTableaux(params: ParametresDashboard, colonnes: Colonnes) {
  const { vracRows, cartonRows, emballageRows, pesageRows, conditionnementRows } = colonnes;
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
  return {
    hrefVoirTout,
    vracRowsAffichees,
    cartonRowsAffichees,
    emballageRowsAffichees,
    pesageRowsAffichees,
    conditionnementRowsAffichees,
  };
}
