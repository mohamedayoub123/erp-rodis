// Les marqueurs ranges dans le commentaire d'une commande (dates de statut, pret dans le stock, preparateur) :
// comment ils sont ecrits et relus.

import { statutBucket } from "@/lib/commandes";
import { extractStatusDateValue } from "@/lib/commandes";
import { estJourValide, MARQUEURS_CASE_LISTE, MARQUEURS_DATE_LISTE, type CaseListe, type ChampDateListe } from "@/lib/commandes";

function upsertStatusDateComment(
  commentaire: string | null | undefined,
  statusKey: "EN_COURS" | "STAND" | "BL_TRANSFORME" | "LIVREE",
  dateValue?: string
) {
  const finalDate = (dateValue || new Date().toISOString().slice(0, 10)).trim();
  const parts = (commentaire || "")
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !part.startsWith(`STATUT_DATE_${statusKey}:`));

  parts.push(`STATUT_DATE_${statusKey}:${finalDate}`);
  return parts.join(" | ");
}

// Retire les marqueurs commencant par l'un de ces prefixes (utilise pour
// invalider une date devenue perimee, ex: date "en cours" quand la commande
// repasse en Stand).
function clearCommentTokens(commentaire: string | null | undefined, prefixes: string[]) {
  const parts = (commentaire || "")
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !prefixes.some((prefix) => part.startsWith(prefix)));

  return parts.join(" | ");
}

export function applyStatusDateComment(
  commentaire: string | null | undefined,
  statusValue: string | null | undefined
) {
  const upperStatus = String(statusValue || "").trim().toUpperCase();

  if (upperStatus === "STAND") {
    // Retour en Stand : la date "en cours" precedente n'est plus valable -
    // la commande redevient en attente. Sans ca, une commande qui repasse
    // Stand -> En cours -> Stand -> En cours gardait sa toute premiere date
    // "en cours", faussant tout calcul de delai fait a partir d'elle.
    const cleared = clearCommentTokens(commentaire, [
      "STATUT_DATE_EN_COURS:",
      "DATE_TRANSITION_STAND_ENCOURS:",
    ]);
    return upsertStatusDateComment(cleared, "STAND");
  }

  if (upperStatus === "BL_TRANSFORME") {
    return upsertStatusDateComment(commentaire, "BL_TRANSFORME");
  }

  if (upperStatus === "LIVREE") {
    return upsertStatusDateComment(commentaire, "LIVREE");
  }

  return upsertStatusDateComment(commentaire, "EN_COURS");
}

function upsertTransitionDateComment(
  commentaire: string | null | undefined,
  transitionKey: "STAND_ENCOURS" | "ENCOURS_BLTRANSFORME" | "ENCOURS_LIVREE",
  dateValue?: string
) {
  const finalDate = (dateValue || new Date().toISOString().slice(0, 10)).trim();
  const parts = (commentaire || "")
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !part.startsWith(`DATE_TRANSITION_${transitionKey}:`));

  parts.push(`DATE_TRANSITION_${transitionKey}:${finalDate}`);
  return parts.join(" | ");
}

export function applyTransitionDateComment(
  commentaire: string | null | undefined,
  statusValue: string | null | undefined
) {
  const upperStatus = String(statusValue || "").trim().toUpperCase();

  // "STAND_ENCOURS" doit representer la date de SORTIE du Stand - ne
  // jamais la poser quand le statut cible EST Stand (creation directe en
  // Stand, ou retour en Stand), sinon une commande encore en attente se
  // retrouvait avec une date "en cours" alors qu'elle n'a jamais bouge.
  if (
    upperStatus === "EN_COURS" ||
    upperStatus === "FIFO_PARTIEL" ||
    upperStatus === "FIFO_CALCULE" ||
    upperStatus === "SAISIE_WEB"
  ) {
    return upsertTransitionDateComment(commentaire, "STAND_ENCOURS");
  }

  if (upperStatus === "BL_TRANSFORME") {
    return upsertTransitionDateComment(commentaire, "ENCOURS_BLTRANSFORME");
  }

  if (upperStatus === "LIVREE") {
    return upsertTransitionDateComment(commentaire, "ENCOURS_LIVREE");
  }

  return commentaire || "";
}

function statusDateKeyFor(statutValue: string | null | undefined): "EN_COURS" | "STAND" | "BL_TRANSFORME" | "LIVREE" {
  const upper = String(statutValue || "").trim().toUpperCase();
  if (upper === "STAND") return "STAND";
  if (upper === "BL_TRANSFORME") return "BL_TRANSFORME";
  if (upper === "LIVREE") return "LIVREE";
  return "EN_COURS";
}

// Numero de BL : remplace l'ancien ; vide = retire. "|" et les retours a la ligne separeraient les marqueurs, ils sont enleves.
export function upsertNumeroBlComment(commentaire: string | null | undefined, numeroBl: string) {
  const parts = (commentaire || "")
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !part.startsWith("NUMERO_BL:"));

  const valeur = numeroBl.replace(/[|\r\n]+/g, " ").trim().slice(0, 40);
  if (valeur) parts.push(`NUMERO_BL:${valeur}`);
  return parts.join(" | ");
}

// Date de la Liste des clients (planification du chargement, disponibilite du camion) : remplace l'ancienne ; vide = retire.
export function upsertDateListeComment(commentaire: string | null | undefined, champ: ChampDateListe, jour: string) {
  const prefixe = `${MARQUEURS_DATE_LISTE[champ]}:`;
  const parts = (commentaire || "")
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !part.startsWith(prefixe));

  if (estJourValide(jour)) parts.push(`${prefixe}${jour}`);
  return parts.join(" | ");
}

// Case de la Liste des clients (camion OK, declaration) : cochee = marqueur "oui" ; decochee = retire.
export function upsertCaseListeComment(commentaire: string | null | undefined, champ: CaseListe, coche: boolean) {
  const prefixe = `${MARQUEURS_CASE_LISTE[champ]}:`;
  const parts = (commentaire || "")
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !part.startsWith(prefixe));

  if (coche) parts.push(`${prefixe}oui`);
  return parts.join(" | ");
}

// "Pret dans le stock" (case a cocher a cote de chaque proforma dans la
// liste des commandes) - encode dans commentaire comme les autres marqueurs
// de cette fonction (STATUT_DATE_/DATE_TRANSITION_) plutot que d'ajouter une
// colonne, pour ne pas avoir a migrer la table pour un simple flag+date.
export function upsertPretStockComment(commentaire: string | null | undefined, checked: boolean) {
  const parts = (commentaire || "")
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => part !== "PRET_STOCK:oui" && !part.startsWith("PRET_STOCK_DATE:"));

  if (checked) {
    parts.push("PRET_STOCK:oui");
    parts.push(`PRET_STOCK_DATE:${new Date().toISOString().slice(0, 10)}`);
  }

  return parts.join(" | ");
}

// Ne pose la date "entree dans ce statut"/sa date de transition QUE la
// premiere fois (token pas encore present) ou lors d'un vrai changement de
// bucket (voir statutBucket) - jamais a chaque simple resauvegarde
// (redispatch FIFO, edition du formulaire) de la meme commande deja dans ce
// bucket, sinon "Statistique livraison" (le delai "hors stand" se mesure
// depuis DATE_TRANSITION_STAND_ENCOURS) se retrouve faussee a chaque fois
// que la commande est retouchee.
export function stampStatusDatesIfNeeded(
  existingCommentaire: string | null | undefined,
  previousStatut: string | null | undefined,
  nextStatut: string
) {
  const isRealTransition = statutBucket(previousStatut) !== statutBucket(nextStatut);
  const alreadyStamped = Boolean(extractStatusDateValue(existingCommentaire, statusDateKeyFor(nextStatut)));

  if (!isRealTransition && alreadyStamped) {
    return existingCommentaire || "";
  }

  return applyTransitionDateComment(applyStatusDateComment(existingCommentaire, nextStatut), nextStatut);
}

// Meme encodage que upsertPretStockComment ci-dessus - lu depuis
// le commentaire du 1er camion de la proforma (togglePretStockAction marque
// toujours tous les camions freres a l'identique).
export function extractPretStock(commentaire: string | null | undefined) {
  if (!commentaire) return { checked: false, date: "" };

  const parts = commentaire.split("|").map((part) => part.trim());
  const checked = parts.includes("PRET_STOCK:oui");
  const dateToken = parts.find((part) => part.startsWith("PRET_STOCK_DATE:"));
  const date = dateToken ? dateToken.replace("PRET_STOCK_DATE:", "").trim() : "";
  return { checked, date };
}

export function extractPreparateur(commentaire: string | null | undefined) {
  if (!commentaire) return "";

  const parts = commentaire.split("|").map((part) => part.trim());
  const token = parts.find((part) => part.startsWith("PREPARATEUR_COMMANDE:"));
  return token ? token.replace("PREPARATEUR_COMMANDE:", "").trim() : "";
}
