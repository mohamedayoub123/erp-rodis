import { supabaseServer } from "@/lib/supabase-server";
import { cleNom, fetchLivraisonsClient } from "@/lib/livraisons-client-codes";

// Filtre "Client" de la page Gestion Stock PF > Stock : les SORTIES faites pour un client = les lignes dont la colonne "Client" est ce client,
// c'est-a-dire la DERNIERE ligne SORTIEWEB / SORTIEIMPORT de la note (champ "livre pour"). Les lignes d'avant dans une note sont l'ancien
// historique du lot, deja portees par leur propre sortie. Meme regle de noms que le rapport Livraison par client : le nom exact s'il existe,
// sinon les noms qui contiennent le texte, toujours avec les noms regroupes (GHANA = UNIPARCO GHANA).

// Au-dela, le texte tape est trop vague (et le filtre serait trop long pour la base).
export const NOMS_CLIENT_MAX = 40;

export type ClientStock = {
  // noms trouves dans les sorties (une ecriture par nom, casse ignoree)
  noms: string[];
  error: string | null;
};

export async function chercherClientStock(texte: string): Promise<ClientStock> {
  const { lignes, error } = await fetchLivraisonsClient(texte);
  if (error) return { noms: [], error };
  const noms = new Map<string, string>();
  for (const ligne of lignes) if (!noms.has(cleNom(ligne.client))) noms.set(cleNom(ligne.client), ligne.client);
  return { noms: [...noms.values()].sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" })), error: null };
}

// Expression reguliere PostgreSQL (filtre "imatch", casse ignoree) sur la note : la DERNIERE ligne SORTIE (aucune autre ligne SORTIE apres)
// a un de ces noms en 4e champ ("livre pour").
export function motifSortieClient(noms: string[]) {
  const choix = noms.map((nom) => nom.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[ \t]+/g, "[ \\t]+"));
  const debutSortie = "[ \\t]*SORTIE(WEB|IMPORT)\\|";
  const ligne = `(^|\\n)${debutSortie}[^|\\n]*\\|[^|\\n]*\\|[ \\t]*(${choix.join("|")})[ \\t\\r]*(\\|[^\\n]*)?`;
  return `${ligne}(\\n(?!${debutSortie})[^\\n]*)*$`;
}

// Noms proposes dans la case : les clients des commandes (une seule ecriture par nom). Un autre nom (ancien fichier Excel, sortie manuelle)
// reste cherchable en le tapant. Une lecture en panne ne bloque jamais le stock : la liste est seulement incomplete.
export async function fetchNomsClientsCommandes(): Promise<string[]> {
  const noms = new Map<string, string>();
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabaseServer
      .from("commandes")
      .select("client")
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) break;
    const chunk = (data ?? []) as { client: string | null }[];
    for (const commande of chunk) {
      const nom = String(commande.client ?? "").trim();
      if (nom && !noms.has(cleNom(nom))) noms.set(cleNom(nom), nom);
    }
    if (chunk.length < pageSize) break;
  }
  return [...noms.values()].sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }));
}
