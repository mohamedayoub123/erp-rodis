// Le decoupage du vrac en lots Dispatcher (calcul seul).

import type { PendingProgrammeRow, ArticleFullInfo, DispatcherDraftRow } from "./types-dispatch";
import { type MachineCapacite, type LimitesKg, limitesMachineFabrication, limitesDuLot } from "@/lib/machine-capacite";
import { computeArticleFamilyKey } from "@/lib/article-code-family";
import { computeQtCarton, rangerReliquatsEnLots, splitVracIntoBatches } from "@/lib/dispatcher-shared";
import { garderCartons } from "@/lib/marque-recuperation";

// computeQtCarton importee de lib/dispatcher-shared.ts (voir plus haut) -
// une copie locale existait ici, jamais mise a jour lors du passage a
// l'arrondi au carton superieur (commit 319c2ed) : elle renvoyait encore la
// division brute (312.5), jamais 313 - bug reel confirme (Lait WHITE SECRET
// 200ml, 6000L splites en 2 lots de 3000L par le Dispatcher : 625 cartons
// corrects au total programme_lignes.qt_carton, mais 312.5+312.5 dans
// numero_lot_detail/programme_dispatcher_lignes au lieu de 313+313).

// Decoupe le vrac en lots dispatcher (voir splitVracIntoBatches) selon le
// Min / Max (kg d'un batch) de la machine Fabrication de la ligne ; a defaut
// (ligne sans machine, ou machine sans valeur) selon max_vrac_auto
// (Plateforme A) ou vrac_max_manuel (Plateforme M) et min_vrac de l'article.
// Le decoupage porte sur le TOTAL COMBINE de toutes les chaines qui font le
// meme article (+ plateforme, + memes Min / Max machine) dans ce Save, pas
// ligne par ligne. Sans ca, 2 chaines a 4500 chacune (max 3000) donnaient 4
// codes (3000+1500 sur chacune) au lieu des 3 lots reels de 3000 - le
// decoupage partage reproduit fidelement les lots physiques, quitte a ce
// qu'un lot soit materiellement reparti sur 2 chaines et partage donc un
// seul code.
export function buildDispatcherDraftRows(
  filledRows: PendingProgrammeRow[],
  articleInfoById: Map<number, ArticleFullInfo>,
  machineCapacites: Map<string, MachineCapacite>,
  machineNameById: Map<number, string>
): { draftRows: DispatcherDraftRow[]; warnings: string[] } {
  const draftRows: DispatcherDraftRow[] = [];
  const warnings: string[] = [];

  const groups = new Map<string, { row: PendingProgrammeRow; sourceIndex: number }[]>();
  const groupOrder: string[] = [];

  // Min / Max (kg d'un batch) de la machine Fabrication choisie sur chaque
  // ligne, quand elle en a : ils decident du decoupage de son groupe plus bas,
  // a la place de ceux de l'article.
  const limitesMachineBySourceIndex = new Map<number, LimitesKg>();
  // Machines choisies qui n'ont ni Min ni Max : signalees en une seule phrase
  const machinesSansLimites = new Set<string>();

  // Regroupe par FAMILLE (gamme+forme, ex: "DERMATONE::GEL DOUCHE") et non
  // par article_id exact : sans ca, 2 contenances differentes (300ml/500ml)
  // ou 2 variantes (clarifiant/exfoliant) du meme produit ne partageaient
  // jamais leur lot ni leur code, meme quand elles sont physiquement
  // fabriquees a partir du meme vrac et devraient donc se partager le meme
  // max de fabrication.
  //
  // Les Min / Max de la machine font partie de la cle du groupe : un lot se
  // fabrique dans une machine, 2 lignes sur des machines de capacites
  // differentes ne partagent donc pas leurs lots (des machines identiques,
  // memes Min / Max, les partagent comme avant).
  filledRows.forEach((row, sourceIndex) => {
    const info = row.article_id ? articleInfoById.get(row.article_id) : undefined;
    let cleLimites = "article";

    if (row.machine_fabrication_id != null) {
      const limites = limitesMachineFabrication(
        machineCapacites,
        row.machine_fabrication_id,
        info?.vrac_article_id,
        row.article_id
      );
      if (limites) {
        limitesMachineBySourceIndex.set(sourceIndex, limites);
        cleLimites = `${limites.min ?? ""}-${limites.max ?? ""}`;
      } else {
        machinesSansLimites.add(
          machineNameById.get(row.machine_fabrication_id) ?? `machine #${row.machine_fabrication_id}`
        );
      }
    }

    const familyKey = computeArticleFamilyKey(row.produit, info?.gamme ?? null);
    const key = `${familyKey}::${row.plateforme}::${cleLimites}`;
    if (!groups.has(key)) {
      groups.set(key, []);
      groupOrder.push(key);
    }
    groups.get(key)!.push({ row, sourceIndex });
  });

  if (machinesSansLimites.size > 0) {
    warnings.push(
      `Machine(s) sans Min / Max (kg) : ${[...machinesSansLimites].join(", ")}. Pour ces lignes, le decoupage a pris le Min / Max de l'article - ecris le Min et le Max de la machine dans Production > Equipements.`
    );
  }

  function pushIndependentPiece(entry: { row: PendingProgrammeRow; sourceIndex: number }, groupKey: string) {
    const articleId = entry.row.article_id as number;
    const info = articleInfoById.get(articleId);
    const vrac = entry.row.vrac_a_fabriquer;
    draftRows.push({
      zone: entry.row.zone,
      chaine: entry.row.chaine,
      articleId,
      produit: entry.row.produit,
      qtVrac: vrac,
      qtCarton: vrac !== null ? computeQtCarton(vrac, info?.contenance ?? null, info?.piece_par_carton ?? null) : null,
      plateforme: entry.row.plateforme,
      sourceIndex: entry.sourceIndex,
      batchKey: `${groupKey}::row::${entry.sourceIndex}`,
    });
  }

  const EPSILON = 1e-6;

  for (const groupKey of groupOrder) {
    const entries = groups.get(groupKey)!;
    const plateforme = entries[0].row.plateforme;

    // Valeurs de l'article, pour ce que la machine ne donne pas : le max est
    // cense etre le meme pour toute la famille (c'est une capacite de
    // fabrication du vrac, pas une propriete de l'emballage) - si la config
    // differe malgre tout entre contenances/variantes, on prend le premier max
    // exploitable rencontre dans l'ordre des lignes. Le min (min_vrac, taille
    // minimale viable d'un lot) est cherche de la meme facon - contrairement
    // au max, il n'est pas separe par plateforme.
    let articleMax: number | null = null;
    let articleMin: number | null = null;
    for (const entry of entries) {
      const info = entry.row.article_id ? articleInfoById.get(entry.row.article_id) : undefined;
      if (articleMax === null) {
        const candidate = plateforme === "A" ? info?.max_vrac_auto : plateforme === "M" ? info?.vrac_max_manuel : null;
        if (candidate && candidate > 0) articleMax = candidate;
      }
      if (articleMin === null && info?.min_vrac && info.min_vrac > 0) {
        articleMin = info.min_vrac;
      }
    }

    // La machine Fabrication (quand elle a des valeurs) decide a la place de
    // l'article ; toutes les lignes du groupe ont les memes (voir la cle).
    const { min, max } = limitesDuLot(limitesMachineBySourceIndex.get(entries[0].sourceIndex) ?? null, {
      min: articleMin,
      max: articleMax,
    });

    const totalVrac = entries.reduce((sum, entry) => sum + (entry.row.vrac_a_fabriquer ?? 0), 0);
    const hasMax = Boolean(max && max > 0);

    // Pas de max connu : chaque chaine garde son propre lot independant.
    if (!hasMax) {
      entries.forEach((entry) => pushIndependentPiece(entry, groupKey));
      continue;
    }

    const maxVal = max as number;

    // Le total combine (toutes contenances/chaines de la famille) tient
    // dans un seul lot max : un seul code partage pour tout le monde, meme
    // si chaque chaine prise individuellement aurait suffi pour son propre
    // lot (ex: 1500 + 1500 avec un max de 3000 -> 1 seul code, pas 2).
    if (totalVrac <= maxVal) {
      const batchIndex = 0;
      for (const entry of entries) {
        const vrac = entry.row.vrac_a_fabriquer;
        if (!vrac || vrac <= 0) {
          pushIndependentPiece(entry, groupKey);
          continue;
        }
        const info = articleInfoById.get(entry.row.article_id as number);
        draftRows.push({
          zone: entry.row.zone,
          chaine: entry.row.chaine,
          articleId: entry.row.article_id as number,
          produit: entry.row.produit,
          qtVrac: vrac,
          qtCarton: computeQtCarton(vrac, info?.contenance ?? null, info?.piece_par_carton ?? null),
          plateforme: entry.row.plateforme,
          sourceIndex: entry.sourceIndex,
          batchKey: `${groupKey}::batch::${batchIndex}`,
        });
      }
      continue;
    }

    const minVal = min && min > 0 ? min : 0;

    // Le min_vrac n'est pas configure sur cette famille : chaque chaine
    // recupere D'ABORD ses propres lots pleins (taille exactement max), qui
    // restent TOUJOURS independants (jamais partages) - seul le reliquat
    // (< max) de chaque chaine, s'il y en a un, part dans un pot commun
    // (2eme passe) pour eventuellement se combiner avec le reliquat d'une
    // autre chaine et former un lot complet.
    // Sans cette 1ere passe, l'ancien decoupage (remplissage glouton en
    // enchainant les chaines dans leur ordre d'arrivee) pouvait a tort
    // fragmenter/partager des lots deja pleins pour une seule chaine selon
    // cet ordre (ex: 1000 + 1000 + 300 avec un max de 1000 donnait parfois
    // 300+700 / 300+700 au lieu de 1000 / 1000 / 300 attendu, uniquement
    // parce que la chaine de 300 arrivait avant une des 2 de 1000).
    // Le partage entre chaines (ex: 4500 + 4500 avec un max de 3000 -> 3
    // lots de 3000, le 3eme compose de 1500 + 1500) reste possible mais
    // seulement pour les reliquats reels, jamais pour un lot qu'une seule
    // chaine remplit deja entierement.
    if (minVal <= 0) {
      let batchIndex = 0;
      const leftovers: { entry: (typeof entries)[number]; amount: number }[] = [];

      for (const entry of entries) {
        const articleId = entry.row.article_id as number;
        const info = articleInfoById.get(articleId);
        let remainingForRow = entry.row.vrac_a_fabriquer ?? 0;

        if (remainingForRow <= 0) {
          pushIndependentPiece(entry, groupKey);
          continue;
        }

        // Division entiere (pas une boucle "while > max") : sans elle, un
        // montant tombant EXACTEMENT sur max (ex: 1000 avec un max de 1000)
        // echoue le test ">" et finit a tort dans le pot commun des
        // reliquats plus bas, ce qui reintroduit la dependance a l'ordre
        // des chaines qu'on cherche justement a eliminer ici.
        const wholeLots = Math.floor((remainingForRow + EPSILON) / maxVal);
        for (let i = 0; i < wholeLots; i++) {
          batchIndex += 1;
          draftRows.push({
            zone: entry.row.zone,
            chaine: entry.row.chaine,
            articleId,
            produit: entry.row.produit,
            qtVrac: maxVal,
            qtCarton: computeQtCarton(maxVal, info?.contenance ?? null, info?.piece_par_carton ?? null),
            plateforme: entry.row.plateforme,
            sourceIndex: entry.sourceIndex,
            batchKey: `${groupKey}::batch::${batchIndex}`,
          });
        }
        remainingForRow = Math.round((remainingForRow - wholeLots * maxVal) * 100) / 100;

        if (remainingForRow > EPSILON) {
          leftovers.push({ entry, amount: remainingForRow });
        }
      }

      const totalLeftover = leftovers.reduce((sum, item) => sum + item.amount, 0);

      if (totalLeftover > EPSILON) {
        const sharedBatches = splitVracIntoBatches(totalLeftover, maxVal);
        let sharedBatchIndex = 0;
        let remainingInBatch = sharedBatches[0] ?? 0;

        for (const item of leftovers) {
          const articleId = item.entry.row.article_id as number;
          const info = articleInfoById.get(articleId);
          let remainingForRow = item.amount;

          // Tolerance anti virgule-flottante : sans elle, un residu du
          // style 0.0000000002 peut laisser remainingForRow/remainingInBatch
          // legerement au-dessus de 0 au lieu d'exactement 0, ce qui cree
          // un lot fantome supplementaire pour une quantite quasi nulle.
          while (remainingForRow > EPSILON) {
            if (remainingInBatch <= EPSILON) {
              sharedBatchIndex += 1;
              remainingInBatch = sharedBatches[sharedBatchIndex] ?? remainingForRow;
            }

            const piece = Math.round(Math.min(remainingForRow, remainingInBatch) * 100) / 100;

            draftRows.push({
              zone: item.entry.row.zone,
              chaine: item.entry.row.chaine,
              articleId,
              produit: item.entry.row.produit,
              qtVrac: piece,
              qtCarton: computeQtCarton(piece, info?.contenance ?? null, info?.piece_par_carton ?? null),
              plateforme: item.entry.row.plateforme,
              sourceIndex: item.entry.sourceIndex,
              batchKey: `${groupKey}::leftover::${sharedBatchIndex}`,
            });

            remainingForRow -= piece;
            remainingInBatch -= piece;
          }
        }
      }

      continue;
    }

    // min_vrac configure : meme principe de base que ci-dessus (chaque
    // chaine recupere D'ABORD ses propres lots pleins, toujours
    // independants ; seul le reliquat de chaque chaine part dans un pot
    // commun), MAIS avec un decoupage du pot commun different : au lieu de
    // remplir bêtement au plus proche du max (ce qui peut fractionner un
    // reliquat entre 2 chaines sans raison), les reliquats sont combines
    // DANS L'ORDRE sans jamais fractionner une chaine entre 2 lots sauf
    // necessite (pour completer le dernier lot jusqu'au minimum viable).
    // Un reliquat qui tient deja seul dans le lot en cours y reste entier ;
    // des qu'il ne rentre plus, le lot en cours est ferme TEL QUEL (jamais
    // fractionne pour le completer) et le reliquat suivant en ouvre un
    // nouveau - ce qui fait que 2 reliquats dont la somme depasse le max
    // gardent chacun leur propre lot (jamais de partage inutile), tandis que
    // 2 petits reliquats dont la somme rentre dans un seul lot max le
    // partagent (1 seul code au lieu de 2, plutot que de gaspiller la moitie
    // du lot chacun).
    // Ex (max 3000, min 1500) : 2000 + 2000 -> aucun reliquat (chaque chaine
    // tient deja sous le max), donc 2 lots independants directement, deja
    // au dessus du min ; 1000 + 2500 -> memes raisons, chacune garde son
    // propre lot, et le 1000 RESTE 1000 : une ligne ecrite sous le Min est
    // voulue ainsi. Le Min ne remonte que le reste d'une grande quantite
    // coupee (une ligne de 3500 -> 3000 + 500 -> 2000 + 1500) ;
    // 4500 + 4500 -> chaque chaine prend d'abord 1 lot plein de 3000
    // (independant), puis leurs reliquats de 1500 chacun se combinent en 1
    // seul lot partage de 3000 (pas 2 lots independants de 1500). Ex (max
    // 1000, min 10) : 500 + 500 -> aucun reliquat non plus (chaque chaine
    // tient sous le max), mais le 2eme reliquat (implicite, chaque chaine
    // entiere devient son propre "reliquat" ici) tient exactement dans le
    // lot ouvert par le 1er (500+500=1000) -> 1 seul code partage.
    type LotContribution = { entry: (typeof entries)[number]; amount: number };
    type Lot = { contributions: LotContribution[]; total: number };
    const lots: Lot[] = [];
    const leftovers: { entry: (typeof entries)[number]; amount: number }[] = [];

    for (const entry of entries) {
      let remainingForRow = entry.row.vrac_a_fabriquer ?? 0;

      if (remainingForRow <= 0) {
        pushIndependentPiece(entry, groupKey);
        continue;
      }

      // Division entiere (voir la branche minVal<=0 ci-dessus pour le
      // detail de ce choix face a une boucle "while > max").
      const wholeLots = Math.floor((remainingForRow + EPSILON) / maxVal);
      for (let i = 0; i < wholeLots; i++) {
        lots.push({ contributions: [{ entry, amount: maxVal }], total: maxVal });
      }
      remainingForRow = Math.round((remainingForRow - wholeLots * maxVal) * 100) / 100;

      if (remainingForRow > EPSILON) {
        leftovers.push({ entry, amount: remainingForRow });
      }
    }

    // Reliquats : le moins de lots possible, jamais fractionnes (voir rangerReliquatsEnLots dans lib/dispatcher-shared.ts) -
    // ex : 1500 (chaine 4) + 2900 (chaine 5) + 1500 (chaine 6) donnent 2 lots [1500 + 1500] et [2900], pas 3.
    lots.push(...rangerReliquatsEnLots(leftovers, maxVal, EPSILON));

    // Un lot peut rester en dessous du minimum viable - lui emprunter le
    // manque au lot voisin (suivant, sinon precedent) plutot que de le
    // laisser trop petit pour etre une vraie ligne de fabrication.
    // Sauf quand le lot n'est fait que de lignes dont TOUTE la quantite est
    // sous le Min : elles ont ete mises ainsi dans la grille, le lot garde sa
    // taille (jamais remonte, et on ne lui prend rien).
    const gardeTelQuel = (lot: Lot) =>
      lot.contributions.every(({ entry }) => (entry.row.vrac_a_fabriquer ?? 0) < minVal - EPSILON);

    for (let i = 0; i < lots.length; i++) {
      const lot = lots[i];
      if (lot.total >= minVal - EPSILON || gardeTelQuel(lot)) continue;

      const neighborIndex = [i + 1, i - 1].find((index) => index >= 0 && index < lots.length && !gardeTelQuel(lots[index]));
      if (neighborIndex === undefined) continue;
      const neighbor = lots[neighborIndex];

      const shortfall = Math.round((minVal - lot.total) * 100) / 100;
      let toBorrow = Math.min(shortfall, Math.round((neighbor.total - EPSILON) * 100) / 100);
      if (toBorrow <= EPSILON) continue;

      for (let c = neighbor.contributions.length - 1; c >= 0 && toBorrow > EPSILON; c--) {
        const contribution = neighbor.contributions[c];
        const take = Math.round(Math.min(contribution.amount, toBorrow) * 100) / 100;
        contribution.amount = Math.round((contribution.amount - take) * 100) / 100;
        lot.contributions.push({ entry: contribution.entry, amount: take });
        toBorrow = Math.round((toBorrow - take) * 100) / 100;
      }
      neighbor.contributions = neighbor.contributions.filter((c) => c.amount > EPSILON);
      neighbor.total = neighbor.contributions.reduce((sum, c) => sum + c.amount, 0);
      lot.total = lot.contributions.reduce((sum, c) => sum + c.amount, 0);
    }

    lots.forEach((lot, lotIndex) => {
      for (const contribution of lot.contributions) {
        const articleId = contribution.entry.row.article_id as number;
        const info = articleInfoById.get(articleId);
        draftRows.push({
          zone: contribution.entry.row.zone,
          chaine: contribution.entry.row.chaine,
          articleId,
          produit: contribution.entry.row.produit,
          qtVrac: contribution.amount,
          qtCarton: computeQtCarton(contribution.amount, info?.contenance ?? null, info?.piece_par_carton ?? null),
          plateforme: contribution.entry.row.plateforme,
          sourceIndex: contribution.entry.sourceIndex,
          batchKey: `${groupKey}::batch::${lotIndex}`,
        });
      }
    });
  }

  // Lignes "reste du vrac a recuperer" : la preparation reste entiere, mais la ligne garde sa quantite de cartons
  filledRows.forEach((row, sourceIndex) => {
    if (row.qt_carton === null || !garderCartons(row.remarque)) return;
    let reste = row.qt_carton;
    for (const draft of draftRows) {
      if (draft.sourceIndex !== sourceIndex || draft.qtCarton === null) continue;
      draft.qtCarton = Math.min(draft.qtCarton, reste);
      reste -= draft.qtCarton;
    }
  });

  return { draftRows, warnings };
}
