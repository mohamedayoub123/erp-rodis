// PDP (Programme Directeur de Production) : les lectures en base. Memes sources que la planification automatique (stock produit fini,
// programmes en cours, Min / Max par nom d'article, commandes non livrees SANS les Stand) ; le calcul est dans lib/pdp-calcul.ts.

import { supabaseServer } from "@/lib/supabase-server";
import { fetchAll } from "@/lib/lire-table";
import { lireLignes } from "@/lib/besoin-proforma-lectures";
import { fetchArticleStocksFromStockPage, normalizeArticle } from "@/app/tableau-commandes/stock-articles";
import { fetchQtEnCoursConditionnementByArticle } from "@/app/tableau-commandes/qt-en-cours";
import { JOURS_DE_MARGE } from "@/lib/ti-programmes";
import { moisPlanifieDisponible } from "@/lib/mois-planifie-commande";
import { listeDesMois, moisDeLaDate, moisValide, type CommandeOuverte, type CommandePdp, type ProduitPdp } from "@/lib/pdp-calcul";

type ArticleRow = {
  id: number;
  nom_article: string | null;
  nature: string | null;
  type_article: string | null;
  min_stock: number | null;
  max_stock: number | null;
};

type CommandeRow = {
  id: number;
  client: string | null;
  numero_proforma: string | null;
  statut: string | null;
  date_commande: string | null;
  created_at: string | null;
  mois_planifie?: string | null;
};

export type DonneesPdp = {
  mois: string[];
  produits: ProduitPdp[];
  commandes: CommandeOuverte[];
  moisDisponible: boolean; // false : le SQL du mois planifie n'est pas encore execute
};

async function lirePages<T>(
  requete: (debut: number, fin: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>
): Promise<T[]> {
  const lignes: T[] = [];
  for (let debut = 0; ; debut += 1000) {
    const { data, error } = await requete(debut, debut + 999);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as T[];
    lignes.push(...page);
    if (page.length < 1000) return lignes;
  }
}

const isoIlYa = (jours: number) => new Date(Date.now() - jours * 86400000).toISOString().slice(0, 10);

export async function lirePdp(): Promise<DonneesPdp> {
  const moisDisponible = await moisPlanifieDisponible();
  const colonnesCommande = `id, client, numero_proforma, statut, date_commande, created_at${moisDisponible ? ", mois_planifie" : ""}`;

  const [articlesLus, commandes, enCoursParNom, programmes] = await Promise.all([
    fetchAll<ArticleRow>("articles", "id, nom_article, nature, type_article, min_stock, max_stock"),
    lirePages<CommandeRow>((de, a) =>
      // Les commandes Stand sont en attente : on ne fabrique rien pour elles
      supabaseServer.from("commandes").select(colonnesCommande).neq("statut", "LIVREE").neq("statut", "STAND").order("id").range(de, a)
    ),
    fetchQtEnCoursConditionnementByArticle(),
    lirePages<{ article_id: number | null; qt_carton: number | null; confirme_production: boolean | null; programme_termine: boolean | null }>(
      (de, a) =>
        supabaseServer
          .from("programme_lignes")
          .select("article_id, qt_carton, confirme_production, programme_termine")
          .gte("date_jour", isoIlYa(JOURS_DE_MARGE))
          .order("id")
          .range(de, a)
    ),
  ]);
  if (articlesLus.error) throw new Error(articlesLus.error.message);
  const articles = articlesLus.rows;

  const lignes = await lireLignes(commandes.map((commande) => commande.id));

  const articleParId = new Map(articles.map((article) => [article.id, article]));
  const cle = (article: ArticleRow) => normalizeArticle(String(article.nom_article ?? ""));
  const finis = articles.filter(
    (article) => String(article.nature ?? "").toLowerCase() !== "vrac" && !/plastique/i.test(article.type_article ?? "") && cle(article)
  );
  const parNom = new Map<string, ArticleRow[]>();
  for (const article of finis) parNom.set(cle(article), [...(parNom.get(cle(article)) ?? []), article]);

  // Commandes ouvertes : cartons par commande et par nom d'article
  const commandeParArticle = new Map<number, number>();
  const commandesParNom = new Map<string, Map<number, number>>();
  const cartonsParCommande = new Map<number, number>();
  for (const ligne of lignes) {
    const article = ligne.article_id ? articleParId.get(ligne.article_id) : undefined;
    const quantite = Number(ligne.quantite_demandee ?? 0);
    if (!article || !(quantite > 0) || !parNom.has(cle(article))) continue;
    commandeParArticle.set(article.id, (commandeParArticle.get(article.id) ?? 0) + quantite);
    const parCommande = commandesParNom.get(cle(article)) ?? new Map<number, number>();
    parCommande.set(ligne.commande_id, (parCommande.get(ligne.commande_id) ?? 0) + quantite);
    commandesParNom.set(cle(article), parCommande);
    cartonsParCommande.set(ligne.commande_id, (cartonsParCommande.get(ligne.commande_id) ?? 0) + quantite);
  }
  const commandeParId = new Map(commandes.map((commande) => [commande.id, commande]));

  const minDuNom = (nom: string) => Math.max(0, ...parNom.get(nom)!.map((a) => Number(a.min_stock ?? 0)));
  const maxDuNom = (nom: string) => Math.max(0, ...parNom.get(nom)!.map((a) => Number(a.max_stock ?? 0)));

  // Tous les produits qui ont un Min, un Max ou une commande
  const noms = [...parNom.keys()].filter((nom) => minDuNom(nom) > 0 || maxDuNom(nom) > 0 || (commandesParNom.get(nom)?.size ?? 0) > 0);
  const stockParNom = await fetchArticleStocksFromStockPage(noms.flatMap((nom) => parNom.get(nom)!));

  // Programmes enregistres mais pas encore confirmes : deja prevus (comme la planification)
  const prevuParNom = new Map<string, number>();
  for (const ligne of programmes) {
    if (ligne.confirme_production !== false || ligne.programme_termine || !ligne.article_id) continue;
    const article = articleParId.get(ligne.article_id);
    if (article) prevuParNom.set(cle(article), (prevuParNom.get(cle(article)) ?? 0) + Number(ligne.qt_carton ?? 0));
  }

  // Produit de reference d'un nom : le plus commande, sinon celui qui a le plus grand Max (le meme choix que la planification)
  const reference = (nom: string) =>
    [...parNom.get(nom)!].sort(
      (a, b) =>
        (commandeParArticle.get(b.id) ?? 0) - (commandeParArticle.get(a.id) ?? 0) ||
        Number(b.max_stock ?? 0) - Number(a.max_stock ?? 0) ||
        a.id - b.id
    )[0];

  const produits: ProduitPdp[] = noms
    .map((nom) => {
      const article = reference(nom);
      const commandesDuProduit: CommandePdp[] = [...(commandesParNom.get(nom) ?? [])].map(([commandeId, cartons]) => ({
        commandeId,
        client: String(commandeParId.get(commandeId)?.client ?? "").trim(),
        cartons,
      }));
      return {
        articleId: article.id,
        nom: String(article.nom_article ?? ""),
        type: String(article.type_article ?? "").trim(),
        stock: stockParNom.get(nom) ?? 0,
        enCours: (enCoursParNom.get(nom) ?? 0) + (prevuParNom.get(nom) ?? 0),
        min: minDuNom(nom),
        max: maxDuNom(nom),
        commandes: commandesDuProduit,
      };
    })
    .sort((a, b) => a.nom.localeCompare(b.nom, "fr", { numeric: true, sensitivity: "base" }));

  const commandesOuvertes: CommandeOuverte[] = commandes
    .filter((commande) => (cartonsParCommande.get(commande.id) ?? 0) > 0)
    .map((commande) => ({
      id: commande.id,
      client: String(commande.client ?? "").trim(),
      proforma: commande.numero_proforma,
      statut: String(commande.statut ?? ""),
      date: commande.date_commande ?? (commande.created_at ? String(commande.created_at).slice(0, 10) : null),
      cartons: cartonsParCommande.get(commande.id) ?? 0,
      mois: moisValide(commande.mois_planifie) ? commande.mois_planifie : null,
    }))
    .sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "") || a.id - b.id);

  return { mois: listeDesMois(moisDeLaDate(new Date())), produits, commandes: commandesOuvertes, moisDisponible };
}
