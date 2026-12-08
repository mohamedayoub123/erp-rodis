// Les lectures des pages Clients. commandes.client est un texte libre (pas une relation) : on rapproche une
// commande de son client par le nom exact (majuscules comprises), sans normalisation.
import { supabaseServer } from "@/lib/supabase-server";
import { lireToutesLesLignes } from "@/lib/lire-toutes-les-lignes";
import { COMPTE_CLIENTS } from "@/lib/comptabilite";
import { fetchMontantFactureCommande } from "@/app/commandes/[id]/lectures";
import { lireEcrituresParSourceType, lireMontantParEcriture } from "@/app/comptabilite/lectures";

export type ClientRow = {
  id: number;
  nom_client: string;
  pays: string | null;
  mode_transport: string | null;
};

export type CommandeRow = {
  id: number;
  numero_proforma: string;
  statut: string;
  created_at: string | null;
};

export type ClientFinancials = { facture: number; paye: number };

type CommandePaiementRow = { commande_id: number; montant: number };

export function lireClients(q: string, pays: string) {
  return lireToutesLesLignes<ClientRow>((from, to) => {
    let query = supabaseServer
      .from("clients")
      .select("id, nom_client, pays, mode_transport")
      .order("nom_client", { ascending: true })
      .range(from, to);

    if (q) query = query.ilike("nom_client", `%${q}%`);
    if (pays) query = query.ilike("pays", `%${pays}%`);

    return query;
  });
}

export async function lireClient(clientId: number): Promise<ClientRow | null> {
  const { data } = await supabaseServer
    .from("clients")
    .select("id, nom_client, pays, mode_transport")
    .eq("id", clientId)
    .maybeSingle();

  return (data as ClientRow | null) ?? null;
}

export async function lireCommandesDuClient(nomClient: string): Promise<CommandeRow[]> {
  const { data } = await supabaseServer
    .from("commandes")
    .select("id, numero_proforma, statut, created_at")
    .eq("client", nomClient)
    .order("created_at", { ascending: false });

  return (data as CommandeRow[] | null) ?? [];
}

function additionnerParCommande(paiements: CommandePaiementRow[]) {
  const payeByCommandeId = new Map<number, number>();
  for (const paiement of paiements) {
    payeByCommandeId.set(
      paiement.commande_id,
      (payeByCommandeId.get(paiement.commande_id) ?? 0) + Number(paiement.montant ?? 0)
    );
  }
  return payeByCommandeId;
}

// Montant facture et montant paye de chacune des commandes d'un client. Le montant facture est celui de la page
// de la commande (meme fonction), pour ne pas ecrire deux fois cette regle comptable.
export async function lireFacturesEtPaiements(commandeIds: number[]) {
  const factureByCommandeId = new Map<number, number>();
  await Promise.all(
    commandeIds.map(async (commandeId) => {
      const montant = await fetchMontantFactureCommande(commandeId);
      if (montant !== null) {
        factureByCommandeId.set(commandeId, montant);
      }
    })
  );

  let paiements: CommandePaiementRow[] = [];
  if (commandeIds.length > 0) {
    const { data } = await supabaseServer.from("commande_paiements").select("commande_id, montant").in("commande_id", commandeIds);
    paiements = (data as CommandePaiementRow[] | null) ?? [];
  }

  return { factureByCommandeId, payeByCommandeId: additionnerParCommande(paiements) };
}

async function lireNomClientDesCommandes(commandeIds: number[]) {
  const map = new Map<number, string>();
  const idChunkSize = 500;

  for (let i = 0; i < commandeIds.length; i += idChunkSize) {
    const idsChunk = commandeIds.slice(i, i + idChunkSize);
    const { rows } = await lireToutesLesLignes<{ id: number; client: string | null }>((from, to) =>
      supabaseServer.from("commandes").select("id, client").in("id", idsChunk).range(from, to)
    );
    for (const row of rows) {
      if (row.client) map.set(row.id, row.client);
    }
  }

  return map;
}

async function lireTousLesPaiementsDeCommandes() {
  const { rows } = await lireToutesLesLignes<CommandePaiementRow>((from, to) =>
    supabaseServer.from("commande_paiements").select("commande_id, montant").range(from, to)
  );
  return rows;
}

// Facture (compte clients au debit, ecritures de vente) et paye (paiements des commandes), additionnes par nom
// de client tel qu'ecrit dans la commande.
export async function lireFinancesParClient(): Promise<Map<string, ClientFinancials>> {
  const ecritures = await lireEcrituresParSourceType("commande_vente");
  const debitByEcriture = await lireMontantParEcriture(
    ecritures.map((e) => e.id),
    COMPTE_CLIENTS,
    "debit"
  );

  const factureByCommandeId = new Map<number, number>();
  for (const ecriture of ecritures) {
    const montant = debitByEcriture.get(ecriture.id);
    if (!montant) continue;
    const commandeId = Number(ecriture.source_id);
    if (!Number.isFinite(commandeId)) continue;
    factureByCommandeId.set(commandeId, (factureByCommandeId.get(commandeId) ?? 0) + montant);
  }

  const payeByCommandeId = additionnerParCommande(await lireTousLesPaiementsDeCommandes());

  const commandeIds = [...new Set([...factureByCommandeId.keys(), ...payeByCommandeId.keys()])];
  const commandeClientMap = await lireNomClientDesCommandes(commandeIds);

  const financesByClient = new Map<string, ClientFinancials>();
  function addTo(clientName: string, key: "facture" | "paye", montant: number) {
    const current = financesByClient.get(clientName) ?? { facture: 0, paye: 0 };
    current[key] += montant;
    financesByClient.set(clientName, current);
  }

  for (const [commandeId, montant] of factureByCommandeId) {
    const clientName = commandeClientMap.get(commandeId);
    if (clientName) addTo(clientName, "facture", montant);
  }
  for (const [commandeId, montant] of payeByCommandeId) {
    const clientName = commandeClientMap.get(commandeId);
    if (clientName) addTo(clientName, "paye", montant);
  }

  return financesByClient;
}
