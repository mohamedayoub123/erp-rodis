// Demandes d'autorisation : quand l'ERP bloque une saisie d'un des comptes ci-dessous, la personne peut demander l'autorisation ;
// un compte admin (ayoub, mayoub) l'accepte ou la refuse dans l'ERP. Fichier sans acces a la base (serveur ET navigateur).

const COMPTES_QUI_PEUVENT_DEMANDER = new Set(["aziz"]);

export function peutDemanderAutorisation(username: string | null | undefined) {
  return !!username && COMPTES_QUI_PEUVENT_DEMANDER.has(username.trim().toLowerCase());
}

// Comptes des chefs de ligne ("chef de ling", "chef de ligne 2" ... "chef de ligne 12") : ils ne demandent l'autorisation que pour
// changer la chaine d'une ligne deja saisie en Entree par ligne (etape ETAPE_CHANGER_CHAINE), pas pour les autres blocages.
export const ETAPE_CHANGER_CHAINE = "changer_chaine";

// Liste des clients : la date "Disponibilite camion" deja ecrite ne se change qu'avec l'autorisation d'un admin
export const ETAPE_DATE_CAMION = "date_camion";

export function estChefDeLigne(username: string | null | undefined) {
  return !!username && /^chef de (ling|ligne)( |$)/.test(username.trim().toLowerCase());
}

// Le compte peut-il demander l'autorisation pour cette etape ?
export function peutDemanderPour(etape: string, username: string | null | undefined) {
  return peutDemanderAutorisation(username) || (etape === ETAPE_CHANGER_CHAINE && estChefDeLigne(username));
}

// Le compte voit le panneau des autorisations (ses demandes et les reponses de l'admin)
export function peutRecevoirAutorisations(username: string | null | undefined) {
  return peutDemanderAutorisation(username) || estChefDeLigne(username);
}

const HEURE = 60 * 60 * 1000;
// Une autorisation (ou un refus) reste valable 24 h ; un blocage jamais demande disparait apres 2 h
const DUREE_REPONSE_MS = 24 * HEURE;
const DUREE_BLOCAGE_MS = 2 * HEURE;
const DUREE_DEMANDE_MS = 48 * HEURE;

export const AIDE_AUTORISATION = " Tu peux demander l'autorisation avec le bouton en bas de l'ecran.";

export type StatutDemande = "bloquee" | "demandee" | "autorisee" | "refusee" | "utilisee" | "annulee";

export type Demande = {
  id: number;
  demandeur: string;
  perimetre: string;
  types: string;
  quantite: number | null;
  resume: string;
  message: string;
  url: string | null;
  statut: StatutDemande;
  motif: string | null;
  cree_le: string;
  demande_le: string | null;
  decide_par: string | null;
  decide_le: string | null;
};

export type Blocage = { type: string; message: string };

export function typesEnTexte(types: string[]) {
  return [...new Set(types)].sort().join(",");
}

// La demande enregistree suffit-elle pour ces blocages et cette quantite ? Tous les blocages doivent avoir ete montres a l'admin,
// et on ne depasse pas la quantite autorisee. Sans quantite d'un cote (ouverture d'une saisie bloquee) : pas de limite a comparer.
export function couvre(demande: { types: string; quantite: number | string | null }, types: string[], quantite: number | null) {
  const connus = new Set(demande.types.split(","));
  if (!types.every((type) => connus.has(type))) return false;
  if (quantite === null || demande.quantite === null) return true;
  return quantite <= Number(demande.quantite) + 0.001;
}

export function estEncoreValable(demande: Pick<Demande, "statut" | "cree_le" | "demande_le" | "decide_le">, maintenant: number) {
  const depuis = (date: string | null) => (date ? maintenant - new Date(date).getTime() : Number.POSITIVE_INFINITY);
  if (demande.statut === "bloquee") return depuis(demande.cree_le) < DUREE_BLOCAGE_MS;
  if (demande.statut === "demandee") return depuis(demande.demande_le) < DUREE_DEMANDE_MS;
  if (demande.statut === "autorisee" || demande.statut === "refusee") return depuis(demande.decide_le) < DUREE_REPONSE_MS;
  return false;
}

// La saisie concernee : l'etape et le code (la ligne seulement pour une vieille ligne sans code), plus une precision eventuelle
export function perimetreDeSaisie(etape: string, code: string, ligneId?: number | null, precision?: string) {
  const saisie = code.trim() || `ligne ${ligneId ?? 0}`;
  return [etape, saisie.toUpperCase(), precision].filter(Boolean).join("|");
}

// Les blocages du Conditionnement ont chacun leur type : autoriser l'un n'autorise pas les autres
export function typeBlocageConditionnement(message: string) {
  if (message.includes('"A detruire"')) return "a_detruire";
  if (message.startsWith("Choisis d'abord le code vrac")) return "code_vrac";
  if (message.startsWith("La Fabrication doit etre faite")) return "fabrication";
  return "conditionnement";
}

// Ce que l'admin doit savoir avant de dire oui
const ATTENTIONS: Record<string, string> = {
  changer_chaine: "Des releves sont deja saisis sur cette ligne : ils restent comptes, seule la chaine de la ligne change.",
  a_detruire: 'Ce vrac est marque "A detruire".',
  double_saisie: "Verifie que les memes cartons ne seront pas comptes deux fois.",
  vrac: "Plus de cartons que le vrac disponible.",
  lot_depot_b: "Ce lot n'a pas de vrac au Depot B.",
  emballage: "Plus de cartons emballes que conditionnes.",
  stock_vrac_recupere: "Le stock de ce lot passera en negatif.",
  stock_mp: "Le stock de cette matiere passera en negatif.",
  date_camion: "La date du camion deja ecrite sera remplacee.",
};

export function attentionsDe(types: string) {
  return types
    .split(",")
    .map((type) => ATTENTIONS[type])
    .filter(Boolean);
}
