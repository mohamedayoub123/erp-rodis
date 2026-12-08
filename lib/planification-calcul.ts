// Planification automatique : calcul seul (aucun acces base).
// 1) d'abord les manques des commandes (la plus ancienne en premier), 2) puis remettre au Max les produits arrives au Min.
// Le Min / Max de stock se regarde sur ce qui reste une fois TOUTES les commandes livrees (stockApresCommandes).
// Une commande prend toutes les chaines libres qui savent la faire, pour finir au plus vite : le stock ne passe que sur
// le temps qui reste. Les articles de conditionnement d'une commande en attente sont gardes pour elle.
// Les formats d'un meme vrac se partagent une preparation ; le vrac est par 50 kg (lib/vrac-par-50.ts) et respecte le
// Min / Max (kg). Un produit sans stock vise (Max = 0) garde le besoin en cartons : le reste du vrac est a recuperer.
// S'il manque un article de conditionnement, le produit n'est pas planifie.

import { HEURES_PAR_JOUR, type LimitesKg } from "@/lib/machine-capacite";
import { MARQUE_RECUPERATION } from "@/lib/marque-recuperation";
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
  cleVrac: string;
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
  produits: ProduitAPlanifier[];
  chaines: ChaineConditionnement[];
  stockComposants: Map<number, number>; // disponible
  nomsComposants: Map<number, string>;
  jours: string[]; // journees de travail, dans l'ordre
  minutesPrises: Map<string, number>; // "date::machineId" -> minutes deja programmees
};

const nombre = (valeur: number) => Math.round(valeur).toLocaleString("fr-FR");
const arrondi2 = (valeur: number) => Math.round(valeur * 100) / 100;
const entierSup = (valeur: number) => Math.ceil(valeur - EPS);
const entierInf = (valeur: number) => Math.floor(valeur + EPS);

export function manqueCommandes(produit: ProduitAPlanifier): number {
  return Math.max(0, entierSup(produit.commande - Math.max(0, produit.stock) - Math.max(0, produit.enCours)));
}

// Stock une fois toutes les commandes servies, sans ce que la planification ajoute
export function stockApresCommandes(produit: ProduitAPlanifier): number {
  return Math.max(0, produit.stock) + Math.max(0, produit.enCours) - produit.commande;
}

type Candidat = { produit: ProduitAPlanifier; besoin: number };
type Quantite = { produit: ProduitAPlanifier; besoin: number; cartons: number; vrac: number; note: string | null; recuperation: boolean };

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
  const disponible = new Map(entrees.stockComposants);
  const charge = new Map(entrees.minutesPrises);
  const chaineParId = new Map(entrees.chaines.map((chaine) => [chaine.id, chaine]));
  const lignes: LignePlanifiee[] = [];
  const nonPlanifies: NonPlanifie[] = [];
  const dejaPlanifie = new Map<number, number>();
  const bloques = new Set<number>();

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

  // Une preparation de vrac pour tous les formats du groupe : cartons et kg de chacun
  function preparer(groupe: Candidat[], motif: Motif): Quantite[] {
    const total = groupe.reduce((somme, c) => somme + c.besoin * kgDuCarton(c.produit), 0);
    const { min, max } = groupe[0].produit.limites;
    const bornes = bornesPar50(total, { min, max });
    const preparations = bornes ? bornes.preparations : max && max > 0 ? Math.max(1, entierSup(total / max)) : 1;
    const supplement = min && min > 0 ? Math.max(0, preparations * min - total) : 0;

    const quantites: Quantite[] = groupe.map(({ produit, besoin }) => ({
      produit,
      besoin,
      cartons: besoin,
      vrac: besoin * kgDuCarton(produit),
      note: null,
      recuperation: false,
    }));

    // Le supplement du Min va aux produits avec un stock vise (Max) ; sinon au plus gros, qui le laisse a recuperer
    if (supplement > EPS) {
      const stockes = quantites.filter((q) => q.produit.stockMax > 0);
      const preneurs = stockes.length > 0 ? stockes : [quantites.reduce((a, b) => (b.vrac > a.vrac ? b : a))];
      const poids = preneurs.reduce((somme, q) => somme + q.vrac, 0);
      for (const q of preneurs) q.vrac += (supplement * q.besoin * kgDuCarton(q.produit)) / poids;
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

      const besoinTexte = `${motif === "commande" ? "Manque commandes" : "Besoin stock"} ${nombre(q.besoin)} cartons`;
      if (q.recuperation) {
        // La ligne garde ses cartons au Dispatch (lib/marque-recuperation.ts)
        q.note = `Besoin ${nombre(q.cartons)} cartons : ${MARQUE_RECUPERATION} (${nombre(q.vrac - q.cartons * parCarton)} kg)`;
      } else if (q.cartons > q.besoin) {
        const stockFinal = stockApresCommandes(q.produit) + (dejaPlanifie.get(q.produit.articleId) ?? 0) + q.cartons;
        const depasse = q.produit.stockMax > 0 ? Math.round(stockFinal - q.produit.stockMax) : 0;
        q.note =
          `${besoinTexte}, ${supplement > EPS ? "preparation complete" : `vrac par ${PAS_VRAC} kg`}` +
          (depasse > 0 ? ` (depasse le Max de ${nombre(depasse)})` : "");
      }
    }
    return quantites;
  }

  // Remplit journee apres journee les chaines donnees, sans rien reserver. Chaque ligne prend un multiple de 50 kg et
  // jamais moins que le Min d'une preparation (sauf si la journee entiere de la chaine ne le permet pas).
  function remplir(quantite: Quantite, chaines: ProduitAPlanifier["chaines"]) {
    const { produit, recuperation } = quantite;
    const pieces = produit.piecesParCarton as number;
    const parCarton = kgDuCarton(produit);
    const par50 = Math.abs(quantite.vrac - parPasProche(quantite.vrac)) < EPS;
    let vracReste = quantite.vrac;
    let cartonsReste = quantite.cartons;
    let fin = Number.POSITIVE_INFINITY;
    const parts: { date: string; machineId: number; capacite: number; vrac: number; cartons: number; minutes: number }[] = [];

    for (let index = 0; index < entrees.jours.length && vracReste > EPS; index++) {
      const date = entrees.jours[index];
      const libres = [...chaines];
      while (vracReste > EPS && libres.length > 0) {
        const aFaire = recuperation ? cartonsReste : entierSup(vracReste / parCarton);
        const options = libres.flatMap((chaine) => {
          const prises = charge.get(`${date}::${chaine.machineId}`) ?? 0;
          const parJour = entierInf((MINUTES_PAR_JOUR * chaine.capacite) / pieces) * parCarton;
          const pas = par50 && parJour >= PAS_VRAC ? PAS_VRAC : parCarton;
          const minimum = Math.max(pas, parPasInferieur(Math.min(parPasSuperieur(produit.limites.min ?? 0, pas), parJour), pas));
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
          const cartons = !recuperation ? remplis : tout ? cartonsReste : Math.min(remplis, cartonsReste);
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
        parts.push({ date, machineId, capacite, vrac: choix.vrac, cartons: choix.cartons, minutes: choix.minutes });
        libres.splice(libres.indexOf(choix.chaine), 1);
        vracReste -= choix.vrac;
        cartonsReste -= choix.cartons;
        fin = index * MINUTES_PAR_JOUR + choix.prises + choix.minutes;
      }
    }
    const resteVrac = Math.max(0, vracReste);
    const resteCartons = resteVrac <= EPS ? 0 : recuperation ? cartonsReste : entierSup(resteVrac / parCarton);
    return { parts, resteVrac, resteCartons, fin, premiere: chaines[0]?.machineId ?? 0 };
  }

  function placer(quantite: Quantite, motif: Motif) {
    const { produit } = quantite;
    const chaines = produit.chaines.filter((chaine) => chaineParId.has(chaine.machineId) && chaine.capacite > 0);
    // Commande : toutes les chaines a la fois pour finir au plus vite. Stock : une seule, celle qui termine le plus tot.
    const essai =
      motif === "commande"
        ? remplir(quantite, chaines)
        : chaines
            .map((chaine) => remplir(quantite, [chaine]))
            .sort((a, b) => a.resteVrac - b.resteVrac || a.fin - b.fin || a.premiere - b.premiere)[0];

    // Moins que le besoin a cause des 50 kg : compte sur les cartons vraiment mis sur les lignes
    const faits = essai.parts.reduce((somme, part) => somme + part.cartons, 0);
    const deMoins = !quantite.recuperation && quantite.cartons < quantite.besoin ? quantite.besoin - faits : 0;
    const note =
      deMoins > 0
        ? `${motif === "commande" ? "Manque commandes" : "Besoin stock"} ${nombre(quantite.besoin)} cartons : vrac par ${PAS_VRAC} kg, ${nombre(deMoins)} de moins`
        : quantite.note;

    essai.parts.forEach((part, index) => {
      const chaine = chaineParId.get(part.machineId) as ChaineConditionnement;
      const cle = `${part.date}::${part.machineId}`;
      charge.set(cle, (charge.get(cle) ?? 0) + part.minutes);
      lignes.push({
        cle: `${cle}::${produit.articleId}::${motif}`,
        date: part.date,
        machineId: chaine.id,
        zone: chaine.zone,
        chaine: chaine.nom,
        articleId: produit.articleId,
        nom: produit.nom,
        type: produit.type,
        cartons: part.cartons,
        vrac: arrondi2(part.vrac),
        fabricationId: produit.fabricationId,
        plateforme: produit.plateforme,
        minutes: part.minutes,
        cartonsPossibles: entierInf((MINUTES_PAR_JOUR * part.capacite) / (produit.piecesParCarton as number)),
        motif,
        note: index === essai.parts.length - 1 && essai.resteVrac <= EPS ? note : null,
        resteApresLivraison: stockApresCommandes(produit),
        stockMin: produit.stockMin,
        stockMax: produit.stockMax,
      });
      dejaPlanifie.set(produit.articleId, (dejaPlanifie.get(produit.articleId) ?? 0) + part.cartons);
    });

    if (essai.resteCartons > 0) {
      nonPlanifies.push({
        articleId: produit.articleId,
        nom: produit.nom,
        cartons: essai.resteCartons,
        motif,
        raison: "delai",
        details: [`Les chaines sont pleines sur les ${entrees.jours.length} journees calculees`],
      });
    }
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
        enAttente.push(candidat);
        bloques.add(candidat.produit.articleId);
        nonPlanifies.push({
          articleId: candidat.produit.articleId,
          nom: candidat.produit.nom,
          cartons: candidat.besoin,
          motif,
          ...souci,
        });
        continue;
      }
      reserver(candidat.produit, candidat.besoin);
      retenus.push(candidat);
    }

    const groupes = new Map<string, Candidat[]>();
    for (const candidat of retenus) {
      const { cleVrac, fabricationId, plateforme } = candidat.produit;
      const cle = `${cleVrac}::${fabricationId ?? ""}::${plateforme}`;
      groupes.set(cle, [...(groupes.get(cle) ?? []), candidat]);
    }
    for (const groupe of groupes.values()) {
      for (const quantite of preparer(groupe, motif)) placer(quantite, motif);
    }
    // Les commandes passent avant le stock : leurs articles de conditionnement deja la ne servent pas au stock
    if (motif === "commande") for (const { produit, besoin } of enAttente) reserver(produit, besoin);
  }

  passe("commande", manqueCommandes, (a, b) =>
    (a.produit.dateCommande ?? "9999").localeCompare(b.produit.dateCommande ?? "9999") || a.produit.nom.localeCompare(b.produit.nom, "fr")
  );
  passe(
    "stock",
    (produit) => {
      if (!(produit.stockMax > 0) || stockApresCommandes(produit) > produit.stockMin) return 0;
      return Math.max(0, entierSup(produit.stockMax - stockApresCommandes(produit) - (dejaPlanifie.get(produit.articleId) ?? 0)));
    },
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
