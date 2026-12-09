// Planification automatique : les lectures en base. Le calcul est dans lib/planification-calcul.ts.

import { supabaseServer } from "@/lib/supabase-server";
import { fetchAll } from "@/lib/lire-table";
import { lireLignes, lireParIds } from "@/lib/besoin-proforma-lectures";
import { fetchArticleStocksFromStockPage, normalizeArticle } from "@/app/tableau-commandes/stock-articles";
import { fetchQtEnCoursConditionnementByArticle } from "@/app/tableau-commandes/qt-en-cours";
import { lireStockMpDepotE } from "@/lib/lot-balances-mp";
import { lireAvancementProgrammes } from "@/app/production/suivi/data";
import { calculerDeductionTiProgrammes, JOURS_DE_MARGE, type DeductionTiMp } from "@/lib/ti-programmes";
import { fetchCapacitesMachines } from "@/lib/machine-capacite-server";
import { limitesDuLot, limitesMachineFabrication, type MachineCapacite } from "@/lib/machine-capacite";
import { typeAccepte } from "@/lib/machine-type-produit";
import { cadenceCommeCapacite } from "@/lib/cadence-capacite";
import { computeArticleFamilyKey } from "@/lib/article-code-family";
import type { QuantiteVoulue } from "@/lib/pdp-calcul";
import {
  calculerPlanification,
  joursDeTravail,
  stockApresCommandes,
  manqueCommandes,
  besoinStock,
  type LignePlanifiee,
  type NonPlanifie,
  type ProduitAPlanifier,
} from "@/lib/planification-calcul";

export const NOMBRE_DE_JOURS = 30;

type ArticleRow = {
  id: number;
  nom_article: string | null;
  nature: string | null;
  type_article: string | null;
  gamme: string | null;
  min_stock: number | null;
  max_stock: number | null;
  contenance: number | null;
  piece_par_carton: number | null;
  cadence: number | null;
  quantite_recette_base: number | null;
  vrac_article_id: number | null;
  min_vrac: number | null;
  max_vrac_auto: number | null;
  vrac_max_manuel: number | null;
};

type MachineRow = { id: number; nom: string; zone: string | null; type: string | null; type_produit: string[] | null };
type LigneRecente = {
  id: number;
  date_jour: string;
  zone: string | null;
  chaine: string | null;
  article_id: number | null;
  qt_carton: number | null;
  confirme_production: boolean | null;
  programme_termine: boolean | null;
};
type Habitude = { id: number; article_id: number | null; machine_fabrication_id: number | null; plateforme: string | null };

// Fiche article a remplir avant de pouvoir programmer le produit
export type ACompleter = {
  articleId: number;
  nom: string;
  cartons: number;
  motif: "commande" | "stock";
  contenance: number | null;
  piecesParCarton: number | null;
  cadence: number | null;
  minVrac: number | null;
  maxVrac: number | null;
  plateforme: string;
  manque: ("contenance" | "pieces" | "cadence" | "vrac")[];
};

export type Proposition = {
  aCompleter: ACompleter[];
  lignes: LignePlanifiee[];
  nonPlanifies: NonPlanifie[];
  jours: string[];
  nombreProduits: number;
  fabrications: Record<number, string>;
  // Pour changer l'article d'une ligne : tous les produits finis, et les types de produit acceptes par chaque chaine (vide = tous)
  articlesChoix: { id: number; label: string; type: string }[];
  chaines: Record<number, string[]>;
};

const isoIlYa = (jours: number) => new Date(Date.now() - jours * 86400000).toISOString().slice(0, 10);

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

async function toutLire<T>(table: string, colonnes: string): Promise<T[]> {
  const { rows, error } = await fetchAll<T>(table, colonnes);
  if (error) throw new Error(error.message);
  return rows;
}

const cleChaine = (zone: string | null, nom: string | null) =>
  `${String(zone || "-").trim().toLowerCase()}::${String(nom || "").replace(/\s+/g, " ").trim().toLowerCase()}`;

// voulus : les quantites choisies dans le PDP (article -> cartons) ; alors seuls ces produits sont programmes, avec ces quantites
// finMois : dernier jour du mois choisi dans le PDP (aaaa-mm-jj) ; alors seules les journees de ce mois comptent, et ce qui ne tient pas
// dans les chaines est signale ("Les chaines sont pleines")
export async function calculerProposition(debut: string, voulus?: Map<number, QuantiteVoulue>, finMois?: string): Promise<Proposition> {
  const limite = isoIlYa(JOURS_DE_MARGE);

  const [articles, commandes, machines, produitsMachines, capacites, lignesRecentes, habitudes, enCoursParNom, stockMp, avancement, ti] =
    await Promise.all([
      toutLire<ArticleRow>(
        "articles",
        "id, nom_article, nature, type_article, gamme, min_stock, max_stock, contenance, piece_par_carton, cadence, quantite_recette_base, vrac_article_id, min_vrac, max_vrac_auto, vrac_max_manuel"
      ),
      lirePages<{ id: number; created_at: string | null }>((de, a) =>
        // Les commandes Stand sont en attente : on ne fabrique rien pour elles
        supabaseServer.from("commandes").select("id, created_at").neq("statut", "LIVREE").neq("statut", "STAND").order("id").range(de, a)
      ),
      toutLire<MachineRow>("machines", "id, nom, zone, type, type_produit"),
      toutLire<{ machine_id: number; article_id: number; capacite: number | null }>("machine_produits", "machine_id, article_id, capacite"),
      fetchCapacitesMachines(),
      lirePages<LigneRecente>((de, a) =>
        supabaseServer
          .from("programme_lignes")
          .select("id, date_jour, zone, chaine, article_id, qt_carton, confirme_production, programme_termine")
          .gte("date_jour", limite)
          .order("id")
          .range(de, a)
      ),
      lirePages<Habitude>((de, a) =>
        supabaseServer
          .from("programme_lignes")
          .select("id, article_id, machine_fabrication_id, plateforme")
          .not("machine_fabrication_id", "is", null)
          .gte("date_jour", isoIlYa(270))
          .order("id")
          .range(de, a)
      ),
      fetchQtEnCoursConditionnementByArticle(),
      lireStockMpDepotE(),
      lireAvancementProgrammes(),
      calculerDeductionTiProgrammes().catch(() => new Map<number, DeductionTiMp>()),
    ]);

  const dateCommandeParId = new Map(commandes.map((commande) => [commande.id, String(commande.created_at ?? "")]));
  const lignesCommande = await lireLignes(commandes.map((commande) => commande.id));

  const articleParId = new Map(articles.map((article) => [article.id, article]));
  const cle = (article: ArticleRow) => normalizeArticle(String(article.nom_article ?? ""));
  const finis = articles.filter(
    (article) => String(article.nature ?? "").toLowerCase() !== "vrac" && !/plastique/i.test(article.type_article ?? "") && cle(article)
  );
  const parNom = new Map<string, ArticleRow[]>();
  for (const article of finis) parNom.set(cle(article), [...(parNom.get(cle(article)) ?? []), article]);

  const commandeParArticle = new Map<number, number>();
  const commandeParNom = new Map<string, number>();
  const dateParNom = new Map<string, string>();
  for (const ligne of lignesCommande) {
    const article = ligne.article_id ? articleParId.get(ligne.article_id) : undefined;
    const quantite = Number(ligne.quantite_demandee ?? 0);
    if (!article || !(quantite > 0)) continue;
    const nom = cle(article);
    commandeParArticle.set(article.id, (commandeParArticle.get(article.id) ?? 0) + quantite);
    commandeParNom.set(nom, (commandeParNom.get(nom) ?? 0) + quantite);
    const date = dateCommandeParId.get(ligne.commande_id) ?? "";
    if (date && (!dateParNom.has(nom) || date < (dateParNom.get(nom) as string))) dateParNom.set(nom, date);
  }

  const voulusParNom = new Map<string, QuantiteVoulue>();
  for (const [articleId, quantite] of voulus ?? []) {
    const article = articleParId.get(articleId);
    if (article) voulusParNom.set(cle(article), quantite);
  }

  const noms = [...parNom.keys()].filter(
    (nom) =>
      (commandeParNom.get(nom) ?? 0) > 0 || voulusParNom.has(nom) || parNom.get(nom)!.some((article) => Number(article.max_stock ?? 0) > 0)
  );
  const stockParNom = await fetchArticleStocksFromStockPage(noms.flatMap((nom) => parNom.get(nom)!));

  // Programmes enregistres mais pas encore confirmes : pas dans "Qt en cours", mais deja prevus (jamais proposes 2 fois)
  const nonConfirmees = lignesRecentes.filter((l) => l.confirme_production === false && !l.programme_termine && l.article_id);
  const prevuParNom = new Map<string, number>();
  for (const ligne of nonConfirmees) {
    const article = articleParId.get(ligne.article_id as number);
    if (article) prevuParNom.set(cle(article), (prevuParNom.get(cle(article)) ?? 0) + Number(ligne.qt_carton ?? 0));
  }

  // Chaines de conditionnement et capacite de chaque produit (a defaut : la cadence de l'article)
  const chaines = machines.filter((machine) => machine.type === "Conditionnement");
  const chaineParId = new Map(chaines.map((machine) => [machine.id, machine]));
  const capaciteParChaineArticle = new Map<string, number>();
  const chainesParArticle = new Map<number, { machineId: number; capacite: number }[]>();
  for (const ligne of produitsMachines) {
    if (!chaineParId.has(ligne.machine_id)) continue;
    const capacite = Number(ligne.capacite) > 0 ? Number(ligne.capacite) : cadenceCommeCapacite(articleParId.get(ligne.article_id)?.cadence);
    if (!capacite) continue;
    capaciteParChaineArticle.set(`${ligne.machine_id}::${ligne.article_id}`, capacite);
    chainesParArticle.set(ligne.article_id, [...(chainesParArticle.get(ligne.article_id) ?? []), { machineId: ligne.machine_id, capacite }]);
  }
  const accepte = (machine: MachineRow, type: string) => !machine.type_produit?.length || !type || typeAccepte(machine.type_produit, type);

  // Habitude de fabrication de chaque article : la derniere machine et plateforme utilisees
  const habitudeParArticle = new Map<number, Habitude>();
  for (const ligne of habitudes) if (ligne.article_id) habitudeParArticle.set(ligne.article_id, ligne);
  const fabrications = machines
    .filter((machine) => machine.type === "Fabrication")
    .sort((a, b) => a.nom.localeCompare(b.nom, "fr", { numeric: true }));
  const capacitesParCle = new Map<string, MachineCapacite>(capacites.map((c) => [`${c.machineId}::${c.articleId}`, c]));

  // Produit de reference d'un nom : le plus commande, sinon celui qui a un stock Max
  const reference = (nom: string) =>
    [...parNom.get(nom)!].sort(
      (a, b) =>
        (commandeParArticle.get(b.id) ?? 0) - (commandeParArticle.get(a.id) ?? 0) ||
        Number(b.max_stock ?? 0) - Number(a.max_stock ?? 0) ||
        a.id - b.id
    )[0];

  const base = noms.map((nom) => {
    const article = reference(nom);
    const memes = parNom.get(nom)!;
    const type = String(article.type_article ?? "").trim();
    const produit: ProduitAPlanifier = {
      articleId: article.id,
      nom: String(article.nom_article ?? ""),
      type,
      cleVrac: article.vrac_article_id ? `v${article.vrac_article_id}` : `f${computeArticleFamilyKey(String(article.nom_article ?? ""), article.gamme)}`,
      contenance: article.contenance,
      piecesParCarton: article.piece_par_carton,
      stockMin: Math.max(0, ...memes.map((a) => Number(a.min_stock ?? 0))),
      stockMax: Math.max(0, ...memes.map((a) => Number(a.max_stock ?? 0))),
      commande: commandeParNom.get(nom) ?? 0,
      stock: stockParNom.get(nom) ?? 0,
      enCours: (enCoursParNom.get(nom) ?? 0) + (prevuParNom.get(nom) ?? 0),
      dateCommande: dateParNom.get(nom) ?? null,
      chaines: [],
      cadenceManquante: false,
      composants: null,
      limites: { min: null, max: null },
      fabricationId: null,
      plateforme: "M",
      // Depuis le PDP, un produit non demande ne fabrique rien (il peut seulement partager le Min d'un vrac)
      voulus: voulus ? (voulusParNom.get(nom) ?? { cartons: 0, motif: "stock" as const }) : undefined,
    };
    return produit;
  });
  // Seuls les produits qui ont quelque chose a produire (ou, depuis le PDP, ceux qu'il demande)
  const aProduire = base.filter((p) =>
    voulus
      ? (p.voulus?.cartons ?? 0) > 0
      : manqueCommandes(p) > 0 || besoinStock(p, 0) > 0
  );

  // Les autres contenances des memes vracs (avec un stock Max) peuvent prendre une partie du Min d'une preparation
  const vracs = new Set(aProduire.map((p) => p.cleVrac));
  const dejaRetenus = new Set(aProduire);
  const candidats = [...aProduire, ...base.filter((p) => !dejaRetenus.has(p) && p.stockMax > 0 && vracs.has(p.cleVrac))];

  // Recettes : des produits a produire et des programmes en cours (leurs articles de conditionnement sont reserves)
  const enCoursCodes = avancement.filter((c) => c.articleId && c.cartonRestant > 0 && String(c.dateJour).slice(0, 10) >= limite);
  const idsRecettes = [
    ...new Set([
      ...candidats.map((p) => p.articleId),
      ...enCoursCodes.map((c) => c.articleId as number),
      ...nonConfirmees.map((l) => l.article_id as number),
    ]),
  ];
  const recettes = await lireParIds<{ id: number; article_pf_id: number; article_mp_id: number; quantite: number | null }>(
    "recettes_pf",
    "id, article_pf_id, article_mp_id, quantite",
    "article_pf_id",
    idsRecettes
  );
  const mp = await lireParIds<{ id: number; nom_article: string | null; categorie: string | null }>(
    "articles_matiere_premiere",
    "id, nom_article, categorie",
    "id",
    [...new Set(recettes.map((r) => r.article_mp_id))]
  );
  const conditionnement = new Map(mp.filter((m) => /CONDITIONNEMENT|FLACONS VERRE/i.test(m.categorie ?? "")).map((m) => [m.id, m]));
  const composantsParArticle = new Map<number, { mpId: number; parCarton: number }[]>();
  for (const ligne of recettes) {
    const lot = Number(articleParId.get(ligne.article_pf_id)?.quantite_recette_base ?? 0);
    if (!conditionnement.has(ligne.article_mp_id) || !(Number(ligne.quantite) > 0) || !(lot > 0)) continue;
    composantsParArticle.set(ligne.article_pf_id, [
      ...(composantsParArticle.get(ligne.article_pf_id) ?? []),
      { mpId: ligne.article_mp_id, parCarton: Number(ligne.quantite) / lot },
    ]);
  }

  const reserve = new Map<number, number>();
  const reserverPour = (articleId: number, cartons: number) => {
    for (const composant of composantsParArticle.get(articleId) ?? []) {
      reserve.set(composant.mpId, (reserve.get(composant.mpId) ?? 0) + composant.parCarton * cartons);
    }
  };
  for (const code of enCoursCodes) reserverPour(code.articleId as number, code.cartonRestant);
  for (const ligne of nonConfirmees) reserverPour(ligne.article_id as number, Number(ligne.qt_carton ?? 0));
  const stockDepotE = new Map(stockMp.map((s) => [s.article_id, s.stock]));
  const stockComposants = new Map(
    [...conditionnement.keys()].map((id) => {
      const reste = Math.max(0, (reserve.get(id) ?? 0) - (ti.get(id)?.deduction ?? 0));
      return [id, Math.max(0, (stockDepotE.get(id) ?? 0) - reste)];
    })
  );

  for (const produit of candidats) {
    const article = articleParId.get(produit.articleId) as ArticleRow;
    const memes = [article, ...parNom.get(cle(article))!.filter((a) => a.id !== article.id)];
    produit.composants = memes.map((a) => composantsParArticle.get(a.id)).find(Boolean) ?? null;
    produit.chaines = (memes.map((a) => chainesParArticle.get(a.id)).find(Boolean) ?? []).filter((c) =>
      accepte(chaineParId.get(c.machineId) as MachineRow, produit.type)
    );

    const habitude = memes.map((a) => habitudeParArticle.get(a.id)).find(Boolean);
    const habituelle = fabrications.find((m) => m.id === habitude?.machine_fabrication_id && accepte(m, produit.type));
    const machine =
      habituelle ?? fabrications.find((m) => m.type_produit?.length && produit.type && typeAccepte(m.type_produit, produit.type));
    produit.cadenceManquante = produit.chaines.length === 0 && !cadenceCommeCapacite(article.cadence);
    produit.fabricationId = machine?.id ?? null;
    produit.plateforme = (habituelle ? habitude?.plateforme : null) || (machine?.zone === "Automatique" ? "A" : "M");
    produit.limites = limitesDuLot(
      machine ? limitesMachineFabrication(capacitesParCle, machine.id, article.vrac_article_id, article.id) : null,
      { min: article.min_vrac, max: produit.plateforme === "A" ? article.max_vrac_auto : article.vrac_max_manuel }
    );
  }

  const aCompleter: ACompleter[] = [];
  for (const produit of aProduire) {
    const article = articleParId.get(produit.articleId) as ArticleRow;
    const manque: ACompleter["manque"] = [];
    if (!(Number(produit.contenance) > 0)) manque.push("contenance");
    if (!(Number(produit.piecesParCarton) > 0)) manque.push("pieces");
    if (produit.cadenceManquante) manque.push("cadence");
    const { min, max } = produit.limites;
    if (min && max && min > max) manque.push("vrac");
    if (manque.length === 0) continue;
    const commandes = manqueCommandes(produit);
    aCompleter.push({
      articleId: produit.articleId,
      nom: produit.nom,
      cartons: produit.voulus ? produit.voulus.cartons : commandes > 0 ? commandes : Math.ceil(produit.stockMax - stockApresCommandes(produit)),
      motif: produit.voulus ? produit.voulus.motif : commandes > 0 ? "commande" : "stock",
      contenance: produit.contenance,
      piecesParCarton: produit.piecesParCarton,
      cadence: article.cadence,
      minVrac: article.min_vrac,
      maxVrac: produit.plateforme === "A" ? article.max_vrac_auto : article.vrac_max_manuel,
      plateforme: produit.plateforme,
      manque,
    });
  }
  aCompleter.sort((a, b) => a.motif.localeCompare(b.motif) || a.nom.localeCompare(b.nom, "fr"));

  // Temps deja pris sur les chaines par les programmes existants
  const joursDuMois = finMois ? joursDeTravail(debut, NOMBRE_DE_JOURS).filter((jour) => jour <= finMois) : [];
  const jours = joursDuMois.length > 0 ? joursDuMois : joursDeTravail(debut, NOMBRE_DE_JOURS);
  const chaineParNom = new Map(chaines.map((machine) => [cleChaine(machine.zone, machine.nom), machine.id]));
  const minutesPrises = new Map<string, number>();
  const detailsPris = new Map<string, string[]>();
  const journees = new Set(jours);
  for (const ligne of lignesRecentes) {
    if (!journees.has(ligne.date_jour) || ligne.programme_termine || !ligne.article_id) continue;
    const machineId = chaineParNom.get(cleChaine(ligne.zone, ligne.chaine));
    const pieces = Number(articleParId.get(ligne.article_id)?.piece_par_carton ?? 0);
    const capacite = machineId
      ? (capaciteParChaineArticle.get(`${machineId}::${ligne.article_id}`) ??
        cadenceCommeCapacite(articleParId.get(ligne.article_id)?.cadence))
      : null;
    if (!machineId || !capacite || !pieces) continue;
    const cleJour = `${ligne.date_jour}::${machineId}`;
    minutesPrises.set(cleJour, (minutesPrises.get(cleJour) ?? 0) + (Number(ligne.qt_carton ?? 0) * pieces) / capacite);
    const nomPris = String(articleParId.get(ligne.article_id)?.nom_article ?? "").trim();
    detailsPris.set(cleJour, [...(detailsPris.get(cleJour) ?? []), `${nomPris} ${Math.round(Number(ligne.qt_carton ?? 0)).toLocaleString("fr-FR")} ct`]);
  }

  const resultat = calculerPlanification({
    produits: candidats,
    chaines: chaines.map((machine) => ({ id: machine.id, zone: machine.zone || "-", nom: machine.nom })),
    stockComposants,
    nomsComposants: new Map([...conditionnement.values()].map((m) => [m.id, m.nom_article ?? `Article ${m.id}`])),
    jours,
    minutesPrises,
    detailsPris,
  });

  return {
    ...resultat,
    aCompleter,
    jours,
    nombreProduits: aProduire.length,
    fabrications: Object.fromEntries(fabrications.map((machine) => [machine.id, machine.nom])),
    articlesChoix: finis
      .map((article) => ({ id: article.id, label: String(article.nom_article ?? "").trim(), type: String(article.type_article ?? "").trim() }))
      .sort((a, b) => a.label.localeCompare(b.label, "fr", { sensitivity: "base" })),
    chaines: Object.fromEntries(chaines.map((machine) => [machine.id, machine.type_produit ?? []])),
  };
}
