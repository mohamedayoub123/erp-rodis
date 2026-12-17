// Liste des clients du Tableau de commande (page /tableau-commandes/liste-clients) : UNE LIGNE PAR CAMION (= une ligne de la table commandes). Un proforma
// de 5 camions s'ecrit 5 fois avec le client ; un camion deja livre (statut LIVREE) n'est plus dans la liste, donc il en reste 4. Classement : BL transforme
// (vert), puis En cours (jaune), puis Stand (orange), avec la date ecrite dans la ligne "Note" en haut de la colonne du client dans le Tableau.
// Fichier sans acces a la base (la page lit les commandes et passe les lignes ici).

import { extractCaseListe, extractDateListe, extractNumeroBl, extractStatusDateValue, extractTransitionDate } from "@/lib/commandes";

export type StatutListe = "BL_TRANSFORME" | "EN_COURS" | "STAND";

export type CommandeLue = {
  id: number;
  // Meme cle que les colonnes du Tableau (buildCommandeKey) : tous les camions d'un meme proforma partagent la Note de la 1ere commande du groupe
  cle: string;
  client: string | null;
  statut: string | null;
  numero_proforma: string | null;
  // Nombre de camions / TC du proforma ("4")
  type_tc: string | null;
  note_tableau_commande: string | null;
  // Porte le numero de BL et la date de passage en BL transforme
  commentaire: string | null;
};

export type LigneListeClients = {
  // Cle de la ligne pour le bouton Livrer : "commande::" + id de la commande (un camion)
  cle: string;
  client: string;
  // Tel qu'ecrit dans la commande : "4070", "4070-2", "4070-3"...
  numeroProforma: string;
  // "camion 2 sur 4" : seulement quand le proforma a plusieurs camions
  camion: { rang: number; total: number } | null;
  statut: StatutListe;
  // Date lue dans la Note ("2026-12-07"), null si la Note n'en contient pas
  dateIso: string | null;
  // Ce qui s'affiche : la date en jj/mm/aaaa, sinon le texte de la Note tel quel, sinon vide
  dateAffichee: string;
  note: string;
  numeroBl: string;
  // Jour du passage en BL transforme (jj/mm/aaaa) : vide tant que le camion n'est pas dans cet etat
  dateBl: string;
  // Dates saisies sur la page, "AAAA-MM-JJ" (vide tant que rien n'est ecrit)
  planifChargement: string;
  dispoCamion: string;
  // Cases cochees sur la page : camion (OK / NOK) et declaration
  camionOk: boolean;
  declaration: boolean;
};

// Meme regle que le Tableau de commande : tout ce qui n'est ni STAND ni BL_TRANSFORME est "En cours"
export function statutDeListe(statut: string | null | undefined): StatutListe {
  const valeur = String(statut ?? "").trim().toUpperCase();
  if (valeur === "STAND") return "STAND";
  if (valeur === "BL_TRANSFORME") return "BL_TRANSFORME";
  return "EN_COURS";
}

const ORDRE_STATUT: Record<StatutListe, number> = { BL_TRANSFORME: 0, EN_COURS: 1, STAND: 2 };

const DATE_DANS_NOTE = /(?<!\d)(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{4}|\d{2})(?!\d)/;

// "7/12/26", "05/12/2026", "7.12.26"... : jour/mois/annee (annee a 2 chiffres = 20xx). Une date impossible (31/02) n'est pas une date.
export function lireDateDeLaNote(note: string | null | undefined): { iso: string | null; affichee: string } {
  const texte = String(note ?? "").trim();
  if (!texte) return { iso: null, affichee: "" };
  const trouve = DATE_DANS_NOTE.exec(texte);
  if (!trouve) return { iso: null, affichee: texte };

  const jour = Number(trouve[1]);
  const mois = Number(trouve[2]);
  const annee = trouve[3].length === 2 ? 2000 + Number(trouve[3]) : Number(trouve[3]);
  const date = new Date(Date.UTC(annee, mois - 1, jour));
  if (mois < 1 || mois > 12 || date.getUTCFullYear() !== annee || date.getUTCMonth() !== mois - 1 || date.getUTCDate() !== jour) {
    return { iso: null, affichee: texte };
  }

  const deux = (n: number) => String(n).padStart(2, "0");
  return { iso: `${annee}-${deux(mois)}-${deux(jour)}`, affichee: `${deux(jour)}/${deux(mois)}/${annee}` };
}

// Change la date ecrite dans la Note sans toucher au reste du texte (iso "AAAA-MM-JJ" ; vide = la date est retiree). Ecrite comme dans les Notes :
// 7/12/26, ou avec l'annee a 4 chiffres si la Note l'avait deja ainsi.
export function ecrireDateDansLaNote(note: string | null | undefined, iso: string): string {
  const texte = String(note ?? "").trim();
  const trouve = DATE_DANS_NOTE.exec(texte);
  const [annee = "", mois = "", jour = ""] = iso.split("-");
  const nouvelle = iso ? `${Number(jour)}/${Number(mois)}/${trouve && trouve[3].length === 4 ? annee : annee.slice(2)}` : "";
  if (!trouve) return [nouvelle, texte].filter(Boolean).join(" ");
  return `${texte.slice(0, trouve.index)}${nouvelle}${texte.slice(trouve.index + trouve[0].length)}`.replace(/ {2,}/g, " ").trim();
}

// "4070-3" -> numero 4070, camion 3 ; "4070" -> numero 4070, camion 1 (le 1er camion n'a pas de suffixe)
function decouperProforma(numero: string) {
  const texte = numero.trim();
  const suffixe = /-(\d+)$/.exec(texte);
  const chiffres = Number.parseInt(texte.replace(/-\d+$/, ""), 10);
  return { base: Number.isFinite(chiffres) ? chiffres : Number.MAX_SAFE_INTEGER, rang: suffixe ? Number(suffixe[1]) : 1 };
}

// Meme date que "BL:" dans la liste des commandes
function dateDePassageEnBl(commentaire: string | null) {
  const iso = extractTransitionDate(commentaire, "ENCOURS_BLTRANSFORME") || extractStatusDateValue(commentaire, "BL_TRANSFORME");
  const morceaux = iso.split("-");
  return morceaux.length === 3 ? `${morceaux[2]}/${morceaux[1]}/${morceaux[0]}` : "";
}

export function cleDeLigne(commandeId: number) {
  return `commande::${commandeId}`;
}

// Les commandes arrivent dans l'ordre du Tableau (les plus anciennes d'abord). La Note d'un groupe (proforma) est celle de sa 1ere commande, comme les
// colonnes du Tableau ; l'etat est celui de chaque camion. Classement : BL transforme, En cours, Stand ; dans chaque couleur la date la plus proche
// d'abord (sans date a la fin), puis le numero de proforma et le camion.
export function preparerListeClients(commandes: CommandeLue[]): LigneListeClients[] {
  const noteDuGroupe = new Map<string, string>();
  for (const commande of commandes) {
    if (!noteDuGroupe.has(commande.cle)) noteDuGroupe.set(commande.cle, String(commande.note_tableau_commande ?? "").trim());
  }

  const lignes: LigneListeClients[] = [];
  const vues = new Set<number>();
  for (const commande of commandes) {
    if (vues.has(commande.id)) continue;
    vues.add(commande.id);

    const numeroProforma = String(commande.numero_proforma ?? "").trim();
    const total = Number.parseInt(String(commande.type_tc ?? ""), 10);
    const rang = decouperProforma(numeroProforma).rang;
    const note = noteDuGroupe.get(commande.cle) ?? "";
    const date = lireDateDeLaNote(note);
    lignes.push({
      cle: cleDeLigne(commande.id),
      client: String(commande.client ?? "").trim() || "-",
      numeroProforma,
      camion: Number.isInteger(total) && total > 1 && rang >= 1 && rang <= total ? { rang, total } : null,
      statut: statutDeListe(commande.statut),
      dateIso: date.iso,
      dateAffichee: date.affichee,
      note,
      numeroBl: extractNumeroBl(commande.commentaire),
      dateBl: statutDeListe(commande.statut) === "BL_TRANSFORME" ? dateDePassageEnBl(commande.commentaire) : "",
      planifChargement: extractDateListe(commande.commentaire, "planification"),
      dispoCamion: extractDateListe(commande.commentaire, "camion"),
      camionOk: extractCaseListe(commande.commentaire, "camionOk"),
      declaration: extractCaseListe(commande.commentaire, "declaration"),
    });
  }

  return lignes.sort((a, b) => {
    const parStatut = ORDRE_STATUT[a.statut] - ORDRE_STATUT[b.statut];
    if (parStatut !== 0) return parStatut;
    if (a.dateIso !== b.dateIso) {
      if (a.dateIso === null) return 1;
      if (b.dateIso === null) return -1;
      return a.dateIso < b.dateIso ? -1 : 1;
    }
    const pa = decouperProforma(a.numeroProforma);
    const pb = decouperProforma(b.numeroProforma);
    if (pa.base !== pb.base) return pa.base - pb.base;
    if (pa.rang !== pb.rang) return pa.rang - pb.rang;
    return a.client.localeCompare(b.client, "fr", { sensitivity: "base" });
  });
}

export function compterParStatut(lignes: LigneListeClients[]): Record<StatutListe, number> {
  const total: Record<StatutListe, number> = { BL_TRANSFORME: 0, EN_COURS: 0, STAND: 0 };
  for (const ligne of lignes) total[ligne.statut] += 1;
  return total;
}

// Lignes marquees "livrees" (bouton Livrer) : elles partent de la liste mais restent dans le Tableau de commande
export function separerLivres(lignes: LigneListeClients[], clesLivrees: ReadonlySet<string>) {
  const visibles: LigneListeClients[] = [];
  const livres: LigneListeClients[] = [];
  for (const ligne of lignes) (clesLivrees.has(ligne.cle) ? livres : visibles).push(ligne);
  return { visibles, livres };
}

// Une ligne avec son etat de chargement (case "Chargement aujourd'hui")
export type LigneAffichee = LigneListeClients & {
  // Jour du chargement "AAAA-MM-JJ" (null si la case n'a jamais ete cochee)
  chargeLe: string | null;
  // Chargement aujourd'hui : la ligne affiche le message et reste dans la liste
  chargeAujourdhui: boolean;
  // Chargement d'un jour passe : la ligne est partie toute seule de la liste, comme une ligne livree
  livreAuto: boolean;
};

// Repartit les lignes entre "dans la liste" et "livrees" :
// - livree a la main (bouton Livrer) -> livrees ;
// - case cochee un jour passe (chargeLe avant aujourd'hui) -> livrees toute seule, le lendemain du chargement ;
// - case cochee aujourd'hui -> reste dans la liste avec "Chargement aujourd'hui" ;
// - sinon -> reste dans la liste.
// Une ligne livree a la main n'affiche jamais "Chargement aujourd'hui". Dates au format "AAAA-MM-JJ" (comparaison de textes = comparaison de dates).
export function repartirLignes(
  lignes: LigneListeClients[],
  clesLivrees: ReadonlySet<string>,
  chargements: ReadonlyMap<string, string>,
  aujourdhui: string,
) {
  const visibles: LigneAffichee[] = [];
  const livres: LigneAffichee[] = [];
  for (const ligne of lignes) {
    const chargeLe = chargements.get(ligne.cle) ?? null;
    const livreAMain = clesLivrees.has(ligne.cle);
    const livreAuto = !livreAMain && chargeLe !== null && chargeLe < aujourdhui;
    const chargeAujourdhui = !livreAMain && chargeLe !== null && chargeLe >= aujourdhui;
    (livreAMain || livreAuto ? livres : visibles).push({ ...ligne, chargeLe, chargeAujourdhui, livreAuto });
  }
  return { visibles, livres };
}
