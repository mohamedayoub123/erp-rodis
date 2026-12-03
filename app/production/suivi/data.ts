import { cache } from "react";
import { supabaseServer } from "@/lib/supabase-server";
import { codesNumerotes } from "@/lib/document-numbers";

export type ProgrammeLigneRow = {
  id: number;
  groupe_id: number;
  zone: string;
  chaine: string;
  article_id: number | null;
  produit: string | null;
  qt_carton: number | null;
  vrac_a_fabriquer: number | null;
  plateforme: string | null;
  date_jour: string;
  created_at: string;
  vrac_termine: boolean;
  vrac_termine_date: string | null;
  carton_termine: boolean;
  carton_termine_date: string | null;
  emballage_termine: boolean;
  emballage_termine_date: string | null;
  numero_lot: string | null;
  numero_lot_detail: { code: string; qt_vrac: number | null; qt_carton: number | null }[] | null;
  programme_termine: boolean;
  programme_termine_date: string | null;
  // "MB6598/AYOUB" : numero MB du programme (le meme numero est dans la remarque des Transfer Orders, ex "PLASTIQUE MB-6598"), puis qui l'a cree
  programe: string | null;
  // true = programme confirme sur Ravitailleur par ligne ; sinon c'est encore un brouillon (voir fetchAllProgrammeLignes)
  confirme_production?: boolean | null;
};

export type CartonEntryRow = {
  id: number;
  programme_ligne_id: number;
  code: string;
  quantite: number;
  date_jour: string;
};

export type VracEntryRow = {
  id: number;
  programme_ligne_id: number;
  code: string;
  quantite: number;
  date_jour: string;
};

export type EmballageEntryRow = {
  id: number;
  programme_ligne_id: number;
  code: string;
  quantite: number;
  date_jour: string;
};

// activeOnly: restreint a "programme_termine" false/NULL au niveau de la
// requete - le Dashboard et le Calendrier n'affichent jamais les lignes
// terminees (meme filtre applique cote JS depuis toujours), donc autant
// eviter de rapatrier des annees de lignes terminees a chaque chargement/
// auto-refresh. sinceDate: borne la fenetre a une date de debut - utilise
// par Rapport Ecarts en vue par defaut (sans recherche) pour eviter de
// rapatrier des annees d'historique a chaque chargement ; une recherche
// explicite (code/PD) repasse sans cette borne pour retrouver du vieux.
// confirmedOnly: n'affiche que les programmes valides via le Save de
// Ravitailleur par ligne (confirme_production=true) - un programme juste
// saisi depuis "Programme par ligne" reste visible/ajustable sur
// Ravitailleur mais ne doit pas encore apparaitre sur le Dashboard/
// Calendrier tant qu'il n'a pas ete confirme.
export async function fetchAllProgrammeLignes(options?: {
  activeOnly?: boolean;
  sinceDate?: string;
  confirmedOnly?: boolean;
}): Promise<{
  rows: ProgrammeLigneRow[];
  error: string | null;
}> {
  const rows: ProgrammeLigneRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    let query = supabaseServer
      .from("programme_lignes")
      .select(
        "id, groupe_id, zone, chaine, article_id, produit, qt_carton, vrac_a_fabriquer, plateforme, date_jour, created_at, vrac_termine, vrac_termine_date, carton_termine, carton_termine_date, emballage_termine, emballage_termine_date, numero_lot, numero_lot_detail, programme_termine, programme_termine_date, programe, confirme_production"
      )
      // Lignes marquees "erreur de saisie" (voir scripts/sql/exclude_pd1_pd2_bad_data.sql)
      // - masquees des rapports/suivi sans rien supprimer (stock et
      // commandes deja livrees qui citent ces codes restent intacts).
      .eq("exclu_rapports", false);

    if (options?.activeOnly) {
      query = query.or("programme_termine.eq.false,programme_termine.is.null");
    }

    if (options?.confirmedOnly) {
      query = query.eq("confirme_production", true);
    }

    if (options?.sinceDate) {
      query = query.gte("date_jour", options.sinceDate);
    }

    const { data, error } = await query
      .order("date_jour", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + pageSize - 1);

    if (error) return { rows, error: error.message };

    const chunk = (data ?? []) as ProgrammeLigneRow[];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return { rows, error: null };
}

// ligneIds: restreint aux lignes de programme donnees (ex: seulement les
// lignes actives du Dashboard) - evite de rapatrier des annees d'entrees
// pour des lignes deja terminees et jamais affichees. Sans argument,
// comportement inchange (tout l'historique, utilise par Rapport Ecarts).
export async function fetchAllCartonEntries(
  ligneIds?: number[],
  dateRange?: { from: string; toExclusive: string }
): Promise<CartonEntryRow[]> {
  if (ligneIds && ligneIds.length === 0) return [];

  const rows: CartonEntryRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    let query = supabaseServer
      .from("production_carton_entries")
      .select("id, programme_ligne_id, code, quantite, date_jour");

    if (ligneIds) {
      query = query.in("programme_ligne_id", ligneIds);
    }
    // Reduit le nombre de lignes rapatriees quand seule une periode precise
    // est utile (ex: charge generale de Cout Reel, qui ne regarde jamais
    // plus que les mois de l'article demande) - jamais applique quand
    // l'appelant a besoin de tout l'historique (dateRange omis).
    if (dateRange) {
      query = query.gte("date_jour", dateRange.from).lt("date_jour", dateRange.toExclusive);
    }

    const { data, error } = await query
      .order("date_jour", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) break;

    const chunk = (data ?? []) as CartonEntryRow[];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

export async function fetchAllVracEntries(ligneIds?: number[]): Promise<VracEntryRow[]> {
  if (ligneIds && ligneIds.length === 0) return [];

  const rows: VracEntryRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    let query = supabaseServer
      .from("production_vrac_entries")
      .select("id, programme_ligne_id, code, quantite, date_jour");

    if (ligneIds) {
      query = query.in("programme_ligne_id", ligneIds);
    }

    const { data, error } = await query
      .order("date_jour", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) break;

    const chunk = (data ?? []) as VracEntryRow[];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

export async function fetchAllEmballageEntries(ligneIds?: number[]): Promise<EmballageEntryRow[]> {
  if (ligneIds && ligneIds.length === 0) return [];

  const rows: EmballageEntryRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    let query = supabaseServer
      .from("production_emballage_entries")
      .select("id, programme_ligne_id, code, quantite, date_jour");

    if (ligneIds) {
      query = query.in("programme_ligne_id", ligneIds);
    }

    const { data, error } = await query
      .order("date_jour", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) break;

    const chunk = (data ?? []) as EmballageEntryRow[];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}


// Une ligne "Programme par ligne" decoupee en plusieurs lots stocke ses
// codes joints dans numero_lot ("MB5, MB6, MB7") avec le total combine, et
// leur repartition qt_vrac/qt_carton figee au moment du Save dans
// numero_lot_detail (voir performProgrammeLigneSave) - cette fonction
// retourne la ligne telle quelle si elle n'a qu'un seul lot, sinon la
// divise en une ligne d'affichage par lot (son propre code + sa propre
// quantite prevue). numero_lot_detail est fige au Save et ne depend donc
// PAS de l'etat courant de programme_dispatcher_lignes (qui n'est qu'un
// instantane de la production EN COURS, vide et reecrit des qu'un Save
// ulterieur touche la meme zone/chaine, meme pour une tout autre ligne) -
// l'eclatement reste donc fiable indefiniment, meme longtemps apres que le
// Dispatcher soit passe a autre chose.
// Le "deja produit" n'est suivi qu'au niveau de la ligne combinee (pas par
// lot) - produitTotal est donc reparti en cascade sur les lots dans leur
// ordre d'apparition (le lot 1 se remplit avant le lot 2, etc., comme sur
// la vraie chaine de production), pour que "Restant" par ligne d'affichage
// reste coherent avec la quantite prevue affichee sur cette meme ligne au
// lieu de reprendre le restant combine des 3 lots.
export function splitLigneIntoDisplayRows<
  T extends {
    id: number;
    numero_lot: string | null;
    numero_lot_detail: { code: string; qt_vrac: number | null; qt_carton: number | null }[] | null;
  },
>(
  ligne: T,
  quantityField: "qt_vrac" | "qt_carton",
  produitTotal: number
): (T & { displayCode: string; displayQuantite: number | null; displayRestant: number | null })[] {
  const codes = (ligne.numero_lot || "")
    .split(",")
    .map((code) => code.trim())
    .filter(Boolean);

  const detail = ligne.numero_lot_detail ?? [];

  // Sans detail fige (ligne enregistree avant l'ajout de numero_lot_detail,
  // ou lot unique) on revient a l'affichage combine plutot que d'afficher
  // une repartition fausse ou incomplete.
  if (codes.length <= 1 || detail.length !== codes.length) {
    return [{ ...ligne, displayCode: ligne.numero_lot || "-", displayQuantite: null, displayRestant: null }];
  }

  let remainingProduit = produitTotal;

  return detail.map((entry) => {
    const batchQuantite = Number(entry[quantityField] ?? 0);
    const consumed = Math.min(batchQuantite, Math.max(0, remainingProduit));
    remainingProduit -= consumed;

    return {
      ...ligne,
      displayCode: entry.code || "-",
      // Un code sans quantite propre vaut 0 : null voudrait dire "reprendre le total de la ligne" (affichage combine, voir plus haut),
      // ce qui ferait compter la ligne entiere une 2eme fois pour ce code.
      displayQuantite: entry[quantityField] ?? 0,
      displayRestant: batchQuantite - consumed,
    };
  });
}

export function groupCartonEntriesByLigne(
  entries: (CartonEntryRow | VracEntryRow | EmballageEntryRow)[]
): Map<number, (CartonEntryRow | VracEntryRow | EmballageEntryRow)[]> {
  const map = new Map<number, (CartonEntryRow | VracEntryRow | EmballageEntryRow)[]>();
  for (const entry of entries) {
    const list = map.get(entry.programme_ligne_id) ?? [];
    list.push(entry);
    map.set(entry.programme_ligne_id, list);
  }
  return map;
}

// Repartit le produit (carton ou emballage) d'une ligne ENTRE SES CODES -
// depuis que Conditionnement/Emballage scopent chaque saisie par code (voir
// upsertRapport), une entree recente porte deja le bon code et peut etre
// sommee directement par code. Une ligne jamais retouchee depuis cet ajout
// (toutes ses entrees encore en code "" partage) retombe sur l'ancienne
// repartition en cascade (le 1er code se remplit avant le 2eme, etc.) pour
// ne pas perdre l'affichage historique. Un melange (certains codes deja
// scopes, d'autres pas) ne devrait plus arriver pour une ligne donnee une
// fois qu'un premier Save par code a eu lieu, chaque code repassant alors
// par la case per-code definitivement.
export function computeProduitParCode(
  entries: { code: string; quantite: number }[],
  codes: string[],
  prevuParCode: (code: string) => number
): Map<string, number> {
  const result = new Map<string, number>();
  const hasCodeSpecificEntries = entries.some((entry) => entry.code);

  if (hasCodeSpecificEntries) {
    for (const code of codes) {
      const sum = entries
        .filter((entry) => entry.code === code)
        .reduce((total, entry) => total + Number(entry.quantite), 0);
      result.set(code, sum);
    }
    return result;
  }

  const total = entries.reduce((total, entry) => total + Number(entry.quantite), 0);
  let remaining = total;
  for (const code of codes) {
    const consumed = Math.min(prevuParCode(code), Math.max(0, remaining));
    result.set(code, consumed);
    remaining -= consumed;
  }
  return result;
}

// Associe chaque code deja enregistre dans "Historique Programme
// Dispatcher" au numero PD (PD1, PD2...) du groupe ou il a ete enregistre -
// meme principe de rang que sur la page historique elle-meme. Un code peut
// ne correspondre a aucun PD si sa zone n'a jamais ete "enregistree" depuis
// la page Ravitailleur/Programme Dispatcher.
export async function buildPdLabelByCode(): Promise<Map<string, string>> {
  type HistoryCodeRow = { groupe_id: number | null; code: string | null; created_at: string };
  const rows: HistoryCodeRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("programme_dispatcher_history")
      .select("groupe_id, code, created_at")
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) break;

    const chunk = (data ?? []) as HistoryCodeRow[];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  const earliestByGroup = new Map<number, string>();
  for (const row of rows) {
    if (row.groupe_id === null) continue;
    const current = earliestByGroup.get(row.groupe_id);
    if (!current || new Date(row.created_at).getTime() < new Date(current).getTime()) {
      earliestByGroup.set(row.groupe_id, row.created_at);
    }
  }

  // Numero PD permanent (voir lib/document-numbers.ts) - supprimer un PD ne
  // decale plus les autres.
  const pdLabelByGroup = await codesNumerotes(
    "PD",
    [...earliestByGroup.entries()]
      .sort((a, b) => new Date(a[1]).getTime() - new Date(b[1]).getTime() || a[0] - b[0])
      .map(([groupeId]) => ({ refId: groupeId }))
  );

  const pdLabelByCode = new Map<string, string>();
  for (const row of rows) {
    if (!row.code || row.groupe_id === null) continue;
    const label = pdLabelByGroup.get(row.groupe_id);
    if (label) pdLabelByCode.set(row.code, label);
  }

  return pdLabelByCode;
}

// "numero_lot" peut contenir plusieurs codes ("AA2366VI/E, AA2367VI/E") si
// la ligne a ete decoupee en plusieurs lots - on retourne le/les PD trouves.
export function pdLabelsForNumeroLot(
  numeroLot: string | null,
  pdLabelByCode: Map<string, string>
): string {
  if (!numeroLot) return "-";
  const codes = numeroLot.split(",").map((code) => code.trim()).filter(Boolean);
  const labels = [...new Set(codes.map((code) => pdLabelByCode.get(code)).filter(Boolean))] as string[];
  return labels.length > 0 ? labels.join(", ") : "-";
}

export type CodeTermineRow = {
  programme_ligne_id: number;
  code: string;
  stage: "vrac" | "carton" | "emballage";
  utilisateur?: string | null;
  termine_date?: string | null;
};

export async function fetchAllCodeTermineRows(ligneIds: number[]): Promise<CodeTermineRow[]> {
  if (ligneIds.length === 0) return [];

  const rows: CodeTermineRow[] = [];
  const pageSize = 1000;
  // Par paquets de numeros de ligne : toute la liste d'un coup (3000 numeros et
  // plus = adresse de requete trop longue) faisait echouer la lecture, et
  // l'erreur etait avalee - aucun "Fin programme" par code n'etait lu, donc
  // tous les "Termine Manuel" disparaissaient des rapports qui lisent tout
  // l'historique.
  const paquetTaille = 500;

  for (let debut = 0; debut < ligneIds.length; debut += paquetTaille) {
    const paquet = ligneIds.slice(debut, debut + paquetTaille);
    let from = 0;

    while (true) {
      const { data, error } = await supabaseServer
        .from("production_code_termine")
        .select("programme_ligne_id, code, stage, utilisateur, termine_date")
        .in("programme_ligne_id", paquet)
        .order("id", { ascending: true })
        .range(from, from + pageSize - 1);

      if (error) break;

      const chunk = (data ?? []) as CodeTermineRow[];
      rows.push(...chunk);

      if (chunk.length < pageSize) break;
      from += pageSize;
    }
  }

  return rows;
}

export type ArticleKgFactor = { pieceParCarton: number | null; contenance: number | null };

// Facteurs de conversion carton -> kg (piece_par_carton, contenance) pour un
// lot d'article_id donne - utilise par Rapport Balance Matiere pour
// convertir "Carton fabrique" (unites) en kg comparable au vrac fabrique.
// contenance est deja stocke en kg par piece (verifie sur des exemples
// reels), donc: kg = nb_carton * piece_par_carton * contenance, sans
// conversion d'unite supplementaire.
export async function fetchArticleKgFactorsByIds(
  articleIds: (number | null)[]
): Promise<Map<number, ArticleKgFactor>> {
  const result = new Map<number, ArticleKgFactor>();
  const uniqueIds = [...new Set(articleIds.filter((id): id is number => typeof id === "number"))];
  if (uniqueIds.length === 0) return result;

  const chunkSize = 500;
  for (let i = 0; i < uniqueIds.length; i += chunkSize) {
    const chunk = uniqueIds.slice(i, i + chunkSize);
    const { data, error } = await supabaseServer
      .from("articles")
      .select("id, piece_par_carton, contenance")
      .in("id", chunk);

    if (error) continue;

    for (const row of (data ?? []) as {
      id: number;
      piece_par_carton: number | null;
      contenance: number | null;
    }[]) {
      result.set(row.id, { pieceParCarton: row.piece_par_carton, contenance: row.contenance });
    }
  }

  return result;
}

export type ArticleGammeInfo = { gamme: string | null; typeArticle: string | null };

// Gamme/type d'un lot d'article_id donne - utilise par Rapport Carton par
// Gamme pour regrouper le carton fabrique par gamme au lieu de par code.
export async function fetchArticleGammeInfoByIds(
  articleIds: (number | null)[]
): Promise<Map<number, ArticleGammeInfo>> {
  const result = new Map<number, ArticleGammeInfo>();
  const uniqueIds = [...new Set(articleIds.filter((id): id is number => typeof id === "number"))];
  if (uniqueIds.length === 0) return result;

  const chunkSize = 500;
  for (let i = 0; i < uniqueIds.length; i += chunkSize) {
    const chunk = uniqueIds.slice(i, i + chunkSize);
    const { data, error } = await supabaseServer.from("articles").select("id, gamme, type_article").in("id", chunk);

    if (error) continue;

    for (const row of (data ?? []) as { id: number; gamme: string | null; type_article: string | null }[]) {
      result.set(row.id, { gamme: row.gamme, typeArticle: row.type_article });
    }
  }

  return result;
}

// Nom actuel de chaque article (articles.nom_article), par id. Une ligne de programme garde le nom ecrit le jour de sa creation
// ("Creme Dr Johnson 50grs", "EDT ... BLOSSIM 60ML") alors que le Tableau de commande range tout sous le nom de l'article
// ("CREME DR JOHNSON 50GR", "... BLOSSOM ...") : rattacher par l'id evite qu'un programme en cours ne soit pas retrouve a cause
// d'une petite difference d'ecriture.
export async function fetchNomsArticlesParId(articleIds: (number | null)[]): Promise<Map<number, string>> {
  const result = new Map<number, string>();
  const uniqueIds = [...new Set(articleIds.filter((id): id is number => typeof id === "number" && id > 0))];
  const chunkSize = 500;
  for (let i = 0; i < uniqueIds.length; i += chunkSize) {
    const { data, error } = await supabaseServer
      .from("articles")
      .select("id, nom_article")
      .in("id", uniqueIds.slice(i, i + chunkSize));
    if (error) continue;
    for (const row of (data ?? []) as { id: number; nom_article: string | null }[]) {
      if (row.nom_article) result.set(row.id, row.nom_article);
    }
  }
  return result;
}

function normalizeArticleNameForRestant(value: string | null) {
  return (value || "").replace(/ /g, "").trim().toUpperCase();
}

// Quantite encore a produire (Conditionnement + Emballage cumules, codes
// deja "Fin programme" exclus) par nom d'article normalise - meme calcul
// que les colonnes "Restant" du Dashboard Production, mais agrege par
// article pour les rapports qui n'ont pas besoin du detail par
// ligne/code (ex: Tableau de commande).
export async function fetchRestantConditionnementEmballageByArticle(): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  // Meme additions, dans le meme ordre, que quand le calcul etait fait ici : le total par article ne change pas
  for (const detail of await fetchRestantConditionnementEmballageParCode()) {
    result.set(detail.articleKey, (result.get(detail.articleKey) ?? 0) + detail.restant);
  }
  return result;
}

// Le meme "reste a conditionner / emballer", mais detaille par CODE de lot (un code = un PD, voir buildPdLabelByCode) : sert au filtre par PD du
// programme en cours (Commandes par type, Stock restant par type). fetchRestantConditionnementEmballageByArticle en est la somme par article.
export type RestantParCode = { articleKey: string; code: string; ligneId: number; restant: number };

// Avancement de chaque CODE de chaque ligne de programme en cours (programme confirme, pas termine), restant ou non : c'est la lecture unique dont
// partent le "reste a conditionner / emballer" ci-dessous ET le calcul des TI deja faits pour un programme (lib/ti-programmes.ts) - memoisee le temps
// d'une requete (cache de React), donc lue une seule fois meme quand une page utilise les deux. cartonRestant / emballageRestant sont les restants
// EFFECTIFS : 0 quand le code est termine a cette etape ou quand il reste moins de 1.
export type AvancementCode = {
  ligneId: number;
  articleId: number | null;
  articleKey: string;
  programe: string | null;
  // date de production de la ligne (programme_lignes.date_jour, "aaaa-mm-jj")
  dateJour: string;
  code: string;
  cartonPrevu: number;
  cartonProduit: number;
  cartonTermine: boolean;
  cartonRestant: number;
  emballageRestant: number;
};

export const lireAvancementProgrammes = cache(async (): Promise<AvancementCode[]> => {
  const details: AvancementCode[] = [];

  const { rows: allLignes } = await fetchAllProgrammeLignes({ activeOnly: true, confirmedOnly: true });
  const activeLigneIds = allLignes.map((ligne) => ligne.id);

  const [cartonEntries, emballageEntries, codeTermineRows, nomArticleParId] = await Promise.all([
    fetchAllCartonEntries(activeLigneIds),
    fetchAllEmballageEntries(activeLigneIds),
    fetchAllCodeTermineRows(activeLigneIds),
    fetchNomsArticlesParId(allLignes.map((ligne) => ligne.article_id)),
  ]);

  const terminatedCodes = new Set(
    codeTermineRows.map((row) => `${row.programme_ligne_id}::${row.code}::${row.stage}`)
  );
  function isCodeTerminated(
    ligneId: number,
    code: string,
    stage: "carton" | "emballage",
    codeCount: number,
    legacyLigneFlag: boolean
  ) {
    if (terminatedCodes.has(`${ligneId}::${code}::${stage}`)) return true;
    return codeCount <= 1 && legacyLigneFlag;
  }

  const cartonByLigne = groupCartonEntriesByLigne(cartonEntries) as Map<
    number,
    { code: string; quantite: number }[]
  >;
  const emballageByLigne = groupCartonEntriesByLigne(emballageEntries) as Map<
    number,
    { code: string; quantite: number }[]
  >;

  for (const ligne of allLignes) {
    if (ligne.programme_termine) continue;

    const articleKey = normalizeArticleNameForRestant(
      (ligne.article_id ? nomArticleParId.get(ligne.article_id) : null) ?? ligne.produit
    );
    if (!articleKey) continue;

    const rawCodes = (ligne.numero_lot || "").split(",").map((c) => c.trim()).filter(Boolean);
    const detail = ligne.numero_lot_detail ?? [];
    const hasDetail = rawCodes.length > 1 && detail.length === rawCodes.length;
    const codes = rawCodes.length > 0 ? rawCodes : [ligne.numero_lot || "-"];

    const cartonPrevuByCode = new Map<string, number>();
    if (hasDetail) {
      for (const entry of detail) {
        cartonPrevuByCode.set(entry.code, Number(entry.qt_carton ?? 0));
      }
    } else {
      for (const code of codes) {
        cartonPrevuByCode.set(code, ligne.qt_carton ?? 0);
      }
    }

    const cartonEntriesForLigne = cartonByLigne.get(ligne.id) ?? [];
    const emballageEntriesForLigne = emballageByLigne.get(ligne.id) ?? [];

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
      const cartonPrevu = cartonPrevuByCode.get(code) ?? 0;
      const cartonProduit = cartonProduitByCode.get(code) ?? 0;
      const cartonRestant = cartonPrevu - cartonProduit;
      const emballagePrevu = cartonProduit;
      const emballageProduit = emballageProduitByCode.get(code) ?? 0;
      const emballageRestant = emballagePrevu - emballageProduit;

      const cartonTermine = isCodeTerminated(ligne.id, code, "carton", codes.length, ligne.carton_termine);
      details.push({
        ligneId: ligne.id,
        articleId: ligne.article_id,
        articleKey,
        programe: ligne.programe ?? null,
        dateJour: ligne.date_jour,
        code,
        cartonPrevu,
        cartonProduit,
        cartonTermine,
        cartonRestant: !cartonTermine && cartonRestant >= 1 ? cartonRestant : 0,
        emballageRestant:
          !isCodeTerminated(ligne.id, code, "emballage", codes.length, ligne.emballage_termine) &&
          emballagePrevu > 0 &&
          emballageRestant >= 1
            ? emballageRestant
            : 0,
      });
    }
  }

  return details;
});

export async function fetchRestantConditionnementEmballageParCode(): Promise<RestantParCode[]> {
  const details: RestantParCode[] = [];

  // Memes additions, dans le meme ordre, que quand le calcul etait fait ici : le total par article ne change pas
  for (const avancement of await lireAvancementProgrammes()) {
    let restant = 0;
    if (avancement.cartonRestant > 0) restant += avancement.cartonRestant;
    if (avancement.emballageRestant > 0) restant += avancement.emballageRestant;
    if (restant > 0) {
      details.push({ articleKey: avancement.articleKey, code: avancement.code, ligneId: avancement.ligneId, restant });
    }
  }

  return details;
}

export function formatDate(value: string | null) {
  if (!value) return "-";
  const date = new Date(value);
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = date.getFullYear();
  return `${day}-${month}-${year}`;
}

export function formatQty(value: number) {
  return Math.round(value * 100) / 100;
}
