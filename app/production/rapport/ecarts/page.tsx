import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { DeleteProgrammeLigneButton } from "../../suivi/dashboard/delete-programme-ligne-button";
import { SearchableFilterInput } from "@/app/_components/searchable-filter-input";
import { matchesArticleSearch } from "@/lib/article-search";
import { canDeletePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import {
  buildPdLabelByCode,
  computeProduitParCode,
  fetchAllCartonEntries,
  fetchAllCodeTermineRows,
  fetchAllEmballageEntries,
  fetchAllProgrammeLignes,
  fetchAllVracEntries,
  formatDate,
  formatQty,
  groupCartonEntriesByLigne,
  pdLabelsForNumeroLot,
  splitLigneIntoDisplayRows,
  type ProgrammeLigneRow,
} from "../../suivi/data";
import { deleteProgrammeLigneRapportAction } from "./actions";

type Statut = "Termine" | "Termine Manuel" | "En cours" | "Pas commence";

// Statut par etape (Fabrication/Conditionnement/Emballage) - le statut
// combine existant ("Statut") ne dit pas LAQUELLE des 3 etapes bloque
// quand la ligne est "En cours". "naturel" (quantite reellement atteinte)
// est prioritaire sur "manuel" (bouton "Fin programme") : si la quantite a
// fini par suivre, la ligne serait de toute facon sortie du Dashboard
// toute seule - "Termine Manuel" ne doit apparaitre QUE quand le bouton
// est ce qui ferme la ligne, pas la quantite.
function stageStatut(manuel: boolean, naturel: boolean, started: boolean): Statut {
  if (naturel) return "Termine";
  if (manuel) return "Termine Manuel";
  return started ? "En cours" : "Pas commence";
}

function StatutBadge({ statut }: { statut: Statut }) {
  const className =
    statut === "Termine"
      ? "bg-emerald-100 text-emerald-800"
      : statut === "Termine Manuel"
        ? "bg-violet-100 text-violet-800"
        : statut === "En cours"
          ? "bg-amber-100 text-amber-800"
          : "bg-slate-100 text-slate-600";

  return (
    <span className={`rounded-full px-3 py-1 text-xs font-semibold ${className}`}>{statut}</span>
  );
}

function DiffCell({ value, whole }: { value: number; whole?: boolean }) {
  const rounded = whole ? Math.round(value) : formatQty(value);
  const className =
    rounded > 0
      ? "font-semibold text-amber-700"
      : rounded < 0
        ? "font-semibold text-sky-700"
        : "text-emerald-700";

  return <td className={`px-4 py-3 ${className}`}>{rounded}</td>;
}

const DEFAULT_PAGE_SIZE = 200;
const PAGE_SIZE_OPTIONS = [200, 500, 1000] as const;
const STATUT_OPTIONS: Statut[] = ["Termine", "Termine Manuel", "En cours", "Pas commence"];

type SearchParams = Promise<{
  code?: string;
  pd?: string;
  produit?: string;
  page?: string;
  taille?: string;
  statut?: string | string[];
  date_debut?: string;
  date_fin?: string;
}>;

export default async function RapportEcartsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  noStore();
  const params = await searchParams;
  const currentUser = await getCurrentStockUser();
  const canDelete = await canDeletePageUser(currentUser, "productionRapportEcarts");
  const codeFilter = (params.code || "").trim().toLowerCase();
  const pdFilter = (params.pd || "").trim().toLowerCase();
  const produitFilter = (params.produit || "").trim().toLowerCase();
  const statutParam = Array.isArray(params.statut) ? params.statut : params.statut ? [params.statut] : [];
  const statutFilter = new Set(statutParam.filter((s): s is Statut => STATUT_OPTIONS.includes(s as Statut)));
  const dateDebutFilter = (params.date_debut || "").trim();
  const dateFinFilter = (params.date_fin || "").trim();
  const hasSearchFilters = Boolean(codeFilter || pdFilter || produitFilter || dateDebutFilter || dateFinFilter);
  const hasFilters = hasSearchFilters || statutFilter.size > 0;
  const currentPage = Math.max(1, Number(params.page || "1") || 1);
  const pageSizeChoice: number | "tout" =
    params.taille === "tout"
      ? "tout"
      : PAGE_SIZE_OPTIONS.includes(Number(params.taille) as (typeof PAGE_SIZE_OPTIONS)[number])
        ? Number(params.taille)
        : DEFAULT_PAGE_SIZE;

  // Sans recherche, on se limite aux 3 derniers mois par defaut - une
  // recherche par code/PD/date repasse sans borne pour retrouver du vieux
  // (un filtre par date ne se contente pas de resserrer cette fenetre : une
  // ligne partage parfois un code avec une autre ligne plus ancienne, il
  // faut donc TOUJOURS repartir de l'historique complet pour que la
  // repartition entre lignes reste juste, puis filtrer par date seulement
  // a l'affichage, plus bas). Le filtre Statut ne change pas cette fenetre
  // (c'est un filtre d'affichage, pas une recherche de vieux code).
  const threeMonthsAgo = new Date();
  threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);
  const sinceDate = hasSearchFilters ? undefined : threeMonthsAgo.toISOString().slice(0, 10);

  const [{ rows: lignes }, vracEntries, cartonEntries, emballageEntries, pdLabelByCode] =
    await Promise.all([
      fetchAllProgrammeLignes({ sinceDate }),
      fetchAllVracEntries(),
      fetchAllCartonEntries(),
      fetchAllEmballageEntries(),
      buildPdLabelByCode(),
    ]);

  // Le bouton "Terminer" du Dashboard enregistre desormais la fin PAR CODE
  // dans production_code_termine (voir markVracTermineAction), plus au
  // niveau de toute la ligne - sans ce check, un code termine sur le
  // Dashboard restait affiche "En cours" ici (ligne.vrac_termine ne bouge
  // jamais pour une fin par code), pendant que les autres codes de la meme
  // ligne restaient - a raison - non termines.
  const codeTermineRows = await fetchAllCodeTermineRows(lignes.map((ligne) => ligne.id));
  const terminatedCodes = new Set(
    codeTermineRows.map((row) => `${row.programme_ligne_id}::${row.code}::${row.stage}`)
  );

  function sumEntries(entries: { quantite: number }[]) {
    return entries.reduce((sum, entry) => sum + Number(entry.quantite), 0);
  }

  const vracByLigne = groupCartonEntriesByLigne(vracEntries);
  const cartonByLigne = groupCartonEntriesByLigne(cartonEntries);
  const emballageByLigne = groupCartonEntriesByLigne(emballageEntries);

  // Les codes (lots) d'une ligne, dans le meme ordre/texte que
  // splitLigneIntoDisplayRows (reutilise directement pour ne jamais
  // diverger sur le libelle exact d'un code).
  function ligneOwnCodes(ligne: ProgrammeLigneRow): string[] {
    return splitLigneIntoDisplayRows(ligne, "qt_vrac", 0).map((split) => split.displayCode);
  }

  // Deux lignes (2 produits differents) peuvent partager UN MEME code quand
  // le Dispatcher a regroupe leurs vracs dans un seul lot (petites qtes) -
  // union-find pour regrouper les lignes qui partagent au moins un code.
  function buildLigneRoots(rows: ProgrammeLigneRow[]): Map<number, number> {
    const parent = new Map<number, number>();
    const find = (x: number): number => {
      let root = x;
      while (parent.get(root) !== root) root = parent.get(root)!;
      let cur = x;
      while (parent.get(cur) !== root) {
        const next = parent.get(cur)!;
        parent.set(cur, root);
        cur = next;
      }
      return root;
    };
    const union = (a: number, b: number) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
    };

    for (const ligne of rows) parent.set(ligne.id, ligne.id);

    const ligneIdsByCode = new Map<string, number[]>();
    for (const ligne of rows) {
      for (const code of ligneOwnCodes(ligne)) {
        const list = ligneIdsByCode.get(code) ?? [];
        list.push(ligne.id);
        ligneIdsByCode.set(code, list);
      }
    }
    for (const ids of ligneIdsByCode.values()) {
      for (let i = 1; i < ids.length; i++) union(ids[0], ids[i]);
    }

    const rootOf = new Map<number, number>();
    for (const ligne of rows) rootOf.set(ligne.id, find(ligne.id));
    return rootOf;
  }

  // Repartit un total (pool reel fabrique) entre plusieurs "besoins" dans
  // l'ordre donne : chacun recoit d'abord de quoi couvrir son propre
  // besoin, le dernier de la liste recupere tout le reste (le surplus
  // reste visible au lieu d'etre perdu ou attribue au hasard).
  function cascadeFamily(tuples: { key: string; demande: number }[], totalPool: number): Map<string, number> {
    const result = new Map<string, number>();
    let remaining = totalPool;
    tuples.forEach((tuple, index) => {
      const isLast = index === tuples.length - 1;
      const amount = isLast ? Math.max(0, remaining) : Math.min(Math.max(0, remaining), Math.max(0, tuple.demande));
      result.set(tuple.key, amount);
      remaining -= amount;
    });
    return result;
  }

  // Cascade UNIQUEMENT la part du pool pas deja attribuee directement par
  // computeProduitParCode (entrees qui portent deja le bon
  // programme_ligne_id + code) - le reste (entrees historiques en code
  // partage "") continue de se repartir par demande. Meme fonction que
  // Rapport Balance Matiere, pour ne pas raconter 2 histoires differentes sur
  // le meme code.
  function residualCascade(
    tuples: { key: string; demande: number; dejaAttribue: number }[],
    totalPool: number
  ): Map<string, number> {
    const dejaAttribueTotal = tuples.reduce((sum, t) => sum + t.dejaAttribue, 0);
    const residualPool = Math.max(0, totalPool - dejaAttribueTotal);
    const residualByTuple = cascadeFamily(
      tuples.map((t) => ({ key: t.key, demande: Math.max(0, t.demande - t.dejaAttribue) })),
      residualPool
    );
    const result = new Map<string, number>();
    for (const t of tuples) {
      result.set(t.key, t.dejaAttribue + (residualByTuple.get(t.key) ?? 0));
    }
    return result;
  }

  type CodeRowBase = {
    ligne: ProgrammeLigneRow;
    code: string;
    vracDemande: number;
    vracFabrique: number;
    cartonDemande: number;
    cartonFabrique: number;
    cartonEmballe: number;
  };

  const lignesWithLot = lignes.filter((ligne) => ligne.numero_lot);
  const lignesById = new Map(lignesWithLot.map((ligne) => [ligne.id, ligne]));

  // Etape 1 : decoupage par code AU SEIN de chaque ligne. La demande par code
  // vient du split fige (numero_lot_detail). Pour une ligne a PLUSIEURS codes,
  // le FABRIQUE reel (vrac, carton) et l'emballage viennent de
  // computeProduitParCode : somme directe des entrees qui portent deja le bon
  // code - c'est ce que montre Suivi production. Avant, le fabrique venait du
  // meme split "demande - restant" que la demande, ce qui le PLAFONNAIT a la
  // demande du code (AB1575 : 2300 affiche au lieu de 2409,8 saisi en vrac, 229
  // au lieu de 236,44 en carton). Repli sur l'ancienne repartition en cascade
  // seulement pour les entrees historiques encore en code partage "". Une
  // ligne a un seul code garde son calcul d'avant (total de ses entrees).
  const baseRowsByKey = new Map<string, CodeRowBase>();
  for (const ligne of lignesWithLot) {
    const vracEntriesForLigne = (vracByLigne.get(ligne.id) ?? []) as { code: string; quantite: number }[];
    const cartonEntriesForLigne = (cartonByLigne.get(ligne.id) ?? []) as { code: string; quantite: number }[];
    const emballageEntriesForLigne = (emballageByLigne.get(ligne.id) ?? []) as { code: string; quantite: number }[];

    const totalVracFabrique = sumEntries(vracEntriesForLigne);
    const totalCartonFabrique = sumEntries(cartonEntriesForLigne);

    const vracSplits = splitLigneIntoDisplayRows(ligne, "qt_vrac", totalVracFabrique);
    const cartonSplits = splitLigneIntoDisplayRows(ligne, "qt_carton", totalCartonFabrique);

    const codes = vracSplits.map((split) => split.displayCode);
    const plusieursCodes = vracSplits.some((split) => split.displayQuantite !== null);
    const vracDemandeByCode = new Map(
      vracSplits.map((split) => [split.displayCode, split.displayQuantite ?? ligne.vrac_a_fabriquer ?? 0])
    );
    const cartonDemandeByCode = new Map(
      cartonSplits.map((split) => [split.displayCode, split.displayQuantite ?? ligne.qt_carton ?? 0])
    );
    const vracFabriqueByCode = plusieursCodes
      ? computeProduitParCode(vracEntriesForLigne, codes, (code) => vracDemandeByCode.get(code) ?? 0)
      : null;
    const cartonFabriqueByCode = plusieursCodes
      ? computeProduitParCode(cartonEntriesForLigne, codes, (code) => cartonDemandeByCode.get(code) ?? 0)
      : null;

    const emballageProduitByCode = computeProduitParCode(
      emballageEntriesForLigne,
      codes,
      (code) => cartonFabriqueByCode?.get(code) ?? 0
    );

    for (const vracSplit of vracSplits) {
      const code = vracSplit.displayCode;
      const vracDemande = vracDemandeByCode.get(code) ?? 0;
      const vracFabrique = vracFabriqueByCode ? (vracFabriqueByCode.get(code) ?? 0) : totalVracFabrique;
      const cartonDemande = cartonDemandeByCode.get(code) ?? 0;
      const cartonFabrique = cartonFabriqueByCode ? (cartonFabriqueByCode.get(code) ?? 0) : totalCartonFabrique;
      const cartonEmballe = emballageProduitByCode.get(code) ?? 0;

      baseRowsByKey.set(`${ligne.id}::${code}`, {
        ligne,
        code,
        vracDemande,
        vracFabrique,
        cartonDemande,
        cartonFabrique,
        cartonEmballe,
      });
    }
  }

  // Un code (d'un produit) peut etre sur plusieurs lignes de programme : une ligne CONFIRMEE (Ravitailleur par ligne) et son ancien BROUILLON
  // (programme saisi mais jamais confirme, sans aucune saisie de production), qui reste a cote avec les memes quantites demandees. Le brouillon
  // n'est pas une 2e demande : l'additionner doublait la demande (AAFDIC0073 : 184 cartons et 1700 kg de vrac au lieu de 92 et 850). Quand le
  // code a au moins une vraie ligne, ses brouillons sont ignores (ni additionnes, ni pris dans la repartition de l'etape 2) ; un code qui n'a
  // QUE des brouillons les garde comme avant.
  const cleGroupeDe = (ligne: ProgrammeLigneRow, code: string) =>
    `${code}::${ligne.article_id ?? `produit:${(ligne.produit || "").trim().toLowerCase()}`}`;
  const estBrouillon = (ligne: ProgrammeLigneRow) =>
    ligne.confirme_production !== true &&
    !ligne.programme_termine &&
    (vracByLigne.get(ligne.id)?.length ?? 0) === 0 &&
    (cartonByLigne.get(ligne.id)?.length ?? 0) === 0 &&
    (emballageByLigne.get(ligne.id)?.length ?? 0) === 0;
  const brouillonsIgnores = new Set<string>();
  {
    const tuplesParGroupe = new Map<string, { cle: string; brouillon: boolean }[]>();
    for (const ligne of lignesWithLot) {
      const brouillon = estBrouillon(ligne);
      for (const code of ligneOwnCodes(ligne)) {
        const cle = `${ligne.id}::${code}`;
        if (!baseRowsByKey.has(cle)) continue;
        const cleGroupe = cleGroupeDe(ligne, code);
        const liste = tuplesParGroupe.get(cleGroupe) ?? [];
        liste.push({ cle, brouillon });
        tuplesParGroupe.set(cleGroupe, liste);
      }
    }
    for (const tuples of tuplesParGroupe.values()) {
      if (!tuples.some((tuple) => !tuple.brouillon)) continue;
      for (const tuple of tuples) if (tuple.brouillon) brouillonsIgnores.add(tuple.cle);
    }
  }

  // Etape 2 : les lignes (produits differents) qui partagent un meme code
  // (lot regroupe par le Dispatcher) doivent se repartir la production de
  // CE code - sinon un produit affiche tout le fabrique en surplus pendant
  // que l'autre n'en voit rien. Remplace le resultat de l'etape 1
  // uniquement pour les lignes concernees (les autres restent inchangees).
  const rootOf = buildLigneRoots(lignesWithLot);
  const familyByRoot = new Map<number, number[]>();
  for (const ligne of lignesWithLot) {
    const root = rootOf.get(ligne.id)!;
    const list = familyByRoot.get(root) ?? [];
    list.push(ligne.id);
    familyByRoot.set(root, list);
  }

  for (const ligneIds of familyByRoot.values()) {
    if (ligneIds.length <= 1) continue;
    const orderedIds = [...ligneIds].sort((a, b) => a - b);

    const tupleKeys = orderedIds
      .flatMap((ligneId) => ligneOwnCodes(lignesById.get(ligneId)!).map((code) => `${ligneId}::${code}`))
      .filter((key) => !brouillonsIgnores.has(key));

    const familyVracPool = orderedIds.reduce(
      (sum, id) => sum + sumEntries((vracByLigne.get(id) ?? []) as { quantite: number }[]),
      0
    );
    const familyCartonPool = orderedIds.reduce(
      (sum, id) => sum + sumEntries((cartonByLigne.get(id) ?? []) as { quantite: number }[]),
      0
    );
    const familyEmballagePool = orderedIds.reduce(
      (sum, id) => sum + sumEntries((emballageByLigne.get(id) ?? []) as { quantite: number }[]),
      0
    );

    // On ne repartit que ce qui n'est pas deja attribue directement a un
    // code par l'etape 1 (meme regle que Rapport Balance Matiere) - sinon une
    // ligne sans aucune entree a elle prenait la production d'une autre ligne
    // qui partage son code.
    const vracByTuple = residualCascade(
      tupleKeys.map((key) => ({
        key,
        demande: baseRowsByKey.get(key)?.vracDemande ?? 0,
        dejaAttribue: baseRowsByKey.get(key)?.vracFabrique ?? 0,
      })),
      familyVracPool
    );
    const cartonByTuple = residualCascade(
      tupleKeys.map((key) => ({
        key,
        demande: baseRowsByKey.get(key)?.cartonDemande ?? 0,
        dejaAttribue: baseRowsByKey.get(key)?.cartonFabrique ?? 0,
      })),
      familyCartonPool
    );
    const emballageByTuple = residualCascade(
      tupleKeys.map((key) => ({
        key,
        demande: cartonByTuple.get(key) ?? 0,
        dejaAttribue: baseRowsByKey.get(key)?.cartonEmballe ?? 0,
      })),
      familyEmballagePool
    );

    for (const key of tupleKeys) {
      const base = baseRowsByKey.get(key);
      if (!base) continue;
      baseRowsByKey.set(key, {
        ...base,
        vracFabrique: vracByTuple.get(key) ?? 0,
        cartonFabrique: cartonByTuple.get(key) ?? 0,
        cartonEmballe: emballageByTuple.get(key) ?? 0,
      });
    }
  }

  // Une ligne du rapport = un code d'UN produit. Quand le meme code (meme
  // produit) est sur plusieurs lignes de programme - la derniere fournee d'un
  // programme coupee en deux lignes, par exemple AB1209V 1500 + 1500 - les
  // quantites des lignes sont ADDITIONNEES sur une seule ligne. Deux produits
  // differents qui partagent un code gardent chacun leur ligne (leurs cartons
  // ne se melangent pas).
  function buildEcartRow(parts: CodeRowBase[]) {
    const { ligne, code } = parts[0];
    const somme = (champ: "vracDemande" | "vracFabrique" | "cartonDemande" | "cartonFabrique" | "cartonEmballe") =>
      parts.reduce((total, part) => total + part[champ], 0);
    const vracDemande = somme("vracDemande");
    const vracFabrique = somme("vracFabrique");
    const cartonDemande = somme("cartonDemande");
    const cartonFabrique = somme("cartonFabrique");
    const cartonEmballe = somme("cartonEmballe");

    // "Termine" = exactement quand la ligne a disparu des 3 colonnes du
    // Dashboard (reste <= 0 OU "Fin programme" appuye pour cette etape/ce
    // code precis, OU "Fin programme" general) - meme regle, pas une
    // estimation a part. Le bouton "Terminer" du Dashboard enregistre la fin
    // PAR CODE dans production_code_termine (terminatedCodes) ; les
    // drapeaux ligne.xxx_termine restent en repli pour les lignes/anciennes
    // saisies qui n'ont jamais eu qu'un seul code.
    // "manuel" = complete via le bouton "Fin programme" (pas parce que la
    // quantite a ete atteinte) - distingue de "naturel" pour afficher
    // "Termine Manuel" au lieu de "Termine" sur ces etapes-la.
    // Plusieurs lignes additionnees : "naturel" se juge sur les totaux ;
    // "manuel" demande qu'AU MOINS une ligne ait le bouton ET que chaque
    // autre ligne soit finie (bouton ou quantite atteinte) - une moitie pas
    // finie garde l'etape "En cours".
    const manuelDe = (etape: "vrac" | "carton" | "emballage", part: CodeRowBase) =>
      Boolean(
        part.ligne.programme_termine ||
          (etape === "vrac"
            ? part.ligne.vrac_termine
            : etape === "carton"
              ? part.ligne.carton_termine
              : part.ligne.emballage_termine) ||
          terminatedCodes.has(`${part.ligne.id}::${part.code}::${etape}`)
      );
    // cartonDemande <= 0 : rien a emballer pour ce code, trivialement fait.
    // Sinon il faut que le conditionnement ait REELLEMENT produit quelque
    // chose (cartonFabrique > 0) et que l'emballage ait suivi - sinon une
    // ligne qui n'a encore rien fabrique affichait a tort "Termine" ici
    // (cartonFabrique <= 0 etait vrai aussi bien "rien a faire" que "rien
    // fait pour l'instant").
    // Moins d'un carton d'ecart = plus rien a emballer (meme regle que le
    // Dashboard) : le conditionnement peut saisir 247.33 cartons alors que
    // l'emballage compte 247 cartons entiers.
    const naturelDe = (etape: "vrac" | "carton" | "emballage", part: CodeRowBase) =>
      etape === "vrac"
        ? part.vracDemande <= 0 || part.vracFabrique >= part.vracDemande
        : etape === "carton"
          ? part.cartonDemande <= 0 || part.cartonFabrique >= part.cartonDemande
          : part.cartonDemande <= 0 || (part.cartonFabrique > 0 && part.cartonFabrique - part.cartonEmballe < 1);
    const manuelGroupe = (etape: "vrac" | "carton" | "emballage") =>
      parts.some((part) => manuelDe(etape, part)) &&
      parts.every((part) => manuelDe(etape, part) || naturelDe(etape, part));

    const vracManuel = manuelGroupe("vrac");
    const vracNaturel = vracDemande <= 0 || vracFabrique >= vracDemande;
    const vracOk = vracManuel || vracNaturel;
    const cartonManuel = manuelGroupe("carton");
    const cartonNaturel = cartonDemande <= 0 || cartonFabrique >= cartonDemande;
    const cartonOk = cartonManuel || cartonNaturel;
    const emballageManuel = manuelGroupe("emballage");
    const emballageNaturel = cartonDemande <= 0 || (cartonFabrique > 0 && cartonFabrique - cartonEmballe < 1);
    const emballageOk = emballageManuel || emballageNaturel;
    const hasStarted = vracFabrique > 0 || cartonFabrique > 0 || cartonEmballe > 0;
    // "Termine Manuel" seulement si au moins une etape depend du bouton
    // pour etre consideree fermee (les autres peuvent tres bien etre
    // naturellement completes en meme temps) - si les 3 sont naturellement
    // atteintes, le bouton n'a rien "force", donc "Termine" tout court.
    const allNaturel = vracNaturel && cartonNaturel && emballageNaturel;
    const statut: Statut =
      vracOk && cartonOk && emballageOk
        ? allNaturel
          ? "Termine"
          : "Termine Manuel"
        : hasStarted
          ? "En cours"
          : "Pas commence";

    return {
      statut,
      statutFabrication: stageStatut(vracManuel, vracNaturel, vracFabrique > 0),
      statutConditionnement: stageStatut(cartonManuel, cartonNaturel, cartonFabrique > 0),
      statutEmballage: stageStatut(emballageManuel, emballageNaturel, cartonEmballe > 0),
      // Une seule ligne de programme : son numero (bouton Supprimer). Plusieurs
      // lignes additionnees : pas de numero, donc pas de bouton Supprimer (il
      // effacerait une seule des lignes au hasard).
      id: parts.length === 1 ? ligne.id : null,
      nbLignes: parts.length,
      key: parts.length === 1 ? `${ligne.id}::${code}` : `${code}::${parts.map((part) => part.ligne.id).join("+")}`,
      date: parts.map((part) => part.ligne.date_jour).sort()[0],
      code,
      pd: pdLabelsForNumeroLot(code, pdLabelByCode),
      produit: ligne.produit || "-",
      vracDemande,
      vracFabrique,
      // Positif = surplus (fabrique/produit plus que demande), negatif =
      // manque - inverse par rapport a avant sur demande explicite.
      vracDiff: vracFabrique - vracDemande,
      cartonDemande,
      cartonFabrique,
      cartonDiff: cartonFabrique - cartonDemande,
      cartonEmballe,
      cartonEmballeDiff: cartonDemande - cartonEmballe,
      conditionnementEmballageDiff: cartonEmballe - cartonFabrique,
    };
  }

  // Regroupe par code ET produit (article), dans l'ordre d'apparition ; un
  // meme (ligne, code) n'est jamais compte deux fois.
  const groupesParCode = new Map<string, CodeRowBase[]>();
  const dejaVus = new Set<string>();
  for (const ligne of lignesWithLot) {
    for (const code of ligneOwnCodes(ligne)) {
      const cleBase = `${ligne.id}::${code}`;
      const base = baseRowsByKey.get(cleBase);
      if (!base || dejaVus.has(cleBase)) continue;
      dejaVus.add(cleBase);
      if (brouillonsIgnores.has(cleBase)) continue;
      const cleGroupe = cleGroupeDe(ligne, code);
      const liste = groupesParCode.get(cleGroupe) ?? [];
      liste.push(base);
      groupesParCode.set(cleGroupe, liste);
    }
  }
  const allRows = [...groupesParCode.values()].map((parts) => buildEcartRow(parts));

  const codeOptions = [...new Set(allRows.map((row) => row.code))]
    .sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }))
    .map((label, id) => ({ id, label }));
  const pdOptions = [...new Set(allRows.map((row) => row.pd).filter((pd) => pd && pd !== "-"))]
    .sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }))
    .map((label, id) => ({ id, label }));

  // Produit : meme recherche que la liste deroulante (chaque mot tape commence
  // un mot du nom, dans n'importe quel ordre) OU le texte tape se trouve tel
  // quel dans le nom (ex: "herapy" trouve "THERAPY").
  const produitOptions = [
    ...new Set(allRows.map((row) => row.produit.trim()).filter((produit) => produit && produit !== "-")),
  ]
    .sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }))
    .map((label, id) => ({ id, label }));

  const rows = allRows
    .filter((row) => {
      if (codeFilter && !row.code.toLowerCase().includes(codeFilter)) return false;
      if (pdFilter && !row.pd.toLowerCase().includes(pdFilter)) return false;
      if (
        produitFilter &&
        !matchesArticleSearch(row.produit, produitFilter) &&
        !row.produit.toLowerCase().includes(produitFilter)
      ) {
        return false;
      }
      if (statutFilter.size > 0 && !statutFilter.has(row.statut)) return false;
      if (dateDebutFilter && row.date < dateDebutFilter) return false;
      if (dateFinFilter && row.date > dateFinFilter) return false;
      return true;
    })
    // Organise par PD, le PLUS RECENT en premier (PD16 avant PD1 - tri
    // numeric-aware inverse pour ne pas classer PD10 avant PD2) - les codes
    // recents sont ceux qui interessent en priorite, pas la peine de
    // cliquer "Suivant" plusieurs fois pour les voir. Les codes sans PD
    // ("-", jamais enregistres via Ravitailleur/Dispatcher) tombent
    // naturellement en dernier avec ce tri inverse. Date puis code en
    // departage a l'interieur d'un meme PD.
    .sort((a, b) => {
      const pdCompare = b.pd.localeCompare(a.pd, "fr", { numeric: true });
      if (pdCompare !== 0) return pdCompare;
      const dateCompare = a.date.localeCompare(b.date);
      if (dateCompare !== 0) return dateCompare;
      return a.code.localeCompare(b.code, "fr", { numeric: true });
    });

  // Avec des milliers de codes, tout rendre d'un coup fait exploser le
  // temps de rendu et la memoire - meme filtre pagine que les autres
  // grosses listes de l'appli (/stock, /historique-programme...). "Tout"
  // reste possible via le selecteur de taille pour qui veut tout voir d'un
  // coup malgre ce cout.
  const totalRows = rows.length;
  const effectivePageSize = pageSizeChoice === "tout" ? Math.max(totalRows, 1) : pageSizeChoice;
  const totalPages = Math.max(1, Math.ceil(totalRows / effectivePageSize));
  const from = (currentPage - 1) * effectivePageSize;
  const pagedRows = rows.slice(from, from + effectivePageSize);

  const buildPageHref = (page: number) => {
    const qs = new URLSearchParams();
    qs.set("page", String(page));
    if (params.taille) qs.set("taille", params.taille);
    if (params.code) qs.set("code", params.code);
    if (params.pd) qs.set("pd", params.pd);
    if (params.produit) qs.set("produit", params.produit);
    if (params.date_debut) qs.set("date_debut", params.date_debut);
    if (params.date_fin) qs.set("date_fin", params.date_fin);
    for (const statut of statutFilter) qs.append("statut", statut);
    return `/production/rapport/ecarts?${qs.toString()}`;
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
                Rapport Ecarts Production
              </h1>
              <p className="mt-2 text-sm text-slate-600">
                Par code : vrac et carton demandes vs fabriques, et ecart entre ce qui a ete
                conditionne (carton) et ce qui a ete emballe.
              </p>
              {sinceDate ? (
                <p className="mt-1 text-xs text-slate-400">
                  Affiche les 3 derniers mois par defaut - cherche un code, un PD ou un
                  produit pour retrouver plus ancien.
                </p>
              ) : null}
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/production/rapport" label="Retour rapports" />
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
              name="pd"
              defaultValue={params.pd || ""}
              options={pdOptions}
              placeholder="N programme (PD1, PD2...)"
            />
            <SearchableFilterInput
              name="produit"
              defaultValue={params.produit || ""}
              options={produitOptions}
              placeholder="Produit"
            />
            <button
              type="submit"
              className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white"
            >
              Filtrer
            </button>
            {hasFilters ? (
              <Link
                href="/production/rapport/ecarts"
                className="rounded-2xl border border-slate-200 px-5 py-3 text-center text-sm font-semibold text-slate-700"
              >
                Effacer
              </Link>
            ) : null}

            <div className="flex flex-wrap items-end gap-4 sm:col-span-5">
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

            <div className="flex flex-wrap items-center gap-4 sm:col-span-5">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Statut general
              </span>
              {STATUT_OPTIONS.map((statut) => (
                <label
                  key={statut}
                  className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700"
                >
                  <input
                    type="checkbox"
                    name="statut"
                    value={statut}
                    defaultChecked={statutFilter.has(statut)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  {statut}
                </label>
              ))}
            </div>

            <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-slate-500 sm:col-span-5 sm:w-48">
              Lignes par page
              <select
                name="taille"
                defaultValue={params.taille || String(DEFAULT_PAGE_SIZE)}
                className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-normal normal-case text-slate-900 outline-none"
              >
                {PAGE_SIZE_OPTIONS.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
                <option value="tout">Tout afficher</option>
              </select>
            </label>
          </form>
        </section>

        {rows.length === 0 ? (
          <div className="rounded-[1.75rem] border border-black/5 bg-white p-8 text-center text-sm text-slate-500 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            {hasFilters ? "Aucun resultat pour ce filtre." : "Aucun code programme pour le moment."}
          </div>
        ) : (
          <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <div className="max-h-[75vh] overflow-auto">
              <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
                <thead className="text-slate-950">
                  <tr>
                    <th rowSpan={2} className="sticky top-0 z-30 bg-slate-50 px-4 py-3 font-semibold align-bottom">Statut</th>
                    <th rowSpan={2} className="sticky top-0 z-30 bg-slate-50 px-4 py-3 font-semibold align-bottom">Date programme</th>
                    <th rowSpan={2} className="sticky top-0 z-30 bg-slate-50 px-4 py-3 font-semibold align-bottom">Code</th>
                    <th rowSpan={2} className="sticky top-0 z-30 bg-slate-50 px-4 py-3 font-semibold align-bottom">Programme (PD)</th>
                    <th rowSpan={2} className="sticky top-0 z-30 bg-slate-50 px-4 py-3 font-semibold align-bottom">Produit</th>
                    <th colSpan={5} className="sticky top-0 z-10 bg-amber-50 px-4 py-2 text-center font-semibold text-amber-800">
                      Fabrication
                    </th>
                    <th colSpan={4} className="sticky top-0 z-10 bg-sky-50 px-4 py-2 text-center font-semibold text-sky-800">
                      Conditionnement
                    </th>
                    <th colSpan={5} className="sticky top-0 z-10 bg-emerald-50 px-4 py-2 text-center font-semibold text-emerald-800">
                      Emballage
                    </th>
                    {canDelete ? <th rowSpan={2} className="sticky top-0 z-30 bg-slate-50 px-4 py-3 font-semibold align-bottom">Action</th> : null}
                  </tr>
                  <tr>
                    <th className="sticky top-[52px] z-20 bg-amber-100 px-4 py-2 font-semibold text-amber-800">Statut</th>
                    <th className="sticky top-[52px] z-20 bg-amber-100 px-4 py-2 font-semibold text-amber-800">Carton a fabriquer</th>
                    <th className="sticky top-[52px] z-20 bg-amber-100 px-4 py-2 font-semibold text-amber-800">Vrac demande</th>
                    <th className="sticky top-[52px] z-20 bg-amber-100 px-4 py-2 font-semibold text-amber-800">Vrac fabrique</th>
                    <th className="sticky top-[52px] z-20 bg-amber-100 px-4 py-2 font-semibold text-amber-800">Ecart vrac</th>
                    <th className="sticky top-[52px] z-20 bg-sky-100 px-4 py-2 font-semibold text-sky-800">Statut</th>
                    <th className="sticky top-[52px] z-20 bg-sky-100 px-4 py-2 font-semibold text-sky-800">Carton demande</th>
                    <th className="sticky top-[52px] z-20 bg-sky-100 px-4 py-2 font-semibold text-sky-800">Carton fabrique</th>
                    <th className="sticky top-[52px] z-20 bg-sky-100 px-4 py-2 font-semibold text-sky-800">Ecart carton</th>
                    <th className="sticky top-[52px] z-20 bg-emerald-100 px-4 py-2 font-semibold text-emerald-800">Statut</th>
                    <th className="sticky top-[52px] z-20 bg-emerald-100 px-4 py-2 font-semibold text-emerald-800">Carton demande</th>
                    <th className="sticky top-[52px] z-20 bg-emerald-100 px-4 py-2 font-semibold text-emerald-800">Carton emballe</th>
                    <th className="sticky top-[52px] z-20 bg-emerald-100 px-4 py-2 font-semibold text-emerald-800">Ecart carton</th>
                    <th className="sticky top-[52px] z-20 bg-emerald-100 px-4 py-2 font-semibold text-emerald-800">
                      Ecart emballage/conditionnement
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {pagedRows.map((row) => (
                    <tr key={row.key} className="border-t border-slate-100">
                      <td className="px-4 py-3">
                        <StatutBadge statut={row.statut} />
                      </td>
                      <td className="px-4 py-3 text-slate-600">{formatDate(row.date)}</td>
                      <td className="px-4 py-3 font-medium text-slate-900">
                        {row.code}
                        {row.nbLignes > 1 ? (
                          <span
                            className="block text-xs font-normal text-slate-400"
                            title="Ce code est sur plusieurs lignes de programme : les quantites sont additionnees."
                          >
                            {row.nbLignes} lignes additionnees
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-slate-600">{row.pd}</td>
                      <td className="px-4 py-3 text-slate-600">{row.produit}</td>
                      <td className="bg-amber-50/30 px-4 py-3">
                        <StatutBadge statut={row.statutFabrication} />
                      </td>
                      <td className="bg-amber-50/30 px-4 py-3 text-slate-600">{Math.round(row.cartonDemande)}</td>
                      <td className="bg-amber-50/30 px-4 py-3 text-slate-600">{formatQty(row.vracDemande)}</td>
                      <td className="bg-amber-50/30 px-4 py-3 text-slate-600">{formatQty(row.vracFabrique)}</td>
                      <DiffCell value={row.vracDiff} />
                      <td className="bg-sky-50/30 px-4 py-3">
                        <StatutBadge statut={row.statutConditionnement} />
                      </td>
                      <td className="bg-sky-50/30 px-4 py-3 text-slate-600">{Math.round(row.cartonDemande)}</td>
                      <td className="bg-sky-50/30 px-4 py-3 text-slate-600">{formatQty(row.cartonFabrique)}</td>
                      <DiffCell value={row.cartonDiff} />
                      <td className="bg-emerald-50/30 px-4 py-3">
                        <StatutBadge statut={row.statutEmballage} />
                      </td>
                      <td className="bg-emerald-50/30 px-4 py-3 text-slate-600">{Math.round(row.cartonDemande)}</td>
                      <td className="bg-emerald-50/30 px-4 py-3 text-slate-600">{formatQty(row.cartonEmballe)}</td>
                      <DiffCell value={row.cartonEmballeDiff} />
                      <DiffCell value={row.conditionnementEmballageDiff} />
                      {canDelete ? (
                        <td className="px-4 py-3">
                          {row.id !== null ? (
                            <DeleteProgrammeLigneButton
                              ligneId={row.id}
                              produit={row.produit || row.code}
                              deleteAction={deleteProgrammeLigneRapportAction}
                            />
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {totalRows > 0 ? (
          <div className="flex items-center justify-between rounded-[1.75rem] border border-black/5 bg-white px-6 py-4 text-sm shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <p className="text-slate-500">
              Codes {from + 1} a {Math.min(from + effectivePageSize, totalRows)} sur {totalRows}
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
