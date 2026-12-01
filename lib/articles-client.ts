import { supabaseServer } from "@/lib/supabase-server";
import { cleNom, fetchLivraisonsClient, groupesDuTexte } from "@/lib/livraisons-client-codes";

// Filtre "Client" de la page Articles Produit Fini : les articles COMMANDES par le client (lignes de ses commandes) ou LIVRES au client
// (sorties de stock "livre pour", meme lecture que le rapport Livraison par client, ancien fichier Excel compris). La fiche article n'a pas
// de client : rien n'est a remplir a la main.

export type ArticlesDuClient = {
  // articles commandes OU livres
  articleIds: number[];
  // noms de client trouves dans les commandes et les livraisons (une seule ecriture par nom, casse ignoree)
  noms: string[];
  nbCommandes: number;
  nbLivres: number;
  error: string | null;
};

type CommandeClient = { id: number; client: string | null };

const PAGE = 1000;
// nombre de commandes par lecture de leurs lignes
const PAQUET = 200;

// Meme regle que les livraisons (construireLignes) : le nom EXACT s'il existe, sinon tous les noms qui contiennent le texte, toujours avec les
// noms regroupes (CLIENTS_REGROUPES).
export function commandesDuClient(commandes: CommandeClient[], recherche: string): CommandeClient[] {
  const cle = cleNom(recherche);
  if (!cle) return [];
  const regroupes = new Set(groupesDuTexte(recherche).flatMap((groupe) => groupe.noms.map((nom) => cleNom(nom))));
  const nomExact = commandes.some((commande) => cleNom(commande.client) === cle);
  return commandes.filter((commande) => {
    const nom = cleNom(commande.client);
    return regroupes.has(nom) || (nomExact ? nom === cle : nom.includes(cle));
  });
}

async function lireCommandes(): Promise<{ commandes: CommandeClient[]; error: string | null }> {
  const commandes: CommandeClient[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabaseServer
      .from("commandes")
      .select("id, client")
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) return { commandes, error: error.message };
    const chunk = (data ?? []) as CommandeClient[];
    commandes.push(...chunk);
    if (chunk.length < PAGE) return { commandes, error: null };
  }
}

// Noms proposes dans la liste du filtre : les clients qui ont au moins une commande (une seule ecriture par nom, casse ignoree), pour que chaque
// choix donne des articles. Un autre nom (ecrit seulement sur des sorties de stock) reste cherchable en le tapant puis Entree.
export async function fetchNomsClientsCommandes(): Promise<string[]> {
  const noms = new Map<string, string>();
  for (const commande of (await lireCommandes()).commandes) {
    const nom = String(commande.client ?? "").trim();
    if (nom && !noms.has(cleNom(nom))) noms.set(cleNom(nom), nom);
  }
  return [...noms.values()].sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }));
}

async function lireArticlesCommandes(recherche: string) {
  const articleIds = new Set<number>();
  const { commandes, error: erreurCommandes } = await lireCommandes();
  if (erreurCommandes) return { articleIds, noms: [] as string[], error: erreurCommandes };

  const retenues = commandesDuClient(commandes, recherche);
  const noms = retenues.map((commande) => String(commande.client ?? "").trim());
  const ids = retenues.map((commande) => commande.id);
  for (let debut = 0; debut < ids.length; debut += PAQUET) {
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabaseServer
        .from("commande_lignes")
        .select("article_id")
        .in("commande_id", ids.slice(debut, debut + PAQUET))
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) return { articleIds, noms, error: error.message };
      const chunk = (data ?? []) as { article_id: number | null }[];
      for (const ligne of chunk) if (ligne.article_id) articleIds.add(ligne.article_id);
      if (chunk.length < PAGE) break;
    }
  }
  return { articleIds, noms, error: null as string | null };
}

export async function fetchArticlesDuClient(texte: string): Promise<ArticlesDuClient> {
  const vide: ArticlesDuClient = { articleIds: [], noms: [], nbCommandes: 0, nbLivres: 0, error: null };
  const recherche = texte.trim();
  if (!recherche) return vide;

  const [commandes, livraisons] = await Promise.all([lireArticlesCommandes(recherche), fetchLivraisonsClient(recherche)]);
  // une lecture incomplete donnerait une liste fausse : aucun filtre plutot qu'un filtre partiel
  const error = commandes.error ?? livraisons.error;
  if (error) return { ...vide, error };

  const livres = new Set(livraisons.lignes.map((ligne) => ligne.articleId));
  const noms = new Map<string, string>();
  for (const nom of [...commandes.noms, ...livraisons.lignes.map((ligne) => ligne.client)]) {
    if (nom && !noms.has(cleNom(nom))) noms.set(cleNom(nom), nom);
  }
  return {
    articleIds: [...new Set([...commandes.articleIds, ...livres])],
    noms: [...noms.values()].sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" })),
    nbCommandes: commandes.articleIds.size,
    nbLivres: livres.size,
    error: null,
  };
}
