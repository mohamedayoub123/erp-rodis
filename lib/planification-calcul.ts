// Planification automatique : calcul seul (aucun acces base).
// 1) d'abord les manques des commandes (la plus ancienne en premier), 2) puis remettre au Max les produits arrives au Min.
// Le Min / Max de stock se regarde sur ce qui reste une fois TOUTES les commandes livrees (stockApresCommandes).
// Une commande prend toutes les chaines libres qui savent la faire, le meme jour, pour finir au plus vite ; une 2eme journee seulement
// si elles ne suffisent pas. Le stock se melange : jour apres jour, les produits prennent une chaine chacun a tour de role (le plus
// en manque d'abord), puis les chaines restees libres, pour arriver ensemble vers leur Max ; un produit seul garde toutes les chaines.
// Le stock ne passe que sur le temps qui reste apres les commandes. Les articles de conditionnement d'une commande en attente
// sont gardes pour elle.
// UNE preparation par vrac : le Min (kg) se partage entre toutes les contenances de ce vrac, sur les memes journees.
// Le vrac est par 50 kg (lib/vrac-par-50.ts). Un produit sans stock vise (Max = 0) garde le besoin en cartons : le reste
// du vrac est a recuperer. S'il manque des articles de conditionnement, on programme ce que ceux qui sont en stock permettent ;
// le reste est signale (non planifie : composants) et reprogramme au calcul suivant, quand des articles sont rentres.

import { HEURES_PAR_JOUR, type LimitesKg } from "@/lib/machine-capacite";
import { MARQUE_RECUPERATION } from "@/lib/marque-recuperation";
import { arrondirEnBatchs } from "@/lib/programme-auto-quantites";
import { bornesPar50, PAS_VRAC, parPasInferieur, parPasProche, parPasSuperieur } from "@/lib/vrac-par-50";

export const MINUTES_PAR_JOUR = HEURES_PAR_JOUR * 60;
// On ne commence pas un produit pour moins que ca en fin de journee
const MINUTES_MINIMUM = 30;
const EPS = 1e-6;

export type Motif = "commande" | "stock";

export type ProduitAPlanifier = {
  articleId: number;
  nom: string;
  type: string;
  cleVrac: string; // les contenances d'un meme vrac ont la meme
  contenance: number | null;
  piecesParCarton: number | null;
  stockMin: number;
  stockMax: number;
  commande: number; // cartons des commandes non livrees
  stock: number; // produit fini
  enCours: number; // cartons deja dans un programme
  dateCommande: string | null;
  chaines: { machineId: number; capacite: number }[]; // pieces par minute
  cadenceManquante: boolean; // ni cadence sur l'article ni capacite sur une chaine
  composants: { mpId: number; parCarton: number }[] | null; // null : pas de recette
  limites: LimitesKg; // kg d'une preparation
  fabricationId: number | null;
  plateforme: string;
  // Quantite choisie dans le PDP : remplace le calcul des commandes et du stock Min / Max pour ce produit. "urgent" : les cartons qui
  // couvrent le manque des commandes (sans lui, toute une quantite "commande" est urgente) ; le reste passe en stock.
  voulus?: { cartons: number; motif: Motif; urgent?: number };
};

export type ChaineConditionnement = { id: number; zone: string; nom: string };

export type LignePlanifiee = {
  cle: string;
  date: string;
  machineId: number;
  zone: string;
  chaine: string;
  articleId: number;
  nom: string;
  type: string;
  cartons: number;
  vrac: number;
  fabricationId: number | null;
  plateforme: string;
  minutes: number;
  cartonsPossibles: number; // ce que la chaine fait de ce produit en une journee
  motif: Motif;
  note: string | null;
  resteApresLivraison: number; // stock + programmes en cours - toutes les commandes (negatif = il manque)
  stockMin: number;
  stockMax: number;
  // Pour changer les quantites a l'ecran (lib/planification-quantites.ts)
  cleVrac: string;
  kgCarton: number;
  vracMin: number | null;
  vracMax: number | null;
  minutesDejaPrises: number; // chaine deja occupee ce jour par les programmes enregistres
  dejaProgramme: string[]; // ces programmes : produit et cartons (pour que l'ecran dise ce qui remplit deja la chaine)
  minutesSupplementaires: number; // minutes de cette ligne au-dela des 8 h (vrac complet : cartons en plus en heures supplementaires)
  // Ligne dont l'article a ete choisi a la main dans l'ecran (pas propose par le calcul) : pas de "apres livraison"
  choisie?: boolean;
};

export type RaisonNonPlanifie = "composants" | "chaine" | "fiche" | "recette" | "delai";

export type NonPlanifie = {
  articleId: number;
  nom: string;
  cartons: number;
  motif: Motif;
  raison: RaisonNonPlanifie;
  details: string[];
};

export type EntreesPlanification = {
  produits: ProduitAPlanifier[]; // a produire, et les autres contenances de leurs vracs
  chaines: ChaineConditionnement[];
  stockComposants: Map<number, number>; // disponible
  nomsComposants: Map<number, string>;
  jours: string[]; // journees de travail, dans l'ordre
  minutesPrises: Map<string, number>; // "date::machineId" -> minutes deja programmees
  detailsPris?: Map<string, string[]>; // "date::machineId" -> programmes deja enregistres (produit et cartons), pour l'affichage
};

const nombre = (valeur: number) => Math.round(valeur).toLocaleString("fr-FR");
const arrondi2 = (valeur: number) => Math.round(valeur * 100) / 100;
const entierSup = (valeur: number) => Math.ceil(valeur - EPS);
const entierInf = (valeur: number) => Math.floor(valeur + EPS);

// Cartons d'une quantite choisie dans le PDP qui couvrent le manque des commandes : passent avec les commandes, avant tout stock
function cartonsUrgents(voulus: NonNullable<ProduitAPlanifier["voulus"]>): number {
  return voulus.motif === "commande" ? Math.max(0, Math.min(voulus.cartons, voulus.urgent ?? voulus.cartons)) : 0;
}

export function manqueCommandes(produit: ProduitAPlanifier): number {
  if (produit.voulus) return cartonsUrgents(produit.voulus);
  return Math.max(0, entierSup(produit.commande - Math.max(0, produit.stock) - Math.max(0, produit.enCours)));
}

// Cartons a remettre en stock avant tout programme : jusqu'au Max quand le reste apres les commandes est au Min ou en dessous, et aussi
// tant qu'un remplissage est commence (programmes en cours) et que le Max n'est pas atteint ; une fois au Max, on attend le Min.
export function besoinStock(produit: ProduitAPlanifier, dejaPrevu: number): number {
  // Le reste de la quantite (apres les cartons urgents des commandes) passe en stock, apres toutes les commandes
  if (produit.voulus) return produit.voulus.cartons > cartonsUrgents(produit.voulus) ? Math.max(0, produit.voulus.cartons - dejaPrevu) : 0;
  const reste = stockApresCommandes(produit);
  const enRemplissage = produit.enCours > 0 && reste < produit.stockMax;
  if (!(produit.stockMax > 0) || (reste > produit.stockMin && !enRemplissage)) return 0;
  return Math.max(0, entierSup(produit.stockMax - reste - dejaPrevu));
}

// Stock une fois toutes les commandes servies, sans ce que la planification ajoute
export function stockApresCommandes(produit: ProduitAPlanifier): number {
  return Math.max(0, produit.stock) + Math.max(0, produit.enCours) - produit.commande;
}

type Candidat = { produit: ProduitAPlanifier; besoin: number };
type Quantite = {
  produit: ProduitAPlanifier;
  motif: Motif;
  besoin: number; // 0 : contenance ajoutee pour partager le Min d'une preparation
  cartons: number;
  vrac: number;
  note: string | null;
  recuperation: boolean;
};
// La cuve et les limites d'une preparation de vrac : celles de sa plus grosse contenance
type Cuve = { fabricationId: number | null; plateforme: string; min: number | null; max: number | null };
// surplus : kg de vrac ajoutes pour completer une preparation (journee pleine en automatique), a recuperer apres les cartons
type Part = { date: string; machineId: number; capacite: number; vrac: number; cartons: number; minutes: number; surplus: number };

// Une chaine qui fait sa journee entiere en automatique (plateforme A) prepare des preparations pleines : meme regle que le programme par
// ligne (arrondirEnBatchs : le nombre de batchs le plus proche), mais seulement vers le haut. Les cartons du vrac en plus se font en
// heures supplementaires, au plus MINUTES_SUPPLEMENTAIRES_MAX par chaine et par jour, avec les articles encore disponibles ; ce qui n'a
// pas de carton reste en vrac a recuperer.
const MINUTES_SUPPLEMENTAIRES_MAX = 60;
const MINUTES_JOURNEE_PLEINE = 470;
// Plateforme et Max sont ceux de la CUVE de la preparation (celle du produit de reference du vrac, partagee par toutes ses contenances),
// pas ceux du produit : une contenance de plateforme M dans une preparation de plateforme A monte aussi au batch entier.
function surplusPourPreparationPleine(produit: ProduitAPlanifier, cuve: Cuve, vrac: number, cartons: number, capacite: number, finDeJournee: number): number {
  const max = cuve.max;
  if (cuve.plateforme !== "A" || !max || max <= 0 || finDeJournee < MINUTES_JOURNEE_PLEINE) return 0;
  const complet = arrondirEnBatchs(vrac, max).vrac;
  if (!(complet > vrac + EPS)) return 0;
  const cartonsEnPlus = entierSup(complet / kgDuCarton(produit)) - cartons;
  const minutesEnPlus = (Math.max(0, cartonsEnPlus) * (produit.piecesParCarton as number)) / capacite;
  return minutesEnPlus <= MINUTES_SUPPLEMENTAIRES_MAX + EPS ? complet - vrac : 0;
}
type Essai = { parts: Part[]; resteVrac: number; resteCartons: number; fin: number; premiere: number };
// Un produit de stock qui attend son tour : ce qui reste a placer (vrac et cartons) et ce qui est deja sur les lignes
type PourTour = { quantite: Quantite; cuve: Cuve; minimumKg: number; reste: Quantite; resteCartons: number; dejaFait: number; fini: boolean };

const kgDuCarton = (produit: ProduitAPlanifier) => (produit.contenance ?? 0) * (produit.piecesParCarton ?? 0);

// Chaque produit au multiple de 50 le plus proche, puis le total ramene entre le plancher et le plafond de la preparation
function arrondirPar50(quantites: Quantite[], bornes: { plancher: number; plafond: number }) {
  for (const q of quantites) q.vrac = Math.max(PAS_VRAC, parPasProche(q.vrac));
  const total = () => quantites.reduce((somme, q) => somme + q.vrac, 0);
  const plusGros = () => quantites.reduce((a, b) => (b.vrac > a.vrac ? b : a));
  while (total() < bornes.plancher) plusGros().vrac += PAS_VRAC;
  while (total() > bornes.plafond && plusGros().vrac > PAS_VRAC) plusGros().vrac -= PAS_VRAC;
}

export function calculerPlanification(entrees: EntreesPlanification): { lignes: LignePlanifiee[]; nonPlanifies: NonPlanifie[] } {
  let disponible = new Map(entrees.stockComposants);
  const charge = new Map(entrees.minutesPrises);
  const chaineParId = new Map(entrees.chaines.map((chaine) => [chaine.id, chaine]));
  const lignes: LignePlanifiee[] = [];
  const nonPlanifies: NonPlanifie[] = [];
  const dejaPlanifie = new Map<number, number>();
  const bloques = new Set<number>();
  // Produits programmes pour une partie seulement (articles de conditionnement en manque) : cartons restant a programmer
  const resteArticles = new Map<number, number>();
  // Ce qui est deja prevu pour chaque vrac : ses journees et sa cuve
  const preparationDuVrac = new Map<string, { dates: Set<string>; cuve: Cuve }>();
  const contenancesDuVrac = new Map<string, ProduitAPlanifier[]>();
  for (const produit of entrees.produits) {
    contenancesDuVrac.set(produit.cleVrac, [...(contenancesDuVrac.get(produit.cleVrac) ?? []), produit]);
  }

  // Cartons faisables avec les articles de conditionnement encore disponibles
  const cartonsPossiblesComposants = (produit: ProduitAPlanifier) =>
    (produit.composants ?? []).reduce(
      (mini, composant) => Math.min(mini, entierInf(Math.max(0, disponible.get(composant.mpId) ?? 0) / composant.parCarton)),
      Number.POSITIVE_INFINITY
    );
  const reserver = (produit: ProduitAPlanifier, cartons: number) => {
    for (const composant of produit.composants ?? []) {
      disponible.set(composant.mpId, (disponible.get(composant.mpId) ?? 0) - composant.parCarton * cartons);
    }
  };
  const prevu = (produit: ProduitAPlanifier) => dejaPlanifie.get(produit.articleId) ?? 0;

  function probleme({ produit, besoin }: Candidat): { raison: RaisonNonPlanifie; details: string[] } | null {
    if (!produit.contenance || produit.contenance <= 0 || !produit.piecesParCarton || produit.piecesParCarton <= 0) {
      return { raison: "fiche", details: ["Contenance ou pieces par carton manquantes sur l'article"] };
    }
    const { min, max } = produit.limites;
    if (min && max && min > max) {
      return { raison: "fiche", details: [`Min vrac (${nombre(min)} kg) plus grand que le Max (${nombre(max)} kg) sur l'article`] };
    }
    if (!produit.composants || produit.composants.length === 0) {
      return { raison: "recette", details: ["Pas de recette de conditionnement : impossible de verifier les articles"] };
    }
    const manquants = produit.composants.filter(
      (composant) => (disponible.get(composant.mpId) ?? 0) + EPS < composant.parCarton * besoin
    );
    if (manquants.length > 0) {
      return {
        raison: "composants",
        details: manquants.map(
          (composant) =>
            `${entrees.nomsComposants.get(composant.mpId) ?? `Article ${composant.mpId}`} : il faut ${nombre(composant.parCarton * besoin)}, disponible ${nombre(Math.max(0, disponible.get(composant.mpId) ?? 0))}`
        ),
      };
    }
    if (produit.chaines.every((chaine) => !chaineParId.has(chaine.machineId) || !(chaine.capacite > 0))) {
      return {
        raison: "chaine",
        details: [produit.cadenceManquante ? "Cadence manquante sur l'article" : "Aucune chaine avec une capacite pour ce produit"],
      };
    }
    return null;
  }

  // Les contenances de ce vrac qui peuvent encore monter vers leur Max : la plus proche de son Min en premier
  function contenancesAvecPlace(cleVrac: string, dansLeGroupe: Map<number, number>) {
    return (contenancesDuVrac.get(cleVrac) ?? [])
      .filter((produit) => produit.stockMax > 0 && !bloques.has(produit.articleId))
      .filter((produit) => probleme({ produit, besoin: 1 }) === null)
      .map((produit) => {
        const sousLeMax = produit.stockMax - stockApresCommandes(produit) - prevu(produit) - (dansLeGroupe.get(produit.articleId) ?? 0);
        return { produit, place: Math.max(0, Math.min(entierInf(sousLeMax), cartonsPossiblesComposants(produit))) };
      })
      .filter((contenance) => contenance.place > 0)
      .sort(
        (a, b) =>
          stockApresCommandes(a.produit) - a.produit.stockMin - (stockApresCommandes(b.produit) - b.produit.stockMin) ||
          a.produit.articleId - b.produit.articleId
      );
  }

  function cuveDe(groupe: Candidat[]): { cuve: Cuve; reference: ProduitAPlanifier } {
    const kg = (c: Candidat) => c.besoin * kgDuCarton(c.produit);
    const { produit } = groupe.reduce((a, b) => (kg(b) > kg(a) ? b : a));
    const { min, max } = produit.limites;
    return { reference: produit, cuve: { fabricationId: produit.fabricationId, plateforme: produit.plateforme, min, max } };
  }

  // Une preparation de vrac pour toutes les contenances du groupe : cartons et kg de chacune. Reserve les articles.
  function preparer(groupe: Candidat[], motif: Motif, cuve: Cuve, reference: ProduitAPlanifier): Quantite[] {
    const total = groupe.reduce((somme, c) => somme + c.besoin * kgDuCarton(c.produit), 0);
    const { min, max } = cuve;
    const bornes = bornesPar50(total, { min, max });
    const preparations = bornes ? bornes.preparations : max && max > 0 ? Math.max(1, entierSup(total / max)) : 1;
    const supplement = min && min > 0 ? Math.max(0, preparations * min - total) : 0;

    const nouvelle = (produit: ProduitAPlanifier, sonMotif: Motif, besoin: number): Quantite => ({
      produit,
      motif: sonMotif,
      besoin,
      cartons: besoin,
      vrac: besoin * kgDuCarton(produit),
      note: null,
      recuperation: false,
    });
    const quantites = groupe.map(({ produit, besoin }) => nouvelle(produit, motif, besoin));

    // Le Min n'est pas atteint : le reste va aux contenances de ce vrac qui sont sous leur Max ; s'il n'y a plus de
    // place, aux produits avec un stock vise ; sinon au plus gros, qui le laisse en vrac a recuperer
    let reste = supplement;
    if (reste > EPS) {
      const dansLeGroupe = new Map(groupe.map((c) => [c.produit.articleId, c.besoin]));
      for (const { produit, place } of contenancesAvecPlace(reference.cleVrac, dansLeGroupe)) {
        if (reste <= EPS) break;
        const donne = Math.min(reste, place * kgDuCarton(produit));
        let q = quantites.find((candidate) => candidate.produit.articleId === produit.articleId);
        if (!q) {
          q = nouvelle(produit, "stock", 0);
          quantites.push(q);
        }
        q.vrac += donne;
        reste -= donne;
      }
    }
    if (reste > EPS) {
      const stockes = quantites.filter((q) => q.produit.stockMax > 0);
      const preneurs = stockes.length > 0 ? stockes : [quantites.reduce((a, b) => (b.vrac > a.vrac ? b : a))];
      const poids = preneurs.reduce((somme, q) => somme + q.vrac, 0);
      for (const q of preneurs) q.vrac += (reste * q.vrac) / poids;
    }
    if (bornes) arrondirPar50(quantites, bornes);

    for (const q of quantites) {
      const parCarton = kgDuCarton(q.produit);
      const remplis = entierSup(q.vrac / parCarton);
      // Sans stock vise, un carton entier de trop (ou plus) n'est pas conditionne : le besoin reste le besoin
      const voulus = q.produit.stockMax > 0 || q.vrac - q.besoin * parCarton < parCarton - EPS ? remplis : q.besoin;
      const ecart = voulus > q.besoin ? Math.max(0, Math.min(voulus - q.besoin, cartonsPossiblesComposants(q.produit))) : voulus - q.besoin;
      q.cartons = q.besoin + ecart;
      reserver(q.produit, ecart); // negatif : rend les articles des cartons qu'on ne fait pas
      q.recuperation = remplis > q.cartons;

      const besoinTexte = `${q.motif === "commande" ? "Manque commandes" : "Besoin stock"} ${nombre(q.besoin)} cartons`;
      if (q.recuperation) {
        // La ligne garde ses cartons au Dispatch (lib/marque-recuperation.ts)
        q.note = `Besoin ${nombre(q.cartons)} cartons : ${MARQUE_RECUPERATION} (${nombre(q.vrac - q.cartons * parCarton)} kg)`;
      } else if (q.besoin === 0) {
        q.note = `Meme vrac que ${reference.nom} : partage le Min de ${nombre(min ?? 0)} kg`;
      } else if (q.cartons > q.besoin) {
        const stockFinal = stockApresCommandes(q.produit) + prevu(q.produit) + q.cartons;
        const depasse = q.produit.stockMax > 0 ? Math.round(stockFinal - q.produit.stockMax) : 0;
        q.note =
          `${besoinTexte}, ${supplement > EPS ? "preparation complete" : `vrac par ${PAS_VRAC} kg`}` +
          (depasse > 0 ? ` (depasse le Max de ${nombre(depasse)})` : "");
      }
    }
    return quantites.filter((q) => q.cartons > 0);
  }

  // Remplit les journees demandees avec les chaines donnees, sans rien reserver. Chaque ligne prend un multiple de 50 kg,
  // et au moins "minimumKg" quand elle est seule a faire sa preparation.
  // maxChaines : au plus ce nombre de chaines par journee pour ce produit (le stock se melange avec les autres produits au premier tour)
  function remplir(
    quantite: Quantite,
    chaines: ProduitAPlanifier["chaines"],
    minimumKg: number,
    journees: number[],
    maxChaines = Number.POSITIVE_INFINITY,
    cuveDeLaPreparation?: Cuve
  ): Essai {
    const { produit, recuperation } = quantite;
    const cuve = cuveDeLaPreparation ?? { fabricationId: produit.fabricationId, plateforme: produit.plateforme, min: produit.limites.min, max: produit.limites.max };
    const pieces = produit.piecesParCarton as number;
    const parCarton = kgDuCarton(produit);
    const par50 = Math.abs(quantite.vrac - parPasProche(quantite.vrac)) < EPS;
    let vracReste = quantite.vrac;
    let cartonsReste = quantite.cartons;
    let fin = 0;
    const parts: Part[] = [];
    // Jamais un carton de plus que ce qui est reserve : chaque morceau arrondi au carton du dessus pourrait sinon depasser de quelques
    // cartons les articles de conditionnement (et fausser ce qui reste pour les produits suivants)
    const plafonne = !recuperation;

    for (const index of journees) {
      if (vracReste <= EPS) break;
      const date = entrees.jours[index];
      const libres = [...chaines];
      let prisCeJour = 0;
      while (vracReste > EPS && libres.length > 0 && prisCeJour < maxChaines) {
        if (plafonne && cartonsReste <= 0) {
          vracReste = 0; // ce qui reste du vrac ne fait plus un carton : il est a recuperer
          break;
        }
        const aFaire = recuperation ? cartonsReste : entierSup(vracReste / parCarton);
        const options = libres.flatMap((chaine) => {
          const prises = charge.get(`${date}::${chaine.machineId}`) ?? 0;
          const parJour = entierInf((MINUTES_PAR_JOUR * chaine.capacite) / pieces) * parCarton;
          const pas = par50 && parJour >= PAS_VRAC ? PAS_VRAC : parCarton;
          const minimum = Math.max(pas, parPasInferieur(Math.min(parPasSuperieur(minimumKg, pas), parJour), pas));
          const tient = entierInf((Math.max(0, MINUTES_PAR_JOUR - prises) * chaine.capacite) / pieces);

          let vrac = tient >= aFaire ? vracReste : parPasInferieur(tient * parCarton, pas);
          const tout = vrac >= vracReste - EPS;
          if (!tout) {
            // Garder une derniere ligne au moins egale au Min ; si c est impossible et que tout tient en une journee, attendre
            if (vracReste - vrac < minimum - EPS) {
              const reduit = parPasInferieur(vracReste - minimum, pas);
              if (reduit >= minimum - EPS) vrac = reduit;
              else if (vracReste <= parJour + EPS) return [];
            }
            if (vrac < minimum - EPS) return [];
          }
          const remplis = entierSup(vrac / parCarton);
          const cartons = plafonne ? Math.min(remplis, cartonsReste) : !recuperation ? remplis : tout ? cartonsReste : Math.min(remplis, cartonsReste);
          const minutes = (cartons * pieces) / chaine.capacite;
          // Pas de produit commence pour quelques minutes en fin de journee
          if (!tout && minutes < MINUTES_MINIMUM) return [];
          if (tout && minutes > MINUTES_PAR_JOUR - prises + EPS) return [];
          return [{ chaine, vrac, cartons, minutes, prises, tout }];
        });
        if (options.length === 0) break;
        // Une chaine qui finit tout ce jour (la plus tot libre) ; sinon celle qui en fait le plus
        options.sort(
          (a, b) =>
            Number(b.tout) - Number(a.tout) ||
            (a.tout ? a.prises + a.minutes - (b.prises + b.minutes) : b.vrac - a.vrac || a.prises - b.prises) ||
            a.chaine.machineId - b.chaine.machineId
        );
        const choix = options[0];
        const { machineId, capacite } = choix.chaine;
        const surplus = surplusPourPreparationPleine(produit, cuve, choix.vrac, choix.cartons, capacite, choix.prises + choix.minutes);
        parts.push({ date, machineId, capacite, vrac: choix.vrac, cartons: choix.cartons, minutes: choix.minutes, surplus });
        libres.splice(libres.indexOf(choix.chaine), 1);
        prisCeJour++;
        vracReste -= choix.vrac;
        cartonsReste -= choix.cartons;
        fin = Math.max(fin, index * MINUTES_PAR_JOUR + choix.prises + choix.minutes);
      }
    }
    const resteVrac = Math.max(0, vracReste);
    const resteCartons = resteVrac <= EPS ? 0 : recuperation ? cartonsReste : entierSup(resteVrac / parCarton);
    parts.sort((a, b) => a.date.localeCompare(b.date));
    return { parts, resteVrac, resteCartons, fin: resteVrac <= EPS ? fin : Number.POSITIVE_INFINITY, premiere: chaines[0]?.machineId ?? 0 };
  }

  // Commande (et stock lie a une preparation deja prevue) : toutes les chaines qui savent faire le produit travaillent en meme temps, la
  // premiere journee ; on ne passe a une 2eme journee que si elles ne suffisent pas. Un petit besoin qu'une seule chaine finit dans la
  // journee reste sur une seule chaine. Le stock normal passe par tourDeRole.
  function essayer(quantite: Quantite, minimumKg: number, journees: number[], cuve?: Cuve): Essai {
    const chaines = quantite.produit.chaines.filter((chaine) => chaineParId.has(chaine.machineId) && chaine.capacite > 0);
    return remplir(quantite, chaines, minimumKg, journees, Number.POSITIVE_INFINITY, cuve);
  }

  // reporter : le reste (s'il y en a) n'est pas encore "non programme" : il sera repris par le 2eme tour du stock (chaines restees libres).
  // dejaFait : cartons deja mis sur les lignes au 1er tour, pour que la note "de moins" compte l'ensemble.
  function enregistrer(quantite: Quantite, essai: Essai, cuve: Cuve, reporter = false, dejaFait = 0) {
    const { produit, motif } = quantite;
    // Moins que le besoin a cause des 50 kg : compte sur les cartons vraiment mis sur les lignes
    const faits = dejaFait + essai.parts.reduce((somme, part) => somme + part.cartons, 0);
    const deMoins = !quantite.recuperation && quantite.cartons < quantite.besoin ? quantite.besoin - faits : 0;
    const noteDeBase =
      deMoins > 0
        ? `${motif === "commande" ? "Manque commandes" : "Besoin stock"} ${nombre(quantite.besoin)} cartons : vrac par ${PAS_VRAC} kg, ${nombre(deMoins)} de moins`
        : quantite.note;
    const manqueArticles = resteArticles.get(produit.articleId);
    const note =
      [
        noteDeBase,
        manqueArticles ? `Articles de conditionnement : programme pour ce qui est disponible, reste ${nombre(manqueArticles)} cartons a leur arrivee` : null,
      ]
        .filter(Boolean)
        .join(" - ") || null;

    const preparation = preparationDuVrac.get(produit.cleVrac) ?? { dates: new Set<string>(), cuve };
    preparationDuVrac.set(produit.cleVrac, preparation);

    essai.parts.forEach((part, index) => {
      const chaine = chaineParId.get(part.machineId) as ChaineConditionnement;
      const cle = `${part.date}::${part.machineId}`;
      // Vrac complet : les cartons que ce vrac en plus remplit se font en heures supplementaires, avec les articles encore disponibles
      const parCarton = kgDuCarton(produit);
      let cartons = part.cartons;
      let minutes = part.minutes;
      let minutesSupplementaires = 0;
      const notesDeLigne: string[] = [];
      if (part.surplus > EPS) {
        const cartonsDuVrac = entierSup((part.vrac + part.surplus) / parCarton);
        const enPlus = Math.max(0, Math.min(cartonsDuVrac - cartons, cartonsPossiblesComposants(produit)));
        if (enPlus > 0) {
          reserver(produit, enPlus);
          cartons += enPlus;
          minutesSupplementaires = (enPlus * (produit.piecesParCarton as number)) / part.capacite;
          minutes += minutesSupplementaires;
          notesDeLigne.push(`Preparation complete : ${nombre(enPlus)} cartons en plus en heures supplementaires (${nombre(minutesSupplementaires)} min)`);
        }
        const sansCarton = part.vrac + part.surplus - cartons * parCarton;
        if (sansCarton >= parCarton - EPS) notesDeLigne.push(`${MARQUE_RECUPERATION} (${nombre(sansCarton)} kg)`);
      }
      charge.set(cle, (charge.get(cle) ?? 0) + minutes);
      preparation.dates.add(part.date);
      lignes.push({
        cle: `${cle}::${produit.articleId}::${motif}`,
        date: part.date,
        machineId: chaine.id,
        zone: chaine.zone,
        chaine: chaine.nom,
        articleId: produit.articleId,
        nom: produit.nom,
        type: produit.type,
        cartons,
        vrac: arrondi2(part.vrac + part.surplus),
        fabricationId: cuve.fabricationId,
        plateforme: cuve.plateforme,
        minutes,
        cartonsPossibles: entierInf((MINUTES_PAR_JOUR * part.capacite) / (produit.piecesParCarton as number)),
        motif,
        note: [...notesDeLigne, index === essai.parts.length - 1 && essai.resteVrac <= EPS ? note : null].filter(Boolean).join(" - ") || null,
        resteApresLivraison: stockApresCommandes(produit),
        stockMin: produit.stockMin,
        stockMax: produit.stockMax,
        cleVrac: produit.cleVrac,
        kgCarton: kgDuCarton(produit),
        vracMin: cuve.min,
        vracMax: cuve.max,
        minutesDejaPrises: entrees.minutesPrises.get(cle) ?? 0,
        dejaProgramme: entrees.detailsPris?.get(cle) ?? [],
        minutesSupplementaires,
      });
      dejaPlanifie.set(produit.articleId, prevu(produit) + cartons);
    });

    if (essai.resteCartons > 0 && !reporter) signalerDelai(produit, motif, essai.resteCartons);
  }

  function signalerDelai(produit: ProduitAPlanifier, motif: Motif, cartons: number) {
    nonPlanifies.push({
      articleId: produit.articleId,
      nom: produit.nom,
      cartons,
      motif,
      raison: "delai",
      details: [`Les chaines sont pleines sur les ${entrees.jours.length} journees calculees`],
    });
  }

  // Stock : tour de role, jour apres jour. Chaque jour les produits prennent une chaine chacun (dans l'ordre de leur besoin : le plus
  // bas par rapport a son Min d'abord), puis un 2eme tour pour les chaines restees libres, etc. Un produit seul garde toutes les
  // chaines ; plusieurs produits se melangent sur les chaines et arrivent ensemble vers leur Max, sans qu'une chaine reste vide.
  function tourDeRole(produits: PourTour[]) {
    for (let index = 0; index < entrees.jours.length && produits.some((p) => !p.fini); index++) {
      const prises = new Map<PourTour, Set<number>>();
      const sansPlace = new Set<PourTour>();
      let place = true;
      while (place) {
        place = false;
        for (const p of produits) {
          if (p.fini || sansPlace.has(p)) continue;
          const dejaCeJour = prises.get(p) ?? new Set<number>();
          const chaines = p.quantite.produit.chaines.filter((chaine) => chaineParId.has(chaine.machineId) && chaine.capacite > 0 && !dejaCeJour.has(chaine.machineId));
          const essai = chaines.length > 0 ? remplir(p.reste, chaines, p.minimumKg, [index], 1, p.cuve) : null;
          if (!essai || essai.parts.length === 0) {
            sansPlace.add(p); // les chaines ne se vident pas dans la journee : inutile de reessayer
            continue;
          }
          enregistrer(p.quantite, essai, p.cuve, true, p.dejaFait);
          for (const part of essai.parts) dejaCeJour.add(part.machineId);
          prises.set(p, dejaCeJour);
          p.dejaFait += essai.parts.reduce((somme, part) => somme + part.cartons, 0);
          p.resteCartons = essai.resteCartons;
          p.fini = essai.resteVrac <= EPS;
          const cartons = p.quantite.recuperation ? essai.resteCartons : Math.min(essai.resteCartons, Math.max(0, p.quantite.cartons - p.dejaFait));
          p.reste = { ...p.reste, vrac: essai.resteVrac, cartons };
          place = true;
        }
      }
    }
    for (const p of produits) if (!p.fini && p.resteCartons > 0) signalerDelai(p.quantite.produit, p.quantite.motif, p.resteCartons);
  }

  const toutesLesJournees = entrees.jours.map((_, index) => index);

  // Les journees deja prevues pour ce vrac d'abord : les contenances se font ensemble
  function journeesPour(cleVrac: string): number[] {
    const dates = preparationDuVrac.get(cleVrac)?.dates;
    if (!dates?.size) return toutesLesJournees;
    return [...toutesLesJournees].sort((a, b) => Number(dates.has(entrees.jours[b])) - Number(dates.has(entrees.jours[a])) || a - b);
  }

  // Une preparation trop petite pour etre coupee en deux (moins de 2 fois le Min) se fait entiere le meme jour : la
  // premiere journee ou toutes ses contenances tiennent (avec le meme Min que le placement, sinon une journee deja en partie prise
  // est choisie puis refusee et rien n'est place), null s il n y en a pas
  function journeeUnique(quantites: Quantite[], journees: number[], minimumKg: number): number | null {
    for (const index of journees) {
      const avant = new Map(charge);
      const tient = quantites.every((quantite) => {
        const essai = essayer(quantite, minimumKg, [index]);
        if (essai.resteVrac > EPS) return false;
        for (const part of essai.parts) {
          const cle = `${part.date}::${part.machineId}`;
          charge.set(cle, (charge.get(cle) ?? 0) + part.minutes);
        }
        return true;
      });
      charge.clear();
      for (const [cle, minutes] of avant) charge.set(cle, minutes);
      if (tient) return index;
    }
    return null;
  }

  // Stock d'un vrac deja prepare pour une commande : il se joint a cette preparation (pas de nouveau Min) quand une
  // journee de la preparation a la place pour tout le besoin
  function joindre(candidat: Candidat): boolean {
    const preparation = preparationDuVrac.get(candidat.produit.cleVrac);
    if (!preparation) return false;
    const avant = new Map(disponible);
    const cuve = { ...preparation.cuve, min: null };
    const journees = toutesLesJournees.filter((index) => preparation.dates.has(entrees.jours[index]));
    const [quantite] = preparer([candidat], "stock", cuve, candidat.produit);
    const essai = quantite ? essayer(quantite, 0, journees, cuve) : null;
    if (!quantite || !essai || essai.resteVrac > EPS) {
      disponible = avant;
      return false;
    }
    enregistrer(quantite, essai, preparation.cuve);
    return true;
  }

  function passe(motif: Motif, besoinDe: (produit: ProduitAPlanifier) => number, ordre: (a: Candidat, b: Candidat) => number) {
    const candidats = entrees.produits
      .filter((produit) => !bloques.has(produit.articleId))
      .map((produit) => ({ produit, besoin: besoinDe(produit) }))
      .filter((c) => c.besoin > 0)
      .sort(ordre);

    const retenus: Candidat[] = [];
    const enAttente: Candidat[] = [];
    for (const candidat of candidats) {
      // Les quelques cartons laisses par l'arrondi par 50 d'un programme deja prevu ne font pas une nouvelle preparation
      const dejaPrevu = candidat.produit.enCours > 0 || dejaPlanifie.has(candidat.produit.articleId);
      const kg = candidat.besoin * kgDuCarton(candidat.produit);
      if (dejaPrevu && kg > 0 && kg < PAS_VRAC / 2) continue;

      const souci = probleme(candidat);
      if (souci) {
        // Il manque des articles de conditionnement : on programme au moins ce que le stock permet, le reste attend leur arrivee
        // (les cartons restants sont signales, et reproposes au calcul suivant quand des articles sont rentres)
        const possibles = souci.raison === "composants" ? Math.min(candidat.besoin, cartonsPossiblesComposants(candidat.produit)) : 0;
        const partiel = possibles >= 1 && probleme({ produit: candidat.produit, besoin: possibles }) === null;
        const reste = candidat.besoin - (partiel ? possibles : 0);
        bloques.add(candidat.produit.articleId);
        nonPlanifies.push({
          articleId: candidat.produit.articleId,
          nom: candidat.produit.nom,
          cartons: reste,
          motif,
          raison: souci.raison,
          details: partiel
            ? [
                `Programme pour ${nombre(possibles)} cartons (ce que les articles disponibles permettent) : reste ${nombre(reste)} cartons a programmer quand les articles arrivent`,
                ...souci.details,
              ]
            : souci.details,
        });
        if (!partiel) {
          enAttente.push(candidat);
          continue;
        }
        resteArticles.set(candidat.produit.articleId, reste);
        reserver(candidat.produit, possibles);
        // Une commande garde pour elle les autres articles du reste : le stock ne les prend pas
        if (motif === "commande") reserver(candidat.produit, reste);
        retenus.push({ produit: candidat.produit, besoin: possibles });
        continue;
      }
      reserver(candidat.produit, candidat.besoin);
      retenus.push(candidat);
    }

    // Les commandes passent avant le stock : leurs articles de conditionnement deja la ne servent a rien d autre
    if (motif === "commande") for (const { produit, besoin } of enAttente) reserver(produit, besoin);

    const groupes = new Map<string, Candidat[]>();
    for (const candidat of retenus) {
      const cle = candidat.produit.cleVrac;
      groupes.set(cle, [...(groupes.get(cle) ?? []), candidat]);
    }
    // Stock : tour de role entre les produits (voir tourDeRole). Restent a part : les commandes (elles prennent toutes les chaines capables),
    // le stock lie a une preparation deja prevue pour son vrac et les preparations trop petites pour etre coupees.
    const aTourner: PourTour[] = [];
    for (const [cleVrac, membres] of groupes) {
      const groupe = motif === "stock" ? membres.filter((candidat) => !joindre(candidat)) : membres;
      if (groupe.length === 0) continue;
      const { cuve, reference } = cuveDe(groupe);
      const quantites = preparer(groupe, motif, cuve, reference);
      // La preparation a une seule contenance : chaque journee doit atteindre le Min
      const minimumKg = quantites.length === 1 ? (cuve.min ?? 0) : 0;
      // Les commandes d'abord, puis les plus grosses
      quantites.sort((a, b) => a.motif.localeCompare(b.motif) || b.vrac - a.vrac);
      let journees = journeesPour(cleVrac);
      const petite = Boolean(cuve.min) && quantites.reduce((somme, q) => somme + q.vrac, 0) < 2 * (cuve.min as number);
      if (petite) {
        const seule = journeeUnique(quantites, journees, minimumKg);
        if (seule !== null) journees = [seule];
      }
      const auTour = motif === "stock" && !petite && !preparationDuVrac.get(cleVrac)?.dates.size;
      for (const quantite of quantites) {
        if (!auTour) {
          enregistrer(quantite, essayer(quantite, minimumKg, journees, cuve), cuve);
          continue;
        }
        const resteCartons = quantite.recuperation ? quantite.cartons : entierSup(quantite.vrac / kgDuCarton(quantite.produit));
        aTourner.push({ quantite, cuve, minimumKg, reste: quantite, resteCartons, dejaFait: 0, fini: false });
      }
    }
    tourDeRole(aTourner);
  }

  passe("commande", manqueCommandes, (a, b) =>
    (a.produit.dateCommande ?? "9999").localeCompare(b.produit.dateCommande ?? "9999") || a.produit.nom.localeCompare(b.produit.nom, "fr")
  );
  passe(
    "stock",
    (produit) => besoinStock(produit, prevu(produit)),
    (a, b) =>
      stockApresCommandes(a.produit) - a.produit.stockMin - (stockApresCommandes(b.produit) - b.produit.stockMin) ||
      a.produit.nom.localeCompare(b.produit.nom, "fr")
  );

  lignes.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.zone.localeCompare(b.zone, "fr") ||
      a.chaine.localeCompare(b.chaine, "fr", { numeric: true }) ||
      a.motif.localeCompare(b.motif) // sur une meme chaine, la commande avant le stock
  );
  return { lignes, nonPlanifies };
}

// Pas de programme le samedi ni le dimanche
const jourChome = (date: Date) => date.getUTCDay() === 0 || date.getUTCDay() === 6;

// Journees de travail (du lundi au vendredi) a partir d'une date "aaaa-mm-jj" comprise
export function joursDeTravail(debut: string, nombreDeJours: number): string[] {
  const jours: string[] = [];
  const date = new Date(`${debut}T12:00:00Z`);
  while (jours.length < nombreDeJours) {
    if (!jourChome(date)) jours.push(date.toISOString().slice(0, 10));
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return jours;
}

// Premier jour de travail apres aujourd'hui
export function prochainJourDeTravail(): string {
  const date = new Date();
  do date.setUTCDate(date.getUTCDate() + 1);
  while (jourChome(date));
  return date.toISOString().slice(0, 10);
}
