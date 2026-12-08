// Planification automatique : calcul seul (aucun acces base).
// 1) d'abord les manques des commandes (la plus ancienne en premier), 2) puis remettre au Max les produits arrives au Min.
// Les formats d'un meme vrac se partagent une preparation ; la preparation respecte le Min / Max (kg). Un produit sans
// stock vise (Max = 0) garde exactement le besoin en cartons : le reste du vrac est a recuperer. S'il manque un article
// de conditionnement, le produit n'est pas planifie. Les cartons sont etales sur les chaines, journee par journee.

import { HEURES_PAR_JOUR, type LimitesKg } from "@/lib/machine-capacite";
import { MARQUE_RECUPERATION } from "@/lib/marque-recuperation";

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
type Quantite = { produit: ProduitAPlanifier; besoin: number; cartons: number; vrac: number; note: string | null };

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
    const kg = (produit: ProduitAPlanifier) => (produit.contenance as number) * (produit.piecesParCarton as number);
    const total = groupe.reduce((somme, c) => somme + c.besoin * kg(c.produit), 0);
    const { min, max } = groupe[0].produit.limites;
    const preparations = max && max > 0 ? Math.max(1, entierSup(total / max)) : 1;
    const aFabriquer = min && min > 0 ? Math.max(total, preparations * min) : total;
    const supplement = Math.max(0, aFabriquer - total);

    const quantites: Quantite[] = groupe.map(({ produit, besoin }) => ({
      produit,
      besoin,
      cartons: besoin,
      vrac: besoin * kg(produit),
      note: null,
    }));
    if (supplement <= EPS) return quantites;

    // Les produits avec un stock vise (Max) prennent le supplement ; sinon il reste en vrac a recuperer
    const stockes = quantites.filter((q) => q.produit.stockMax > 0);
    if (stockes.length === 0) {
      const premier = quantites.reduce((a, b) => (b.vrac > a.vrac ? b : a));
      premier.vrac += supplement;
    } else {
      const poids = stockes.reduce((somme, q) => somme + q.vrac, 0);
      for (const q of stockes) {
        q.vrac += (supplement * (q.besoin * kg(q.produit))) / poids;
        const voulu = entierSup(q.vrac / kg(q.produit)) - q.cartons;
        const ajout = Math.max(0, Math.min(voulu, cartonsPossiblesComposants(q.produit)));
        q.cartons += ajout;
        reserver(q.produit, ajout);
      }
    }

    for (const q of quantites) {
      // La preparation donnerait plus de cartons que prevu : le dire (la ligne garde ses cartons au Dispatch)
      if (entierSup(q.vrac / kg(q.produit)) > q.cartons) {
        q.note = `Besoin ${nombre(q.cartons)} cartons : ${MARQUE_RECUPERATION} (${nombre(q.vrac - q.cartons * kg(q.produit))} kg)`;
        continue;
      }
      if (q.cartons > q.besoin) {
        const stockFinal = stockApresCommandes(q.produit) + (dejaPlanifie.get(q.produit.articleId) ?? 0) + q.cartons;
        const depasse = q.produit.stockMax > 0 ? Math.round(stockFinal - q.produit.stockMax) : 0;
        q.note =
          `${motif === "commande" ? "Manque commandes" : "Besoin stock"} ${nombre(q.besoin)} cartons, preparation complete` +
          (depasse > 0 ? ` (depasse le Max de ${nombre(depasse)})` : "");
      }
    }
    return quantites;
  }

  // Place les cartons sur la chaine qui termine le plus tot, journee apres journee
  function placer(quantite: Quantite, motif: Motif) {
    const { produit, cartons, vrac } = quantite;
    const pieces = produit.piecesParCarton as number;
    const kgCarton = (produit.contenance as number) * pieces;

    const essais = produit.chaines
      .filter((chaine) => chaineParId.has(chaine.machineId) && chaine.capacite > 0)
      .map((chaine) => {
        let restant = (cartons * pieces) / chaine.capacite;
        const parts: { date: string; minutes: number }[] = [];
        let fin = Number.POSITIVE_INFINITY;
        for (let index = 0; index < entrees.jours.length && restant > EPS; index++) {
          const date = entrees.jours[index];
          const prises = charge.get(`${date}::${chaine.machineId}`) ?? 0;
          const libre = MINUTES_PAR_JOUR - prises;
          if (libre + EPS < Math.min(MINUTES_MINIMUM, restant)) continue;
          const minutes = Math.min(libre, restant);
          parts.push({ date, minutes });
          restant -= minutes;
          fin = index * MINUTES_PAR_JOUR + prises + minutes;
        }
        return { chaine, parts, reste: Math.max(0, restant), fin };
      })
      .sort((a, b) => a.reste - b.reste || a.fin - b.fin || a.chaine.machineId - b.chaine.machineId);

    const choix = essais[0];
    const chaine = chaineParId.get(choix.chaine.machineId) as ChaineConditionnement;
    const capacite = choix.chaine.capacite;

    // Minutes -> cartons entiers ; la derniere journee prend le reste (sauf si l'horizon est trop court)
    const jours: { date: string; cartons: number }[] = [];
    let places = 0;
    choix.parts.forEach((part, index) => {
      const dernier = index === choix.parts.length - 1 && choix.reste <= EPS;
      const faits = dernier ? cartons - places : Math.min(cartons - places, entierInf((part.minutes * capacite) / pieces));
      if (faits > 0) jours.push({ date: part.date, cartons: faits });
      places += faits;
    });
    // Eviter une derniere preparation plus petite que le minimum
    const min = produit.limites.min;
    if (min && jours.length > 1) {
      const dernier = jours[jours.length - 1];
      const avant = jours[jours.length - 2];
      const manque = entierSup(min / kgCarton) - dernier.cartons;
      if (manque > 0 && (avant.cartons - manque) * kgCarton >= min) {
        avant.cartons -= manque;
        dernier.cartons += manque;
      }
    }

    let vracPlace = 0;
    jours.forEach((jour, index) => {
      const dernier = index === jours.length - 1 && places >= cartons;
      const vracJour = dernier ? vrac - vracPlace : jour.cartons * kgCarton;
      vracPlace += vracJour;
      const minutes = (jour.cartons * pieces) / capacite;
      const cle = `${jour.date}::${chaine.id}`;
      charge.set(cle, (charge.get(cle) ?? 0) + minutes);
      lignes.push({
        cle: `${jour.date}::${chaine.id}::${produit.articleId}::${motif}`,
        date: jour.date,
        machineId: chaine.id,
        zone: chaine.zone,
        chaine: chaine.nom,
        articleId: produit.articleId,
        nom: produit.nom,
        type: produit.type,
        cartons: jour.cartons,
        vrac: arrondi2(vracJour),
        fabricationId: produit.fabricationId,
        plateforme: produit.plateforme,
        minutes,
        cartonsPossibles: entierInf((MINUTES_PAR_JOUR * capacite) / pieces),
        motif,
        note: dernier ? quantite.note : null,
      });
    });

    dejaPlanifie.set(produit.articleId, (dejaPlanifie.get(produit.articleId) ?? 0) + places);
    if (places < cartons) {
      nonPlanifies.push({
        articleId: produit.articleId,
        nom: produit.nom,
        cartons: cartons - places,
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
    for (const candidat of candidats) {
      const souci = probleme(candidat);
      if (souci) {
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
      a.date.localeCompare(b.date) || a.zone.localeCompare(b.zone, "fr") || a.chaine.localeCompare(b.chaine, "fr", { numeric: true })
  );
  return { lignes, nonPlanifies };
}

// Journees de travail (du lundi au samedi) a partir d'une date "aaaa-mm-jj" comprise
export function joursDeTravail(debut: string, nombreDeJours: number): string[] {
  const jours: string[] = [];
  const date = new Date(`${debut}T12:00:00Z`);
  while (jours.length < nombreDeJours) {
    if (date.getUTCDay() !== 0) jours.push(date.toISOString().slice(0, 10));
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return jours;
}

// Premier jour de travail apres aujourd'hui (le dimanche on ne travaille pas)
export function prochainJourDeTravail(): string {
  const date = new Date();
  do date.setUTCDate(date.getUTCDate() + 1);
  while (date.getUTCDay() === 0);
  return date.toISOString().slice(0, 10);
}
