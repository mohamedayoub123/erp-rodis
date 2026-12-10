import { supabaseServer } from "@/lib/supabase-server";
import { fetchAllRowsFirstPageCount } from "@/lib/fetch-all-rows-parallel";
import { SANS_HISTORIQUE, remplaceeParExcel, type HistoriqueProduction } from "@/lib/historique-production";
import { normaliser } from "@/lib/normaliser-texte";

// Articles de conditionnement UTILISES sur une periode (rapport "Eau / Base / MP par type") : pour chaque article fini, les cartons
// fabriques au Conditionnement (production_carton_entries) x sa Recette Conditionnement (recettes_pf : quantite de chaque article de
// conditionnement pour "quantite_recette_base" cartons). La page donne un total par TYPE (flacon, pot, capsule, sleeve, carton...),
// sans le detail des articles. Les dechets ne sont pas comptes (voir Rapport Dechets). De janvier a aout 2026, les cartons viennent de
// l'historique Excel (voir lib/historique-production.ts), avec la meme formule ajustee a leur nombre de pieces par carton.

export type GroupeConditionnement = "Articles de conditionnement plastique" | "Articles de conditionnement cosmétique";

const PLASTIQUE: GroupeConditionnement = "Articles de conditionnement plastique";
const COSMETIQUE: GroupeConditionnement = "Articles de conditionnement cosmétique";

// Ordre d'affichage (le verre est range avec le cosmetique : il s'achete a la piece)
const TYPES = [
  ["flacon", "Flacon", PLASTIQUE],
  ["flacon_pet", "Flacon PET", PLASTIQUE],
  ["pot", "Pot", PLASTIQUE],
  ["pot_pet", "Pot PET", PLASTIQUE],
  ["capsule", "Capsule", PLASTIQUE],
  ["flacon_verre", "Flacon en verre", COSMETIQUE],
  ["tube", "Tube vide", COSMETIQUE],
  ["pompe", "Pompe", COSMETIQUE],
  ["spray", "Spray", COSMETIQUE],
  ["pipette", "Pipette", COSMETIQUE],
  ["bille", "Bille roll-on", COSMETIQUE],
  ["sleeve", "Sleeve", COSMETIQUE],
  ["etiquette", "Étiquette", COSMETIQUE],
  ["flyer", "Flyer", COSMETIQUE],
  ["etui", "Étui", COSMETIQUE],
  ["dispenseur", "Dispenseur", COSMETIQUE],
  ["carton", "Carton", COSMETIQUE],
  ["autre", "Autre", COSMETIQUE],
] as const;

export type CleConditionnement = (typeof TYPES)[number][0];

export const CLES_CONDITIONNEMENT: string[] = TYPES.map(([cle]) => cle);

const PAR_SOUS_FAMILLE: Record<string, CleConditionnement> = {
  FLACON: "flacon",
  "FLACON PET": "flacon_pet",
  POT: "pot",
  "POT PET": "pot_pet",
  "TUBE VIDE": "tube",
  CAPSULE: "capsule",
  PUMP: "pompe",
  SPRAY: "spray",
  PIPETTE: "pipette",
  SLEEV: "sleeve",
  SLEEVE: "sleeve",
  CARTON: "carton",
};

// Type d'un article de la recette d'apres sa sous-famille (et son nom pour les cas ranges ensemble). null = pas un article de
// conditionnement (base, eau, matiere premiere).
export function typeConditionnementUtilise(
  categorie: string | null | undefined,
  sousFamille: string | null | undefined,
  nomArticle: string | null | undefined
): CleConditionnement | null {
  const cat = normaliser(categorie);
  if (!cat.includes("CONDITIONNEMENT") && !cat.includes("FLACONS VERRE")) return null;
  const famille = normaliser(sousFamille);
  const nom = normaliser(nomArticle);
  // La famille "Flacons verre" contient aussi les bouchons et les billes des roll-on : ils ne sont pas des flacons
  if (famille === "FLACONS VERRE") {
    if (/\bCAPS?\b|CAPSULE/.test(nom)) return "capsule";
    if (/\bBALLS?\b|\bBILLES?\b/.test(nom)) return "bille";
    return "flacon_verre";
  }
  if (famille === "ETIQUETTE") return /^FLYER/.test(nom) ? "flyer" : "etiquette";
  if (famille === "ETUIS" || famille === "ETUI") return /DISPENS|DISPLAY/.test(nom) ? "dispenseur" : "etui";
  return PAR_SOUS_FAMILLE[famille] ?? "autre";
}

export type FormuleAVerifier = {
  articleId: number;
  produit: string;
  // Quantite de dispenseurs par carton dans la formule, et celle attendue (pieces par carton / 12)
  parCarton: number;
  attendu: number;
  // Dispenseurs comptes en trop sur la periode
  enTrop: number;
};

export type ConditionnementUtilise = {
  lignes: { cle: CleConditionnement; libelle: string; groupe: GroupeConditionnement; quantite: number }[];
  total: number;
  // Cartons fabriques au Conditionnement sur la periode, et pieces correspondantes (cartons x pieces par carton)
  cartons: number;
  pieces: number;
  // Cartons d'articles sans piece par carton sur leur fiche : absents du nombre de pieces
  cartonsSansPieces: number;
  // Produits fabriques sans Recette Conditionnement utilisable : leurs articles de conditionnement ne sont pas comptes
  sansFormule: { nom: string; cartons: number }[];
  formulesAVerifier: FormuleAVerifier[];
};

type Article = {
  id: number;
  nom_article: string | null;
  piece_par_carton: number | null;
  quantite_recette_base: number | null;
};

async function lireParPaquets<T>(table: string, colonnes: string, colonneId: string, ids: number[]): Promise<T[]> {
  const paquets: number[][] = [];
  for (let debut = 0; debut < ids.length; debut += 150) paquets.push(ids.slice(debut, debut + 150));
  const resultats = await Promise.all(
    paquets.map((paquet) =>
      fetchAllRowsFirstPageCount<T>(
        (debut, fin, avecCompte) =>
          supabaseServer
            .from(table)
            .select(colonnes, avecCompte ? { count: "exact" } : undefined)
            .in(colonneId, paquet)
            .order("id", { ascending: true })
            .range(debut, fin) as unknown as PromiseLike<{ data: T[] | null; count?: number | null; error: { message: string } | null }>,
        1000
      )
    )
  );
  return resultats.flat();
}

type EntreeCarton = { id: number; programme_ligne_id: number; quantite: number | string | null; date_jour: string };

// Sans cartonsLivres : les cartons fabriques au Conditionnement sur la periode. Avec cartonsLivres (rapport en mode Livraison) : ces cartons
// livres a la place, la Fabrication et l'historique ne sont pas lus.
export async function lireConditionnementUtilise(
  dateDebut: string,
  dateFin: string,
  historique: HistoriqueProduction = SANS_HISTORIQUE,
  cartonsLivres?: { articleId: number; nom: string; cartons: number }[]
): Promise<ConditionnementUtilise> {
  const entrees: EntreeCarton[] = cartonsLivres
    ? []
    : await fetchAllRowsFirstPageCount<EntreeCarton>(
        (debut, fin, avecCompte) =>
          supabaseServer
            .from("production_carton_entries")
            .select("id, programme_ligne_id, quantite, date_jour", avecCompte ? { count: "exact" } : undefined)
            .gte("date_jour", dateDebut)
            .lte("date_jour", dateFin)
            .order("id", { ascending: true })
            .range(debut, fin),
        1000
      );

  const lignesProgramme = await lireParPaquets<{ id: number; article_id: number | null; produit: string | null }>(
    "programme_lignes",
    "id, article_id, produit",
    "id",
    [...new Set(entrees.map((e) => e.programme_ligne_id))]
  );
  const ligneParId = new Map(lignesProgramme.map((l) => [l.id, l]));

  // Cartons fabriques par article et par nombre de pieces par carton (null = celui de la fiche article, cas de l'ERP ; les mois
  // repris de l'Excel gardent le leur). Une ligne sans article reste listee sous son nom de produit.
  const production = new Map<string, { articleId: number; piecesExcel: number | null; cartons: number }>();
  const sansArticle = new Map<string, number>();
  let cartons = 0;
  let pieces = 0;
  let cartonsSansPieces = 0;
  const ajouter = (articleId: number | null, nom: string, piecesExcel: number | null, quantite: number) => {
    cartons += quantite;
    if (!articleId) {
      sansArticle.set(nom, (sansArticle.get(nom) ?? 0) + quantite);
      if (piecesExcel) pieces += quantite * piecesExcel;
      else cartonsSansPieces += quantite;
      return;
    }
    const cle = `${articleId}|${piecesExcel ?? ""}`;
    const cumul = production.get(cle) ?? { articleId, piecesExcel, cartons: 0 };
    cumul.cartons += quantite;
    production.set(cle, cumul);
  };

  for (const livre of cartonsLivres ?? []) {
    if (livre.cartons > 0) ajouter(livre.articleId, livre.nom, null, livre.cartons);
  }
  for (const entree of entrees) {
    const quantite = Number(entree.quantite ?? 0);
    if (!Number.isFinite(quantite) || quantite === 0 || remplaceeParExcel(historique, entree.date_jour)) continue;
    const ligne = ligneParId.get(entree.programme_ligne_id);
    ajouter(ligne?.article_id ?? null, ligne?.produit?.trim() || "Produit inconnu", null, quantite);
  }
  for (const ligne of historique.lignes) {
    if (!ligne.cartons) continue;
    ajouter(ligne.articleId, ligne.nom, ligne.piecesParCarton > 0 ? ligne.piecesParCarton : null, ligne.cartons);
  }

  const articleIds = [...new Set([...production.values()].map((p) => p.articleId))];
  const [articles, recettes] = await Promise.all([
    lireParPaquets<Article>("articles", "id, nom_article, piece_par_carton, quantite_recette_base", "id", articleIds),
    lireParPaquets<{ article_pf_id: number; article_mp_id: number; quantite: number | null }>(
      "recettes_pf",
      "id, article_pf_id, article_mp_id, quantite",
      "article_pf_id",
      articleIds
    ),
  ]);
  const composants = await lireParPaquets<{
    id: number;
    nom_article: string | null;
    categorie: string | null;
    sous_famille: string | null;
  }>("articles_matiere_premiere", "id, nom_article, categorie, sous_famille", "id", [...new Set(recettes.map((r) => r.article_mp_id))]);

  const articleParId = new Map(articles.map((a) => [a.id, a]));
  const composantParId = new Map(composants.map((c) => [c.id, c]));
  const recetteParArticle = new Map<number, { type: CleConditionnement; nom: string; quantite: number }[]>();
  for (const ligne of recettes) {
    const composant = composantParId.get(ligne.article_mp_id);
    const quantite = Number(ligne.quantite ?? 0);
    if (!composant || !(quantite > 0)) continue;
    const type = typeConditionnementUtilise(composant.categorie, composant.sous_famille, composant.nom_article);
    if (!type) continue;
    const liste = recetteParArticle.get(ligne.article_pf_id) ?? [];
    liste.push({ type, nom: normaliser(composant.nom_article), quantite });
    recetteParArticle.set(ligne.article_pf_id, liste);
  }

  const parType = new Map<CleConditionnement, number>();
  const sansFormule = new Map<string, number>(sansArticle);
  const aVerifier = new Map<string, FormuleAVerifier>();

  for (const { articleId, piecesExcel, cartons: quantiteCartons } of production.values()) {
    const article = articleParId.get(articleId);
    const nomProduit = article?.nom_article?.replace(/\s+/g, " ").trim() || `Article ${articleId}`;
    const piecesFiche = Number(article?.piece_par_carton ?? 0);
    const piecesParCarton = piecesExcel ?? piecesFiche;
    if (piecesParCarton > 0) pieces += quantiteCartons * piecesParCarton;
    else cartonsSansPieces += quantiteCartons;

    const base = Number(article?.quantite_recette_base ?? 0);
    const recette = recetteParArticle.get(articleId);
    if (!recette || !(base > 0)) {
      sansFormule.set(nomProduit, (sansFormule.get(nomProduit) ?? 0) + quantiteCartons);
      continue;
    }
    // Autre nombre de pieces par carton que sur la fiche (mois repris de l'Excel) : tout ce qui suit les pieces est ajuste,
    // le carton d'expedition reste compte comme dans la formule
    const ajustement = piecesExcel && piecesFiche > 0 ? piecesExcel / piecesFiche : 1;
    for (const ligne of recette) {
      const parCartonFiche = ligne.quantite / base;
      const parCarton = ligne.type === "carton" ? parCartonFiche : parCartonFiche * ajustement;
      parType.set(ligne.type, (parType.get(ligne.type) ?? 0) + quantiteCartons * parCarton);
      // Un dispenseur "12 pieces" ne peut pas etre compte plus d'une fois pour 12 pieces du carton : formule a verifier
      if (ligne.type === "dispenseur" && piecesFiche > 0 && /(^|\D)12\s*(PCS?|\*|X)/.test(ligne.nom)) {
        const attendu = piecesFiche / 12;
        if (parCartonFiche > attendu + 0.001) {
          const cle = `${articleId}|${ligne.nom}`;
          const cumul = aVerifier.get(cle) ?? { articleId, produit: nomProduit, parCarton: parCartonFiche, attendu, enTrop: 0 };
          cumul.enTrop += quantiteCartons * (parCartonFiche - attendu) * ajustement;
          aVerifier.set(cle, cumul);
        }
      }
    }
  }

  const lignes = TYPES.map(([cle, libelle, groupe]) => ({ cle, libelle, groupe, quantite: parType.get(cle) ?? 0 })).filter(
    (l) => l.quantite > 0
  );

  return {
    lignes,
    total: lignes.reduce((somme, l) => somme + l.quantite, 0),
    cartons,
    pieces,
    cartonsSansPieces,
    sansFormule: [...sansFormule].map(([nom, q]) => ({ nom, cartons: q })).sort((a, b) => b.cartons - a.cartons),
    formulesAVerifier: [...aVerifier.values()].sort((a, b) => b.enTrop - a.enTrop),
  };
}
