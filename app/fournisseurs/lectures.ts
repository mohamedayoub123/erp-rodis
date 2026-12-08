// Les lectures des pages Fournisseurs. Le fournisseur d'un lot recu est un texte libre (pas une relation) : on
// rapproche par le nom exact. Les paiements, eux, sont bien relies au fournisseur par son numero.
import { supabaseServer } from "@/lib/supabase-server";
import { lireToutesLesLignes } from "@/lib/lire-toutes-les-lignes";
import { COMPTE_FOURNISSEURS } from "@/lib/comptabilite";
import { lireEcrituresParSourceType, lireMontantParEcriture } from "@/app/comptabilite/lectures";

export type FournisseurRow = {
  id: number;
  nom_fournisseur: string;
  pays: string | null;
};

export type LotRecu = {
  id: number;
  numero_lot: string | null;
  article_id: number | null;
  qte_entree: number | null;
  prix_unitaire: number | null;
  devise: string | null;
  date_reception: string | null;
  date_jour: string | null;
  n_doss_erp: string | null;
  n_doss_4d: string | null;
};

export type FournisseurPaiementRow = {
  id: number;
  montant: number;
  compteCode: string;
  datePaiement: string;
  reference: string | null;
};

type RawPaiementRow = {
  id: number;
  montant: number;
  compte_code: string;
  date_paiement: string;
  reference: string | null;
};

function versPaiement(paiement: RawPaiementRow): FournisseurPaiementRow {
  return {
    id: paiement.id,
    montant: Number(paiement.montant ?? 0),
    compteCode: paiement.compte_code,
    datePaiement: paiement.date_paiement,
    reference: paiement.reference,
  };
}

export function lireFournisseurs(q: string, pays: string) {
  return lireToutesLesLignes<FournisseurRow>((from, to) => {
    let query = supabaseServer
      .from("fournisseurs")
      .select("id, nom_fournisseur, pays")
      .order("nom_fournisseur", { ascending: true })
      .range(from, to);

    if (q) query = query.ilike("nom_fournisseur", `%${q}%`);
    if (pays) query = query.ilike("pays", `%${pays}%`);

    return query;
  });
}

export async function lireFournisseur(fournisseurId: number): Promise<FournisseurRow | null> {
  const { data } = await supabaseServer
    .from("fournisseurs")
    .select("id, nom_fournisseur, pays")
    .eq("id", fournisseurId)
    .maybeSingle();

  return (data as FournisseurRow | null) ?? null;
}

// Les vraies receptions d'un fournisseur : qte_entree > 0 ecarte les sorties et corrections de la meme table.
export async function lireReceptionsDuFournisseur(nomFournisseur: string): Promise<LotRecu[]> {
  const { data } = await supabaseServer
    .from("lots_stock_matiere_premiere")
    .select("id, numero_lot, article_id, qte_entree, prix_unitaire, devise, date_reception, date_jour, n_doss_erp, n_doss_4d")
    .eq("fournisseur", nomFournisseur)
    .gt("qte_entree", 0);

  return (data as LotRecu[] | null) ?? [];
}

export async function lireNomsDesArticlesMp(articleIds: number[]) {
  const articleNameById = new Map<number, string>();
  if (articleIds.length === 0) return articleNameById;

  const { data } = await supabaseServer.from("articles_matiere_premiere").select("id, nom_article").in("id", articleIds);

  for (const article of (data as { id: number; nom_article: string | null }[] | null) ?? []) {
    if (article.nom_article) articleNameById.set(article.id, article.nom_article);
  }
  return articleNameById;
}

// Montant achete (compte fournisseurs au credit, ecritures d'achat de matiere premiere) pour chaque lot.
export async function lireAcheteParLot() {
  const ecritures = await lireEcrituresParSourceType("mp_achat");
  const creditByEcriture = await lireMontantParEcriture(
    ecritures.map((e) => e.id),
    COMPTE_FOURNISSEURS,
    "credit"
  );

  const acheteByLotId = new Map<number, number>();
  for (const ecriture of ecritures) {
    const montant = creditByEcriture.get(ecriture.id);
    if (!montant) continue;
    const lotId = Number(ecriture.source_id);
    if (!Number.isFinite(lotId)) continue;
    acheteByLotId.set(lotId, (acheteByLotId.get(lotId) ?? 0) + montant);
  }

  return acheteByLotId;
}

async function lireFournisseurDesLots(lotIds: number[]) {
  const map = new Map<number, string>();
  const idChunkSize = 500;

  for (let i = 0; i < lotIds.length; i += idChunkSize) {
    const idsChunk = lotIds.slice(i, i + idChunkSize);
    const { rows } = await lireToutesLesLignes<{ id: number; fournisseur: string | null }>((from, to) =>
      supabaseServer.from("lots_stock_matiere_premiere").select("id, fournisseur").in("id", idsChunk).range(from, to)
    );
    for (const row of rows) {
      if (row.fournisseur) map.set(row.id, row.fournisseur);
    }
  }

  return map;
}

export async function lireAcheteParFournisseur(): Promise<Map<string, number>> {
  const acheteByLotId = await lireAcheteParLot();
  const lotFournisseurMap = await lireFournisseurDesLots([...acheteByLotId.keys()]);

  const acheteByFournisseur = new Map<string, number>();
  for (const [lotId, montant] of acheteByLotId) {
    const fournisseurName = lotFournisseurMap.get(lotId);
    if (!fournisseurName) continue;
    acheteByFournisseur.set(fournisseurName, (acheteByFournisseur.get(fournisseurName) ?? 0) + montant);
  }

  return acheteByFournisseur;
}

// Les paiements de tous les fournisseurs, ranges par fournisseur (le plus recent d'abord), avec le total paye.
export async function lirePaiementsParFournisseur() {
  const { rows } = await lireToutesLesLignes<RawPaiementRow & { fournisseur_id: number }>((from, to) =>
    supabaseServer
      .from("fournisseur_paiements")
      .select("id, fournisseur_id, montant, compte_code, date_paiement, reference")
      .order("date_paiement", { ascending: false })
      .range(from, to)
  );

  const paiementsByFournisseurId = new Map<number, FournisseurPaiementRow[]>();
  const payeByFournisseurId = new Map<number, number>();
  for (const paiement of rows) {
    const list = paiementsByFournisseurId.get(paiement.fournisseur_id) ?? [];
    list.push(versPaiement(paiement));
    paiementsByFournisseurId.set(paiement.fournisseur_id, list);
    payeByFournisseurId.set(
      paiement.fournisseur_id,
      (payeByFournisseurId.get(paiement.fournisseur_id) ?? 0) + Number(paiement.montant ?? 0)
    );
  }

  return { paiementsByFournisseurId, payeByFournisseurId };
}

export async function lirePaiementsDuFournisseur(fournisseurId: number): Promise<FournisseurPaiementRow[]> {
  const { data } = await supabaseServer
    .from("fournisseur_paiements")
    .select("id, montant, compte_code, date_paiement, reference")
    .eq("fournisseur_id", fournisseurId)
    .order("date_paiement", { ascending: false });

  return ((data as RawPaiementRow[] | null) ?? []).map(versPaiement);
}
