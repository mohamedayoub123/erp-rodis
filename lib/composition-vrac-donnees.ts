import { supabaseServer } from "@/lib/supabase-server";
import { fetchAllRowsFirstPageCount } from "@/lib/fetch-all-rows-parallel";
import { comparerTypes, lirePourcentage, typeDuProduit, type Pourcentages, type TypeVrac } from "@/lib/composition-vrac";
import { SANS_HISTORIQUE, remplaceeParExcel, type HistoriqueProduction } from "@/lib/historique-production";

// Lecture du rapport "Eau / Base / MP par type" : le vrac saisi dans la Fabrication (production_vrac_entries) sur la periode, range
// par type de produit, et les pourcentages saisis par l'utilisateur. De janvier a aout 2026, le vrac vient de l'historique Excel
// (voir lib/historique-production.ts).

// Les pourcentages sont gardes dans la table de reglages cout_eau_config (une seule ligne JSON), sous la cle "composition_vrac" :
// table deja creee en base et libre, donc aucun script SQL a lancer. Ne pas supprimer cette table.
export const TABLE_REGLAGES = "cout_eau_config";
export const CLE_COMPOSITION = "composition_vrac";

export type LigneTypeVrac = TypeVrac & {
  kg: number;
  // Produits du type qui ont eu une saisie sur la periode (les plus gros d'abord). Livraison : cartons livres de ce produit
  produits: { nom: string; kg: number; cartons?: number }[];
  pourcentages: Pourcentages;
};

// Mode Livraison seulement : d'ou vient le vrac (cartons livres x pieces par carton x contenance)
export type SuiteLivraison = {
  // Cartons livres des produits finis de la periode
  cartons: number;
  // Les memes cartons par produit (sert aussi au calcul des articles de conditionnement)
  livres: { articleId: number; nom: string; cartons: number }[];
  // Produits livres dont le vrac ne se calcule pas : pas de contenance ou pas de pieces par carton sur la fiche article
  sansPoids: { nom: string; cartons: number }[];
};

export type RapportCompositionVrac = {
  lignes: LigneTypeVrac[];
  kgTotal: number;
  // Panne de lecture des pourcentages : les kg restent affiches, l'enregistrement est bloque
  erreurPourcentages: string | null;
  // Present seulement quand le vrac vient des livraisons
  livraison?: SuiteLivraison;
};

// Toutes les lignes d'une requete, pages lancees en parallele (voir lib/fetch-all-rows-parallel.ts)
function lirePages<T>(
  lirePage: (debut: number, fin: number, compte: { count: "exact" } | undefined) => PromiseLike<unknown>
): Promise<T[]> {
  return fetchAllRowsFirstPageCount<T>(
    (debut, fin, avecCompte) =>
      lirePage(debut, fin, avecCompte ? { count: "exact" } : undefined) as PromiseLike<{
        data: T[] | null;
        count?: number | null;
        error: { message: string } | null;
      }>,
    1000
  );
}

export async function lireReglages(): Promise<{ donnees: Record<string, unknown>; existe: boolean }> {
  const { data, error } = await supabaseServer.from(TABLE_REGLAGES).select("donnees").eq("id", 1).maybeSingle();
  if (error) throw new Error(error.message);
  const donnees = (data as { donnees: unknown } | null)?.donnees;
  return {
    donnees: donnees && typeof donnees === "object" ? (donnees as Record<string, unknown>) : {},
    existe: Boolean(data),
  };
}

export function pourcentagesDesReglages(donnees: Record<string, unknown>): Map<string, Pourcentages> {
  const resultat = new Map<string, Pourcentages>();
  const brut = donnees[CLE_COMPOSITION];
  if (!brut || typeof brut !== "object") return resultat;
  for (const [cle, valeur] of Object.entries(brut as Record<string, { eau?: unknown; base?: unknown }>)) {
    const lire = (v: unknown) => {
      const nombre = typeof v === "number" || typeof v === "string" ? lirePourcentage(v) : null;
      return nombre === null || Number.isNaN(nombre) ? null : nombre;
    };
    resultat.set(cle, { eau: lire(valeur?.eau), base: lire(valeur?.base) });
  }
  return resultat;
}

type EntreeVrac = { id: number; programme_ligne_id: number; quantite: number | null; date_jour: string };

// Sans cartonsLivres : le vrac saisi dans la Fabrication (et l'historique Excel des premiers mois). Avec cartonsLivres (cartons livres par
// article, voir lib/livraisons-periode.ts) : le vrac des produits livres = cartons x pieces par carton x contenance de la fiche article
// (pieces par carton = douzaines x 12), la Fabrication n'est pas lue.
export async function lireRapportCompositionVrac(
  dateDebut: string,
  dateFin: string,
  historique: HistoriqueProduction = SANS_HISTORIQUE,
  cartonsLivres?: Map<number, number>
): Promise<RapportCompositionVrac> {
  const [entrees, articles, reglages] = await Promise.all([
    cartonsLivres
      ? Promise.resolve([] as EntreeVrac[])
      : lirePages<EntreeVrac>((debut, fin, compte) =>
          supabaseServer
            .from("production_vrac_entries")
            .select("id, programme_ligne_id, quantite, date_jour", compte)
            .gte("date_jour", dateDebut)
            .lte("date_jour", dateFin)
            .order("id", { ascending: true })
            .range(debut, fin)
        ),
    lirePages<{
      id: number;
      nom_article: string | null;
      type_article: string | null;
      nature: string | null;
      contenance: number | string | null;
      piece_par_carton: number | string | null;
    }>((debut, fin, compte) =>
      supabaseServer
        .from("articles")
        .select("id, nom_article, type_article, nature, contenance, piece_par_carton", compte)
        .order("id", { ascending: true })
        .range(debut, fin)
    ),
    lireReglages().then(
      (r) => ({ pourcentages: pourcentagesDesReglages(r.donnees), erreur: null as string | null }),
      (e: Error) => ({ pourcentages: new Map<string, Pourcentages>(), erreur: e.message })
    ),
  ]);

  const idsLignes = [...new Set(entrees.map((e) => e.programme_ligne_id))];
  const lignesProgramme = new Map<number, { article_id: number | null; produit: string | null }>();
  const paquets: number[][] = [];
  for (let debut = 0; debut < idsLignes.length; debut += 200) paquets.push(idsLignes.slice(debut, debut + 200));
  await Promise.all(
    paquets.map(async (paquet) => {
      const { data, error } = await supabaseServer.from("programme_lignes").select("id, article_id, produit").in("id", paquet);
      if (error) throw new Error(error.message);
      for (const l of (data ?? []) as { id: number; article_id: number | null; produit: string | null }[]) {
        lignesProgramme.set(l.id, l);
      }
    })
  );

  const parType = new Map<string, { type: TypeVrac; kg: number; produits: Map<string, { kg: number; cartons: number }> }>();
  const typeDe = (t: TypeVrac) => {
    let ligne = parType.get(t.cle);
    if (!ligne) {
      ligne = { type: t, kg: 0, produits: new Map() };
      parType.set(t.cle, ligne);
    }
    return ligne;
  };

  // Tous les types qui existent dans les articles finis, meme sans fabrication sur la periode (pour pouvoir saisir leurs pourcentages)
  const articleParId = new Map(articles.map((a) => [a.id, a]));
  for (const article of articles) {
    if (article.nature !== "fini") continue;
    const t = typeDuProduit(article.nom_article, article.type_article);
    if (t) typeDe(t);
  }

  let kgTotal = 0;
  // Du vrac saisi n'est jamais laisse de cote : sans type reconnu, il va dans "Autre"
  const ajouter = (kg: number, nom: string, t: TypeVrac | null, cartons = 0) => {
    const cumul = typeDe(t ?? { cle: "autre", libelle: "Autre" });
    cumul.kg += kg;
    const produit = cumul.produits.get(nom) ?? { kg: 0, cartons: 0 };
    produit.kg += kg;
    produit.cartons += cartons;
    cumul.produits.set(nom, produit);
    kgTotal += kg;
  };

  // Livraison : cartons livres x pieces par carton x contenance. Seuls les produits finis comptent (une sortie de vrac n'est pas une livraison).
  let livraison: SuiteLivraison | undefined;
  if (cartonsLivres) {
    const livres: SuiteLivraison["livres"] = [];
    const sansPoids: SuiteLivraison["sansPoids"] = [];
    let cartonsTotal = 0;
    for (const [articleId, cartons] of cartonsLivres) {
      const article = articleParId.get(articleId);
      if (!article || article.nature !== "fini" || !(cartons > 0)) continue;
      // Les articles en plastique (seaux, couvercles, casiers...) sont revendus tels quels : pas de vrac
      if ((article.type_article ?? "").trim().toLowerCase() === "plastique") continue;
      const nom = (article.nom_article ?? "").replace(/\s+/g, " ").trim() || `Article ${articleId}`;
      livres.push({ articleId, nom, cartons });
      cartonsTotal += cartons;
      const kgParCarton = Number(article.contenance ?? 0) * Number(article.piece_par_carton ?? 0);
      if (kgParCarton > 0) ajouter(cartons * kgParCarton, nom, typeDuProduit(nom, article.type_article), cartons);
      else sansPoids.push({ nom, cartons });
    }
    sansPoids.sort((a, b) => b.cartons - a.cartons);
    livraison = { cartons: cartonsTotal, livres, sansPoids };
  }

  for (const entree of entrees) {
    const kg = Number(entree.quantite ?? 0);
    if (!Number.isFinite(kg) || kg === 0 || remplaceeParExcel(historique, entree.date_jour)) continue;
    const ligne = lignesProgramme.get(entree.programme_ligne_id);
    const article = ligne?.article_id ? articleParId.get(ligne.article_id) : undefined;
    const nom = (article?.nom_article ?? ligne?.produit ?? "").replace(/\s+/g, " ").trim() || "Produit inconnu";
    ajouter(kg, nom, typeDuProduit(nom, article?.type_article));
  }

  for (const ligne of historique.lignes) {
    if (!(ligne.vracKg > 0)) continue;
    const article = ligne.articleId ? articleParId.get(ligne.articleId) : undefined;
    // Le type vient de la fiche ERP quand l'article est reconnu (meme classement que les mois de l'ERP)
    ajouter(ligne.vracKg, ligne.nom, typeDuProduit(article?.nom_article ?? ligne.nom, article?.type_article ?? ligne.categorie));
  }

  const lignes = [...parType.values()]
    .sort((a, b) => comparerTypes(a.type, b.type))
    .map(({ type, kg, produits }) => ({
      ...type,
      kg,
      produits: [...produits]
        .map(([nom, produit]) => ({ nom, kg: produit.kg, ...(livraison ? { cartons: produit.cartons } : {}) }))
        .sort((a, b) => b.kg - a.kg),
      pourcentages: reglages.pourcentages.get(type.cle) ?? { eau: null, base: null },
    }));

  return { lignes, kgTotal, erreurPourcentages: reglages.erreur, ...(livraison ? { livraison } : {}) };
}
