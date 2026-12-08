// Les lectures de la page d'une commande.

import { supabaseServer } from "@/lib/supabase-server";
import { fetchAllRowsParallel } from "@/lib/fetch-all-rows-parallel";
import { monthsBetween } from "@/lib/dates";
import { COMPTE_CLIENTS } from "@/lib/comptabilite";

export type CommandeDetailRow = {
  id: number;
  numero_proforma: string;
  client: string;
  statut: string;
  commentaire: string | null;
  mode_chargement: string | null;
  type_tc: string | null;
  created_at: string | null;
  commande_lignes:
    | {
        id: number;
        article_id: number;
        quantite_demandee: number;
        qt_non_dispo_total: number | null;
        qt_non_dispo_2_mois: number | null;
        qt_non_dispo_4_mois: number | null;
        qt_non_dispo_6_mois: number | null;
        articles:
          | { nom_article: string | null; type_article: string | null; gamme: string | null }
          | { nom_article: string | null; type_article: string | null; gamme: string | null }[]
          | null;
      }[]
    | null;
};

export type FifoResultRow = {
  id: number;
  commande_ligne_id: number;
  article_id: number;
  numero_lot: string | null;
  date_fabrication: string | null;
  chambre: string | null;
  quantite_chargee: number;
  preparateur: string | null;
  regle_appliquee: string | null;
  articles: { nom_article: string | null } | { nom_article: string | null }[] | null;
};

export type CommandePaiementRow = {
  id: number;
  montant: number;
  compte_code: string;
  date_paiement: string;
  reference: string | null;
};

function normalizeClientName(value: string) {
  return value.replace(/ /g, "").trim().toUpperCase();
}

// Certains clients importes en masse ont un client_normalise qui garde les
// espaces (ex: "IPP SARL") au lieu de la convention utilisee par le
// formulaire "Ajouter client" (espaces retires: "IPPSARL") - on essaie donc
// plusieurs formes avant d'abandonner.
export async function findClientPays(clientName: string) {
  const trimmed = (clientName || "").trim();

  if (!trimmed) {
    return "";
  }

  const attempts = [
    supabaseServer
      .from("clients")
      .select("pays")
      .eq("client_normalise", normalizeClientName(trimmed))
      .maybeSingle(),
    supabaseServer
      .from("clients")
      .select("pays")
      .eq("client_normalise", trimmed.toUpperCase())
      .maybeSingle(),
    supabaseServer.from("clients").select("pays").ilike("nom_client", trimmed).maybeSingle(),
  ];

  for (const attempt of attempts) {
    const { data } = await attempt;
    const pays = (data as { pays: string | null } | null)?.pays;

    if (pays && pays.trim()) {
      return pays.trim();
    }
  }

  return "";
}

type LotMovementAvailabilityRow = {
  id: number;
  article_id: number;
  numero_lot: string | null;
  code_normalise: string | null;
  date_fabrication: string | null;
  qte_entree: number | null;
  qte_sortie: number | null;
};

type ArticleAvailability = {
  total: number;
  twoMonths: number;
  fourMonths: number;
  sixMonths: number;
};

// Le solde d'un lot (article_id + code_normalise/numero_lot) doit etre
// additionne sur TOUTES ses lignes avant de regarder son age - sinon une
// grosse entree ancienne (solde d'ouverture importe en vrac, date factice)
// et les sorties recentes qui la consomment tombent dans des tranches
// d'age differentes et faussent le calcul (une tranche peut meme devenir
// negative). Regle "plus ancienne date gagne" pour la date representative,
// comme partout ailleurs dans l'app.
export async function getArticleAvailabilityMap(articleIds: number[]) {
  if (articleIds.length === 0) {
    return new Map<number, ArticleAvailability>();
  }

  // Sans ordre explicite, Postgres ne garantit pas un ordre stable entre 2
  // pages - sur une table aussi grosse et active que lots_stock (ecritures
  // concurrentes constantes par d'autres commandes pendant la lecture), des
  // lignes pouvaient silencieusement passer entre 2 pages et ne jamais etre
  // comptees. Confirme concretement sur le code AA3776 : ses 2 lignes de
  // SORTIE (26 + 297 = 323) disparaissaient, laissant seulement les 2
  // lignes d'ENTREE (26 + 297 = 323 aussi) - d'ou un "323 disponible"
  // affiche alors que le stock reel net etait 0. order("id") donne un tri
  // stable et unique, donc une pagination toujours complete (fetchAllRowsParallel
  // lance les pages en parallele mais chacune reste triee/decoupee par id).
  const rows = await fetchAllRowsParallel<LotMovementAvailabilityRow>(
    () =>
      supabaseServer
        .from("lots_stock")
        .select("id", { count: "exact", head: true })
        .in("article_id", articleIds),
    (from, to) =>
      supabaseServer
        .from("lots_stock")
        .select("id, article_id, numero_lot, code_normalise, date_fabrication, qte_entree, qte_sortie")
        .in("article_id", articleIds)
        .order("id", { ascending: true })
        .range(from, to)
  );

  const lotBalances = new Map<
    string,
    { article_id: number; qty: number; date_fabrication: string | null }
  >();

  for (const row of rows) {
    const key = `${row.article_id}::${String(row.code_normalise || row.numero_lot || "").trim().toUpperCase()}`;
    const current = lotBalances.get(key) ?? {
      article_id: row.article_id,
      qty: 0,
      date_fabrication: row.date_fabrication,
    };

    current.qty += Number(row.qte_entree ?? 0) - Number(row.qte_sortie ?? 0);

    if (
      row.date_fabrication &&
      (!current.date_fabrication ||
        new Date(row.date_fabrication).getTime() < new Date(current.date_fabrication).getTime())
    ) {
      current.date_fabrication = row.date_fabrication;
    }

    lotBalances.set(key, current);
  }

  const today = new Date();
  const availability = new Map<number, ArticleAvailability>();

  for (const lot of lotBalances.values()) {
    if (lot.qty <= 0) continue;

    const current = availability.get(lot.article_id) ?? {
      total: 0,
      twoMonths: 0,
      fourMonths: 0,
      sixMonths: 0,
    };

    current.total += lot.qty;

    if (lot.date_fabrication) {
      const ageMonths = monthsBetween(new Date(lot.date_fabrication), today);
      if (ageMonths <= 2) current.twoMonths += lot.qty;
      if (ageMonths <= 4) current.fourMonths += lot.qty;
      if (ageMonths <= 6) current.sixMonths += lot.qty;
    }

    availability.set(lot.article_id, current);
  }

  return availability;
}

type ClosestLotCandidate = {
  lot_stock_id: number;
  numero_lot: string;
  date_fabrication: string;
  qty: number;
};

// Pour un article clarifiant en mode container, seuls les lots <= 2 mois
// sont eligibles au FIFO. Quand il en manque, on propose ici les lots juste
// en dehors de cette fenetre (les plus proches de la limite) pour que
// l'utilisateur decide manuellement s'il les accepte via l'override FIFO.
export async function getClosestClarifiantDates(articleIds: number[]) {
  const byArticle = new Map<number, ClosestLotCandidate[]>();

  if (articleIds.length === 0) {
    return byArticle;
  }

  const { data, error } = await supabaseServer
    .from("lots_stock")
    .select("id, article_id, numero_lot, code_normalise, date_fabrication, qte_entree, qte_sortie")
    .in("article_id", articleIds)
    .not("date_fabrication", "is", null);

  if (error) {
    throw new Error(error.message);
  }

  const today = new Date();
  const byKey = new Map<
    string,
    {
      lot_stock_id: number;
      row_ids: number[];
      article_id: number;
      numero_lot: string;
      date_fabrication: string;
      qty: number;
    }
  >();

  for (const row of (data as
    | {
        id: number;
        article_id: number;
        numero_lot: string | null;
        code_normalise: string | null;
        date_fabrication: string | null;
        qte_entree: number | null;
        qte_sortie: number | null;
      }[]
    | null) ?? []) {
    if (!row.date_fabrication) continue;

    const lotLabel = (row.numero_lot || row.code_normalise || "").trim();
    const key = `${row.article_id}::${lotLabel.toUpperCase()}`;
    const current = byKey.get(key) ?? {
      lot_stock_id: row.id,
      row_ids: [],
      article_id: row.article_id,
      numero_lot: lotLabel,
      date_fabrication: row.date_fabrication,
      qty: 0,
    };

    current.qty += Number(row.qte_entree ?? 0) - Number(row.qte_sortie ?? 0);
    current.row_ids.push(row.id);

    // Le lot represente par sa date de fabrication la plus ancienne, meme
    // convention que le reste de l'app (la plus ancienne date gagne).
    if (new Date(row.date_fabrication).getTime() < new Date(current.date_fabrication).getTime()) {
      current.date_fabrication = row.date_fabrication;
      current.lot_stock_id = row.id;
    }

    byKey.set(key, current);
  }

  // Une partie (ou tout) d'un lot propose peut deja avoir ete confirmee
  // (fifo_resultats) - qu'il s'agisse du calcul automatique ou d'un clic
  // "Confirmer" precedent. Il faut soustraire ce qui est deja reserve avant
  // d'afficher/reproposer la quantite disponible, sinon la meme quantite
  // reste affichee comme "disponible" apres avoir ete utilisee.
  const allRowIds = [...byKey.values()].flatMap((lot) => lot.row_ids);
  const reservedByRowId = new Map<number, number>();

  if (allRowIds.length > 0) {
    const { data: reservedRows, error: reservedError } = await supabaseServer
      .from("fifo_resultats")
      .select("lot_stock_id, quantite_chargee")
      .in("lot_stock_id", allRowIds);

    if (reservedError) {
      throw new Error(reservedError.message);
    }

    for (const row of (reservedRows as { lot_stock_id: number | null; quantite_chargee: number }[] | null) ??
      []) {
      if (!row.lot_stock_id) continue;
      reservedByRowId.set(
        row.lot_stock_id,
        (reservedByRowId.get(row.lot_stock_id) ?? 0) + Number(row.quantite_chargee ?? 0)
      );
    }
  }

  for (const lot of byKey.values()) {
    const reserved = lot.row_ids.reduce((sum, id) => sum + (reservedByRowId.get(id) ?? 0), 0);
    const available = lot.qty - reserved;
    if (available <= 0) continue;

    const ageMonths = monthsBetween(new Date(lot.date_fabrication), today);
    if (ageMonths <= 2) continue;

    const list = byArticle.get(lot.article_id) ?? [];
    list.push({
      lot_stock_id: lot.lot_stock_id,
      numero_lot: lot.numero_lot || "-",
      date_fabrication: lot.date_fabrication,
      qty: available,
    });
    byArticle.set(lot.article_id, list);
  }

  for (const [articleId, list] of byArticle.entries()) {
    list.sort(
      (a, b) => new Date(b.date_fabrication).getTime() - new Date(a.date_fabrication).getTime()
    );
    byArticle.set(articleId, list);
  }

  return byArticle;
}

export async function fetchAllClientNamesForCommandeDetail() {
  const rows: { client: string | null }[] = [];
  let from = 0;
  const pageSize = 1000;

  // PostgREST plafonne chaque requete a ~1000 lignes quel que soit le
  // nombre demande - sans cette boucle, les clients au-dela du 1000e
  // etaient invisibles dans le datalist du formulaire d'edition.
  while (true) {
    const { data, error } = await supabaseServer.from("commandes").select("client").range(
      from,
      from + pageSize - 1
    );

    if (error) break;

    const chunk = (data as { client: string | null }[] | null) ?? [];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

// Montant facture pour cette commande = le debit du compte 411000 (Clients)
// sur l'ecriture de vente creee a la livraison (voir creerEcritureVente dans
// lib/ecriture-vente.ts, source_type "commande_vente") - meme jointure que
// lireLignesDuJournal dans app/comptabilite/lectures.ts. null tant
// que la commande n'a pas encore ete livree/facturee (aucune ecriture
// trouvee), jamais une erreur.
export async function fetchMontantFactureCommande(commandeId: number): Promise<number | null> {
  const { data: ecritureVente } = await supabaseServer
    .from("ecritures_comptables")
    .select("id")
    .eq("source_type", "commande_vente")
    .eq("source_id", String(commandeId))
    .maybeSingle();

  if (!ecritureVente) {
    return null;
  }

  const ecritureId = (ecritureVente as { id: number }).id;

  const { data: lignes } = await supabaseServer
    .from("ecriture_lignes")
    .select("debit, comptes_comptables(code)")
    .eq("ecriture_id", ecritureId);

  return ((lignes as { debit: number | null; comptes_comptables: { code: string } | { code: string }[] | null }[] | null) ?? []).reduce(
    (sum, ligne) => {
      const compte = Array.isArray(ligne.comptes_comptables) ? ligne.comptes_comptables[0] : ligne.comptes_comptables;
      if (compte?.code !== COMPTE_CLIENTS) return sum;
      return sum + Number(ligne.debit ?? 0);
    },
    0
  );
}

export function lireCommandeDetail(commandeId: number) {
  return supabaseServer
    .from("commandes")
    .select(
      "id, numero_proforma, client, statut, commentaire, mode_chargement, type_tc, created_at, commande_lignes(id, article_id, quantite_demandee, qt_non_dispo_total, qt_non_dispo_2_mois, qt_non_dispo_4_mois, qt_non_dispo_6_mois, articles(nom_article, type_article, gamme))"
    )
    .eq("id", commandeId)
    .maybeSingle();
}

export function lireResultatsFifo(commandeId: number) {
  return supabaseServer
    .from("fifo_resultats")
    .select(
      "id, commande_ligne_id, article_id, numero_lot, date_fabrication, chambre, quantite_chargee, preparateur, regle_appliquee, articles(nom_article)"
    )
    .eq("commande_id", commandeId)
    .order("ordre_ligne", { ascending: true })
    .order("id", { ascending: true });
}

// Tous les camions de la meme proforma (suffixes -2, -3...).
export function lireCamionsDeLaProforma(baseProformaForSiblings: string) {
  return supabaseServer
    .from("commandes")
    .select("id, numero_proforma, statut, commande_lignes(id, quantite_demandee)")
    .or(`numero_proforma.eq.${baseProformaForSiblings},numero_proforma.like.${baseProformaForSiblings}-%`)
    .order("id", { ascending: true });
}

export function lirePaiementsCommande(commandeId: number) {
  return supabaseServer
    .from("commande_paiements")
    .select("id, montant, compte_code, date_paiement, reference")
    .eq("commande_id", commandeId)
    .order("date_paiement", { ascending: true })
    .order("id", { ascending: true });
}
