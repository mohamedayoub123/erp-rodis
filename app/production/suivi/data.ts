import { cache } from "react";
import { supabaseServer } from "@/lib/supabase-server";
import { codesNumerotes } from "@/lib/document-numbers";
import { groupCartonEntriesByLigne, computeProduitParCode } from "./calcul";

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
  // Reduit le nombre de lignes rapatriees quand seule une periode precise est utile (ex: charge generale de Cout Reel, qui ne regarde jamais
  // plus que les mois de l'article demande) - jamais applique quand l'appelant a besoin de tout l'historique (dateRange omis).
  return lireEntreesParLignes<CartonEntryRow>("production_carton_entries", ligneIds, dateRange);
}

// Les trois lectures d'entrees (cartons, vrac, emballage) se font par paquets de numeros de ligne : toute la liste d'un coup (2 500 numeros et
// plus = adresse de requete trop longue) faisait echouer la lecture, et l'erreur etait avalee - aucune entree n'etait lue, donc le reste a
// conditionner / emballer d'un programme valait tout son programme et les "en cours" des produits etaient gonfles (le PDP n'envoyait plus
// que ce qui n'avait pas de programme en cours). Meme correction que fetchAllCodeTermineRows.
const PAQUET_LIGNES = 500;
async function lireEntreesParLignes<T extends { id: number; date_jour: string }>(
  table: "production_carton_entries" | "production_vrac_entries" | "production_emballage_entries",
  ligneIds?: number[],
  dateRange?: { from: string; toExclusive: string }
): Promise<T[]> {
  if (ligneIds && ligneIds.length === 0) return [];

  const paquets: (number[] | undefined)[] = [];
  if (ligneIds) for (let debut = 0; debut < ligneIds.length; debut += PAQUET_LIGNES) paquets.push(ligneIds.slice(debut, debut + PAQUET_LIGNES));
  else paquets.push(undefined);

  const rows: T[] = [];
  const pageSize = 1000;
  for (const paquet of paquets) {
    let from = 0;
    while (true) {
      let query = supabaseServer.from(table).select("id, programme_ligne_id, code, quantite, date_jour");
      if (paquet) query = query.in("programme_ligne_id", paquet);
      if (dateRange) query = query.gte("date_jour", dateRange.from).lt("date_jour", dateRange.toExclusive);

      const { data, error } = await query
        .order("date_jour", { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + pageSize - 1);

      if (error) break;

      const chunk = (data ?? []) as unknown as T[];
      rows.push(...chunk);

      if (chunk.length < pageSize) break;
      from += pageSize;
    }
  }

  // Meme ordre qu'une lecture en une seule fois (par date puis par numero)
  if (paquets.length > 1) rows.sort((a, b) => (a.date_jour < b.date_jour ? -1 : a.date_jour > b.date_jour ? 1 : a.id - b.id));
  return rows;
}

export async function fetchAllVracEntries(ligneIds?: number[]): Promise<VracEntryRow[]> {
  return lireEntreesParLignes<VracEntryRow>("production_vrac_entries", ligneIds);
}

export async function fetchAllEmballageEntries(ligneIds?: number[]): Promise<EmballageEntryRow[]> {
  return lireEntreesParLignes<EmballageEntryRow>("production_emballage_entries", ligneIds);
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

// Le meme "reste a conditionner / emballer", mais detaille par CODE de lot (un code = un PD, voir buildPdLabelByCode) : sert au filtre par PD du
// programme en cours (Commandes par type, Stock restant par type).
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
