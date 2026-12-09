// PDP (Programme Directeur de Production) : calcul seul (aucun acces base). Pour chaque produit et chaque mois :
//   debut du mois = stock + programmes en cours (puis la fin du mois d'avant) ;
//   reste = debut - commandes planifiees ce mois-la ;
//   a fabriquer = si le reste est au Min ou en dessous : Max - reste (le manque des commandes + de quoi remonter au Max), sinon rien ;
//   tant qu'un remplissage est commence (programmes en cours, Max pas encore atteint) : on complete jusqu'au Max meme si le reste est
//   au-dessus du Min ; une fois au Max on attend le Min pour relancer ;
//   un produit sans Max ne fabrique que le manque de ses commandes.
// Exemple : stock 50, Min 100, Max 1000, commande 200 -> reste -150 -> 1000 + 150 = 1150 cartons.
//          stock 200, Min 100, Max 1000, commande 50 -> reste 150, au-dessus du Min -> rien.
// Une quantite ecrite a la main remplace la proposition du mois, et les mois suivants partent de ce qui en resulte.

import type { Motif } from "@/lib/planification-calcul";

export type CommandePdp = { commandeId: number; client: string; cartons: number };

export type CommandeOuverte = {
  id: number;
  client: string;
  proforma: string | null;
  statut: string;
  date: string | null;
  cartons: number;
  mois: string | null; // mois planifie ("aaaa-mm"), null = pas encore choisi
};

export type ProduitPdp = {
  articleId: number;
  nom: string;
  type: string;
  stock: number; // produit fini
  enCours: number; // programmes en cours
  min: number;
  max: number;
  commandes: CommandePdp[]; // une entree par commande ouverte (sans les Stand)
};

export type CelluleMois = {
  mois: string;
  debut: number;
  commande: number;
  reste: number;
  propose: number;
  fabrique: number; // la quantite ecrite si elle existe, sinon la proposition
  fin: number;
  saisi: boolean;
};

export const NOMBRE_DE_MOIS = 12;
const EPS = 1e-6;
const NOMS_DES_MOIS = ["Janvier", "Fevrier", "Mars", "Avril", "Mai", "Juin", "Juillet", "Aout", "Septembre", "Octobre", "Novembre", "Decembre"];

const entierSup = (valeur: number) => Math.ceil(valeur - EPS);

export const moisValide = (texte: unknown): texte is string => typeof texte === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(texte);

export function moisDeLaDate(date: Date): string {
  return date.toISOString().slice(0, 7);
}

// "aaaa-mm" des `nombre` mois a partir de `premier` (compris)
export function listeDesMois(premier: string, nombre = NOMBRE_DE_MOIS): string[] {
  let annee = Number(premier.slice(0, 4));
  let numero = Number(premier.slice(5, 7));
  const mois: string[] = [];
  for (let i = 0; i < nombre; i++) {
    mois.push(`${annee}-${String(numero).padStart(2, "0")}`);
    numero += 1;
    if (numero > 12) {
      numero = 1;
      annee += 1;
    }
  }
  return mois;
}

export function libelleMois(mois: string): string {
  return `${NOMS_DES_MOIS[Number(mois.slice(5, 7)) - 1] ?? mois} ${mois.slice(0, 4)}`;
}

// Le mois d'une commande dans la liste affichee : sans mois ou en retard = le premier mois ; trop loin = le dernier
export function moisDeCommande(planifie: string | null | undefined, mois: string[]): string {
  if (!planifie || !moisValide(planifie) || planifie < mois[0]) return mois[0];
  return planifie > mois[mois.length - 1] ? mois[mois.length - 1] : planifie;
}

export function calculerProduit(
  produit: ProduitPdp,
  mois: string[],
  moisPlanifie: (commandeId: number) => string | null | undefined,
  saisi: (mois: string) => number | undefined
): CelluleMois[] {
  const commandesParMois = new Map<string, number>();
  for (const commande of produit.commandes) {
    const m = moisDeCommande(moisPlanifie(commande.commandeId), mois);
    commandesParMois.set(m, (commandesParMois.get(m) ?? 0) + commande.cartons);
  }
  let debut = Math.max(0, produit.stock) + Math.max(0, produit.enCours);
  // Cycle de remplissage : des programmes sont deja lances pour ce produit (ou le mois d'avant n'a pas atteint le Max) -> on continue
  // jusqu'au Max, meme si de nouvelles commandes ne ramenent pas le reste au Min. Une fois au Max, on attend le Min pour relancer.
  let enCycle = produit.enCours > 0;
  const cellules: CelluleMois[] = [];
  for (const m of mois) {
    const commande = commandesParMois.get(m) ?? 0;
    const reste = debut - commande;
    const remplir = produit.max > 0 && (reste <= produit.min || (enCycle && reste < produit.max));
    const propose = remplir ? Math.max(0, entierSup(produit.max - reste)) : Math.max(0, entierSup(-reste));
    const ecrit = saisi(m);
    const fabrique = ecrit === undefined ? propose : Math.max(0, ecrit);
    cellules.push({ mois: m, debut, commande, reste, propose, fabrique, fin: reste + fabrique, saisi: ecrit !== undefined });
    debut = reste + fabrique;
    enCycle = fabrique > 0 && debut < produit.max;
  }
  return cellules;
}

// Le motif d'un produit lance vers la planification : un manque de commande passe avant le stock
export function motifDuMois(cellule: CelluleMois): Motif {
  return cellule.reste < 0 ? "commande" : "stock";
}

// Premier jour des PL choisi par l'utilisateur (aaaa-mm-jj) : valable s'il est au plus tot `minimum` (demain ou apres) et, quand le programme
// vient d'un mois du PDP, au plus tard `dernierJour` (fin de ce mois). Sinon null : rien ne commence tout seul demain.
export function jourChoisiValide(jour: string | null | undefined, minimum: string, dernierJour?: string): string | null {
  if (typeof jour !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(jour)) return null;
  if (Number.isNaN(Date.parse(`${jour}T12:00:00Z`))) return null;
  if (jour < minimum) return null;
  if (dernierJour && jour > dernierJour) return null;
  return jour;
}

// Premier jour de travail (lundi a vendredi) d'un mois "aaaa-mm", au plus tot `minimum` (aaaa-mm-jj)
export function premierJourDuMois(mois: string, minimum: string): string {
  const date = new Date(`${mois}-01T12:00:00Z`);
  const plusTot = new Date(`${minimum}T12:00:00Z`);
  if (date < plusTot) date.setTime(plusTot.getTime());
  while (date.getUTCDay() === 0 || date.getUTCDay() === 6) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

// Lien PDP -> Planification automatique : "id-cartons-c-urgent,id-cartons-s" (c : il y a un manque de commande, s : stock seulement).
// Dans une quantite "c", seuls les cartons "urgent" (le manque des commandes, apres le stock) passent avec les commandes ; le reste
// (la remontee vers le Max) passe apres, en stock. Sans "urgent" (ancien lien), toute la quantite est urgente.
export type QuantiteVoulue = { cartons: number; motif: Motif; urgent?: number };

export function ecrireQuantites(quantites: { articleId: number; cartons: number; motif: Motif; urgent?: number }[]): string {
  return quantites
    .filter((q) => q.cartons > 0)
    .map((q) => {
      const cartons = Math.round(q.cartons);
      const urgent = q.urgent === undefined ? cartons : Math.max(0, Math.min(cartons, Math.round(q.urgent)));
      return `${q.articleId}-${cartons}-${q.motif === "commande" ? "c" : "s"}${q.motif === "commande" && urgent < cartons ? `-${urgent}` : ""}`;
    })
    .join(",");
}

export function lireQuantites(texte: string | null | undefined): Map<number, QuantiteVoulue> {
  const quantites = new Map<number, QuantiteVoulue>();
  for (const morceau of String(texte ?? "").split(",")) {
    const trouve = /^(\d+)-(\d+)-([cs])(?:-(\d+))?$/.exec(morceau.trim());
    if (!trouve) continue;
    const cartons = Number(trouve[2]);
    if (cartons <= 0) continue;
    const motif = trouve[3] === "c" ? "commande" : "stock";
    quantites.set(
      Number(trouve[1]),
      motif === "commande" && trouve[4] !== undefined ? { cartons, motif, urgent: Math.min(cartons, Number(trouve[4])) } : { cartons, motif }
    );
  }
  return quantites;
}
