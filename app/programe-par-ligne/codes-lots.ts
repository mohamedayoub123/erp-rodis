// La numerotation automatique des codes de lot (calcul seul).

import type { DispatcherDraftRow, ArticleFullInfo } from "./types-dispatch";
import type { AllArticleCodeRow } from "@/lib/codes-article-en-attente";
import { computeArticleFamilyKey, extractTrailingNumber, incrementCode } from "@/lib/article-code-family";

// Genere automatiquement le code de chaque ligne dispatcher - le depart
// vient TOUJOURS du code deja enregistre sur l'article dans "Code par
// article" (code_manu/code_auto), jamais de pending_article_code_updates :
// une version precedente consultait aussi les codes "en attente" (Dispatch
// deja fait, pas encore confirme sur Ravitailleur) pour eviter un doublon
// entre 2 Dispatchs consecutifs pas encore confirmes, mais un vieux
// Dispatch de test jamais confirme (ni jamais efface) y laissait un code
// pour toujours, qui gagnait alors sur une correction manuelle plus
// recente faite sur "Code par article" - bug reel confirme (Lait WHITE
// SECRET : code corrige a AA4250 sur "Code par article", le Dispatch
// generait quand meme a partir d'un vieux AA4264V jamais nettoye). Le
// risque de doublon entre 2 Dispatchs simultanes pas encore confirmes
// restait auparavant attrape uniquement si les 2 zones/chaines se
// recoupaient (retry sur conflit d'insertion plus bas). Un filet "saute les
// codes deja pris ailleurs" avait ete ajoute puis retire (demande explicite
// : "il faut referer toujours sur Code par article") - un vieux programme
// jamais confirme et jamais produit (DA0554V/DA0555V d'aout) faisait sauter
// 2 numeros au programme suivant. Les codes sont donc TOUJOURS
// seed + 1, + 2, ... sans trou ; usedCodesGlobal ne sert plus qu'a signaler
// (codesDejaPrisAilleurs) un code genere qui existe deja dans un autre
// programme, pour que l'utilisateur le voie sans que la numerotation change.
// Genere automatiquement le code de chaque ligne dispatcher ou Plateforme
// est M (utilise code_manu) ou A (utilise code_auto) : les articles d'une
// meme gamme + type (ex: tous les "Lait" de la gamme "White Secret", toutes
// contenances confondues) partagent UN seul compteur. Le code repart du
// plus grand code deja connu dans la famille (pas seulement les articles
// de ce Save), incremente une fois par lot dispatcher, en alternant/
// tournant entre les differentes contenances (round-robin). A la fin, le
// dernier code genere est reecrit sur code_manu (ou code_auto) de TOUTE la
// famille (gamme+type), pas seulement les contenances touchees ici.
export async function generateAutoCodes(
  draftRows: DispatcherDraftRow[],
  articleInfoById: Map<number, ArticleFullInfo>,
  allArticles: AllArticleCodeRow[],
  usedCodesGlobal: Set<string>
): Promise<{
  codesByRowIndex: Map<number, string>;
  codeUpdatesByArticleId: Map<number, { code_manu?: string; code_auto?: string }>;
  codesDejaPrisAilleurs: string[];
}> {
  const codesByRowIndex = new Map<number, string>();
  const codesDejaPrisAilleurs = new Set<string>();
  const codeUpdatesByArticleId = new Map<number, { code_manu?: string; code_auto?: string }>();

  // allArticles est fourni par l'appelant (pre-fetch en parallele du reste
  // au 1er essai, refetch frais a chaque retry - voir performProgrammeLigneSave)
  // plutot que fetche ici a chaque appel, pour paralleliser ce qui peut
  // l'etre au lieu d'enchainer les allers-retours reseau. La colonne
  // type_article est une categorie de formulation (clarifiant, hydratant...),
  // pas la forme du produit - deux articles de forme differente (Creme vs
  // Lait) peuvent partager le meme type_article. La forme (Lait/Creme/
  // DSR/...) vient donc TOUJOURS du nom de l'article, jamais de type_article
  // - seule la gamme peut venir de la colonne DB.
  const familyKeyById = new Map<number, string>();
  const membersByFamilyKey = new Map<string, AllArticleCodeRow[]>();

  for (const article of allArticles) {
    const key = computeArticleFamilyKey(article.nom_article, article.gamme);
    familyKeyById.set(article.id, key);
    const members = membersByFamilyKey.get(key) ?? [];
    members.push(article);
    membersByFamilyKey.set(key, members);
  }

  for (const [plateformeValue, field] of [
    ["M", "code_manu"],
    ["A", "code_auto"],
  ] as const) {
    // Un code se genere UNE fois par batchKey unique (lot logique), pas une
    // fois par ligne dispatcher physique - quand un lot est reparti sur
    // plusieurs chaines (voir buildDispatcherDraftRows), toutes ses lignes
    // partagent alors le meme code au lieu d'en recevoir chacune un.
    const seenBatchKeys = new Set<string>();
    const relevantBatches: { batchKey: string; articleId: number }[] = [];

    draftRows.forEach((row) => {
      if (row.plateforme !== plateformeValue || !articleInfoById.has(row.articleId)) return;
      if (seenBatchKeys.has(row.batchKey)) return;
      seenBatchKeys.add(row.batchKey);
      relevantBatches.push({ batchKey: row.batchKey, articleId: row.articleId });
    });

    if (relevantBatches.length === 0) continue;

    // Regroupe par gamme + forme (Lait/Creme/DSR/...) - un seul compteur
    // partage par famille.
    const groups = new Map<string, { batchKey: string; articleId: number }[]>();
    for (const entry of relevantBatches) {
      const groupKey = familyKeyById.get(entry.articleId) ?? "::";
      const list = groups.get(groupKey) ?? [];
      list.push(entry);
      groups.set(groupKey, list);
    }

    for (const [groupKey, groupEntries] of groups.entries()) {
      // Point de depart : le plus grand code deja connu parmi TOUS les
      // articles de cette famille (pas seulement ceux utilises dans ce
      // Save) - sinon une contenance non touchee aujourd'hui resterait sur
      // un vieux numero et entrerait en collision plus tard.
      const familyRows = membersByFamilyKey.get(groupKey) ?? [];
      const familyArticleIds = familyRows.map((row) => row.id);

      let seedCode: string | null = null;
      let seedNumber = -1;

      for (const row of familyRows) {
        const current = field === "code_manu" ? row.code_manu : row.code_auto;
        if (!current) continue;
        const num = extractTrailingNumber(current);
        if (num !== null && num > seedNumber) {
          seedNumber = num;
          seedCode = current;
        }
      }

      if (!seedCode) continue; // aucun code exploitable trouve, on laisse "code" tel quel

      // Repartition en tourniquet : un groupe de lots par article
      // (contenance), dans l'ordre d'apparition, puis on prend un lot par
      // article a tour de role jusqu'a ce que tout soit servi.
      const bucketsByArticle = new Map<number, { batchKey: string }[]>();
      const bucketOrder: number[] = [];
      for (const entry of groupEntries) {
        const articleId = entry.articleId;
        if (!bucketsByArticle.has(articleId)) {
          bucketsByArticle.set(articleId, []);
          bucketOrder.push(articleId);
        }
        bucketsByArticle.get(articleId)!.push({ batchKey: entry.batchKey });
      }

      let currentCode = seedCode;
      let remaining = groupEntries.length;
      const codeByBatchKey = new Map<string, string>();

      while (remaining > 0) {
        for (const articleId of bucketOrder) {
          const bucket = bucketsByArticle.get(articleId)!;
          if (bucket.length === 0) continue;

          const nextCode = incrementCode(currentCode);
          if (!nextCode) {
            remaining = 0;
            break;
          }

          currentCode = nextCode;
          if (usedCodesGlobal.has(currentCode)) codesDejaPrisAilleurs.add(currentCode);
          const entry = bucket.shift()!;
          codeByBatchKey.set(entry.batchKey, currentCode);
          remaining -= 1;
        }
      }

      // Propage le code de chaque lot logique a TOUTES les lignes
      // dispatcher physiques qui partagent ce batchKey (lot reparti sur
      // plusieurs chaines).
      draftRows.forEach((row, index) => {
        const code = codeByBatchKey.get(row.batchKey);
        if (code) codesByRowIndex.set(index, code);
      });

      // Le dernier code genere est remis sur TOUTES les contenances de la
      // famille (gamme+forme+variante - ex: toutes les contenances de "Gel
      // Douche White Secret Clarifiant"), meme celles pas utilisees dans ce
      // Save - pas seulement celles touchees ici - pour que "Code par
      // article" reste toujours le meme code partout dans la famille. La
      // variante (Clarifiant/Exfoliant/...) fait partie de la famille (voir
      // detectArticleVariantFromName) : elle n'est donc PAS melangee avec
      // une autre variante de la meme gamme, qui garde son propre compteur.
      for (const articleId of familyArticleIds) {
        const existingUpdate = codeUpdatesByArticleId.get(articleId) ?? {};
        codeUpdatesByArticleId.set(articleId, { ...existingUpdate, [field]: currentCode });
      }
    }
  }

  return { codesByRowIndex, codeUpdatesByArticleId, codesDejaPrisAilleurs: [...codesDejaPrisAilleurs] };
}
