// Un depot : le stock affiche, ses reservations et les filtres.

import { supabaseServer } from "@/lib/supabase-server";
import { ajouterSource, ETAPE_PRODUCTION_LIBELLE, type fetchReservedByLotForDepot } from "./reservations";
import { matchesArticleSearch } from "@/lib/article-search";
import type { lireArticlesMpPourFormulaires } from "@/lib/articles-mp-liste";
import type { lireArticlesPfListe } from "@/lib/articles-pf-liste";
import type { lireStockDepot } from "./stock-depot";

export async function preparerStockDepot({
  depotId,
  canEdit,
  articlesPf,
  articlesMp,
  stockDepot,
  reservations,
  articleFiltre,
  seulementReserves,
}: {
  depotId: number;
  canEdit: boolean;
  articlesPf: Awaited<ReturnType<typeof lireArticlesPfListe>>;
  articlesMp: Awaited<ReturnType<typeof lireArticlesMpPourFormulaires>>;
  stockDepot: Awaited<ReturnType<typeof lireStockDepot>>;
  reservations: Awaited<ReturnType<typeof fetchReservedByLotForDepot>>;
  articleFiltre: string;
  seulementReserves: boolean;
}) {
  const articlePfById = new Map(articlesPf.map((a) => [a.id, a]));
  const articleMpById = new Map(articlesMp.map((a) => [a.id, a]));
  // Listes du formulaire "Corriger le stock" : seulement pour ceux qui peuvent modifier
  const versOptions = (articles: { id: number; nom_article: string }[]) =>
    articles
      .map((a) => ({ id: a.id, label: a.nom_article }))
      .sort((a, b) => a.label.localeCompare(b.label, "fr", { sensitivity: "base" }));
  const articlesPfOptions = canEdit ? versOptions(articlesPf) : [];
  const articlesMpOptions = canEdit ? versOptions(articlesMp) : [];

  const { soldePf: soldePfByLot, soldeMp: soldeMpByLot, vracStatusByLot } = stockDepot;

  // Deja reserve par un Transfer Order approuve (PF et MP), PAR NUMERO DE
  // LOT precis - a deduire du solde reel de ce meme lot pour afficher ce
  // qui reste vraiment libre, meme principe que la page Produit.
  const mpArticleIds = [...new Set(soldeMpByLot.map((row) => row.articleId))];
  const {
    pf: reservedPfByLotByArticle,
    mp: reservedMpTransferByLotByArticle,
    sourcesPf,
    sourcesMp,
  } = reservations;

  // En plus des Transfer Order, une MP peut aussi etre reservee par une
  // validation Salle de pesage/conditionnement (production_mp_reserve, avec
  // son propre numero_lot par article) - pas de reservation equivalente
  // pour le PF (le stock PF n'est jamais "reserve" par la production,
  // seulement consomme directement).
  const reservedMpProductionByArticleLot = new Map<string, number>();
  if (mpArticleIds.length > 0) {
    const { data: reserveData } = await supabaseServer
      .from("production_mp_reserve")
      .select("production_code_termine_id, article_mp_id, numero_lot, quantite")
      .eq("depot_id", depotId)
      .gt("quantite", 0);
    const reservesProduction = (reserveData ?? []) as {
      production_code_termine_id: number;
      article_mp_id: number;
      numero_lot: string | null;
      quantite: number;
    }[];
    for (const row of reservesProduction) {
      const key = `${row.article_mp_id}::${(row.numero_lot || "").trim()}`;
      reservedMpProductionByArticleLot.set(
        key,
        (reservedMpProductionByArticleLot.get(key) ?? 0) + Number(row.quantite ?? 0)
      );
    }

    // Quel code de production reserve ? (code + etape, produit de la ligne de programme) - seulement pour les
    // reservations encore a quantite positive.
    const reservesActives = reservesProduction.filter((row) => Number(row.quantite ?? 0) > 1e-9);
    if (reservesActives.length > 0) {
      const { data: termineData } = await supabaseServer
        .from("production_code_termine")
        .select("id, programme_ligne_id, code, stage")
        .in("id", [...new Set(reservesActives.map((row) => row.production_code_termine_id))]);
      const termines = (termineData ?? []) as {
        id: number;
        programme_ligne_id: number;
        code: string;
        stage: string;
      }[];
      const { data: ligneProgrammeData } = await supabaseServer
        .from("programme_lignes")
        .select("id, produit")
        .in("id", [...new Set(termines.map((t) => t.programme_ligne_id))]);
      const produitParLigneId = new Map(
        ((ligneProgrammeData ?? []) as { id: number; produit: string | null }[]).map((l) => [l.id, l.produit])
      );
      const termineParId = new Map(termines.map((t) => [t.id, t]));

      for (const row of reservesActives) {
        const termine = termineParId.get(row.production_code_termine_id);
        ajouterSource(sourcesMp, row.article_mp_id, (row.numero_lot || "").trim(), {
          type: "PRODUCTION",
          code: termine ? `Production ${termine.code}` : "Production",
          detail: termine
            ? `${produitParLigneId.get(termine.programme_ligne_id) || "produit non renseigne"} - ${
                ETAPE_PRODUCTION_LIBELLE[termine.stage] ?? termine.stage
              }`
            : "code non retrouve",
          href: "/production/suivi/dashboard",
          quantite: Number(row.quantite ?? 0),
        });
      }
    }
  }

  const stockPf = soldePfByLot
    .map((row) => {
      const article = articlePfById.get(row.articleId);
      const reserve = reservedPfByLotByArticle.get(row.articleId)?.get(row.numeroLot) ?? 0;
      return {
        id: `${row.articleId}::${row.numeroLot}`,
        articleId: row.articleId,
        nom: article?.nom_article ?? `#${row.articleId}`,
        numeroLot: row.numeroLot,
        nature: article?.nature ?? null,
        statut: vracStatusByLot.get(`${row.articleId}::${row.numeroLot}`) ?? "-",
        solde: row.solde,
        reserve,
        disponible: row.solde - reserve,
        sources: sourcesPf.get(row.articleId)?.get(row.numeroLot) ?? [],
      };
    })
    .filter((row) => Math.abs(row.solde) > 1e-6)
    .sort(
      (a, b) => a.nom.localeCompare(b.nom, "fr", { sensitivity: "base" }) || a.numeroLot.localeCompare(b.numeroLot)
    );
  const stockMp = soldeMpByLot
    .map((row) => {
      const article = articleMpById.get(row.articleId);
      const key = `${row.articleId}::${row.numeroLot}`;
      const reserve =
        (reservedMpTransferByLotByArticle.get(row.articleId)?.get(row.numeroLot) ?? 0) +
        (reservedMpProductionByArticleLot.get(key) ?? 0);
      return {
        id: key,
        articleId: row.articleId,
        nom: article?.nom_article ?? `#${row.articleId}`,
        numeroLot: row.numeroLot,
        unite: article?.unite ?? null,
        solde: row.solde,
        reserve,
        disponible: row.solde - reserve,
        sources: sourcesMp.get(row.articleId)?.get(row.numeroLot) ?? [],
      };
    })
    .filter((row) => Math.abs(row.solde) > 1e-6)
    .sort(
      (a, b) => a.nom.localeCompare(b.nom, "fr", { sensitivity: "base" }) || a.numeroLot.localeCompare(b.numeroLot)
    );

  // Filtre "articles reserves seulement" : n'agit que sur l'AFFICHAGE - le formulaire d'alignement du stock
  // ci-dessus garde toujours toutes les lignes (stockPf / stockMp complets).
  const nbReservesPf = stockPf.filter((row) => row.reserve > 1e-6).length;
  const nbReservesMp = stockMp.filter((row) => row.reserve > 1e-6).length;
  // Filtre article : si le texte est EXACTEMENT le nom d'un article (choisi dans la liste), seulement cet article ;
  // sinon recherche tolerante (tous les mots, sans tenir compte des accents / majuscules).
  const articleFiltreMinuscule = articleFiltre.toLowerCase();
  const nomExactTrouve =
    articleFiltre !== "" &&
    [...stockPf, ...stockMp].some((row) => row.nom.trim().toLowerCase() === articleFiltreMinuscule);
  const correspondAuFiltreArticle = (nom: string) =>
    articleFiltre === "" ||
    (nomExactTrouve ? nom.trim().toLowerCase() === articleFiltreMinuscule : matchesArticleSearch(nom, articleFiltre));
  const stockPfAffiche = stockPf.filter(
    (row) => (!seulementReserves || row.reserve > 1e-6) && correspondAuFiltreArticle(row.nom)
  );
  const stockMpAffiche = stockMp.filter(
    (row) => (!seulementReserves || row.reserve > 1e-6) && correspondAuFiltreArticle(row.nom)
  );
  const optionsArticles = [...new Set([...stockPf, ...stockMp].map((row) => row.nom))]
    .sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }))
    .map((label, index) => ({ id: index, label }));

  return {
    articlesPfOptions,
    articlesMpOptions,
    stockPf,
    stockMp,
    nbReservesPf,
    nbReservesMp,
    stockPfAffiche,
    stockMpAffiche,
    optionsArticles,
  };
}
