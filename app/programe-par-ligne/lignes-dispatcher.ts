// Ce qu'un essai de codes va ecrire : les lignes du Dispatcher et le detail par code de chaque ligne du programme (calcul seul).

import type { DispatcherDraftRow } from "./types-dispatch";

export function preparerLignesDispatcher(
  draftRows: DispatcherDraftRow[],
  codesByRowIndex: Map<number, string>,
  dateJour: string,
  groupeId: number
) {
  const rawDispatcherPayload = draftRows.map((row, index) => ({
    zone: row.zone,
    article_id: row.articleId,
    chaine: row.chaine,
    produit: row.produit || null,
    code: codesByRowIndex.get(index) || null,
    date_jour: dateJour,
    qt_carton: row.qtCarton,
    qt_vrac: row.qtVrac,
    groupe_id: groupeId,
  }));

  // Plusieurs contenances DIFFERENTES de la meme famille peuvent tomber
  // sur la MEME chaine (ex: 3 contenances d'un pommade programmees l'une
  // apres l'autre sur "CHAINE 10A") et partager le meme code (voir
  // buildDispatcherDraftRows) - la cle de fusion inclut donc article_id
  // (voir add_programme_dispatcher_code_unique_include_article.sql) : 2
  // contenances differentes restent 2 lignes Dispatcher separees, chacune
  // avec son propre "produit" et sa propre Qt Carton (2 contenances
  // differentes n'ont pas le meme nombre de pieces par carton, un total
  // fusionne serait inexploitable pour l'emballage). Seul un vrai doublon
  // (meme code, zone, chaine ET article_id - la meme piece physique
  // decoupee 2 fois dans le meme lot, cas non prevu de la repartition) est
  // fusionne ici (vrac et carton additionnes, chacun deja calcule avec la
  // contenance de sa propre piece avant fusion, donc le total reste exact)
  // plutot que d'etre laisse en doublon.
  const dispatcherPayload: typeof rawDispatcherPayload = [];
  const mergedIndexByKey = new Map<string, number>();
  for (const row of rawDispatcherPayload) {
    if (!row.code) {
      dispatcherPayload.push(row);
      continue;
    }
    const key = `${row.code}::${row.zone}::${row.chaine}::${row.article_id}`;
    const existingIndex = mergedIndexByKey.get(key);
    if (existingIndex === undefined) {
      mergedIndexByKey.set(key, dispatcherPayload.length);
      dispatcherPayload.push(row);
      continue;
    }
    const existing = dispatcherPayload[existingIndex];
    dispatcherPayload[existingIndex] = {
      ...existing,
      produit:
        existing.produit && row.produit && existing.produit !== row.produit
          ? `${existing.produit} + ${row.produit}`
          : existing.produit || row.produit,
      qt_carton: (existing.qt_carton ?? 0) + (row.qt_carton ?? 0),
      qt_vrac: (existing.qt_vrac ?? 0) + (row.qt_vrac ?? 0),
    };
  }

  // Detecte un doublon (code, zone, chaine, article_id) A L'INTERIEUR de ce
  // meme Save/Dispatch (pas contre des lignes deja en base) qui aurait
  // survecu a la fusion ci-dessus (cas non prevu) - un vrai conflit de ce
  // genre est deterministe (le meme code se regenere identique a chaque
  // tentative), donc retenter ne resoudra jamais rien : on le signale
  // immediatement avec le detail exact plutot que d'epuiser les 6
  // tentatives pour rien.
  const seenCodeZoneChaine = new Map<string, string[]>();
  for (const row of dispatcherPayload) {
    if (!row.code) continue;
    const key = `${row.code}::${row.zone}::${row.chaine}::${row.article_id}`;
    const list = seenCodeZoneChaine.get(key) ?? [];
    list.push(row.produit || "?");
    seenCodeZoneChaine.set(key, list);
  }
  const internalDuplicates = [...seenCodeZoneChaine.entries()].filter(([, produits]) => produits.length > 1);
  if (internalDuplicates.length > 0) {
    const detail = internalDuplicates
      .map(([key, produits]) => `${key} (${produits.join(" + ")})`)
      .join(" ; ");
    throw new Error(
      `Ce programme genere 2 fois le meme code sur la meme chaine avant meme d'enregistrer (bug de repartition, pas une collision entre 2 utilisateurs) : ${detail}`
    );
  }

  const codesBySourceIndex = new Map<number, string[]>();
  const detailBySourceIndex = new Map<number, { code: string; qt_vrac: number | null; qt_carton: number | null }[]>();
  const rawDetailBySourceIndex = new Map<
    number,
    { code: string; qt_vrac: number | null; qt_carton: number | null }[]
  >();
  draftRows.forEach((row, index) => {
    const code = codesByRowIndex.get(index);
    if (!code) return;
    const list = rawDetailBySourceIndex.get(row.sourceIndex) ?? [];
    list.push({ code, qt_vrac: row.qtVrac, qt_carton: row.qtCarton });
    rawDetailBySourceIndex.set(row.sourceIndex, list);
  });

  // generateAutoCodes assigne normalement un code UNIQUE par batchKey, mais
  // un meme code peut rarement se retrouver assigne a 2 batchKeys distincts
  // de la meme ligne source (cas de repartition non prevu, meme famille de
  // bug que la fusion zone+chaine+article_id sur dispatcherPayload plus
  // haut). dispatcherPayload fusionne deja ce cas silencieusement, mais
  // numero_lot_detail/numero_lot (ecrits sur programme_lignes juste apres)
  // gardaient jusqu'ici le doublon brut - le Dashboard/les rapports
  // affichaient alors 2 fois le meme code avec chacun sa propre quantite,
  // ET la Fabrication/Conditionnement saisissait la production 2 fois (une
  // fois par ligne visible), doublant le total reel (bug reel confirme :
  // PD56 AZAAO001V, PD58 ADG5557). Fusionne ici de la meme facon
  // (vrac/carton additionnes) avant l'ecriture, jamais de doublon par code
  // dans le detail d'une meme ligne.
  for (const [sourceIndex, rawList] of rawDetailBySourceIndex.entries()) {
    const mergedByCode = new Map<string, { code: string; qt_vrac: number | null; qt_carton: number | null }>();
    for (const entry of rawList) {
      const existing = mergedByCode.get(entry.code);
      if (!existing) {
        mergedByCode.set(entry.code, { ...entry });
        continue;
      }
      existing.qt_vrac = (existing.qt_vrac ?? 0) + (entry.qt_vrac ?? 0);
      existing.qt_carton = (existing.qt_carton ?? 0) + (entry.qt_carton ?? 0);
    }
    const mergedList = [...mergedByCode.values()];
    detailBySourceIndex.set(sourceIndex, mergedList);
    codesBySourceIndex.set(
      sourceIndex,
      mergedList.map((entry) => entry.code)
    );
  }

  return { dispatcherPayload, codesBySourceIndex, detailBySourceIndex };
}
