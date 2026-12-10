// Liste des clients du Tableau de commande (page /tableau-commandes/liste-clients) : une ligne par client + numero de proforma (= une colonne du
// Tableau), classee BL transforme (vert), puis En cours (jaune), puis Stand (orange), avec la date ecrite dans la ligne "Note" en haut de la colonne.
// Fichier sans acces a la base (la page lit les commandes et passe les lignes ici).

export type StatutListe = "BL_TRANSFORME" | "EN_COURS" | "STAND";

export type CommandeLue = {
  id: number;
  // Meme cle que les colonnes du Tableau (buildCommandeKey) : plusieurs camions d'un meme proforma = une seule ligne
  cle: string;
  client: string | null;
  statut: string | null;
  numero_proforma: string | null;
  note_tableau_commande: string | null;
};

export type LigneListeClients = {
  cle: string;
  client: string;
  numeroProforma: string;
  statut: StatutListe;
  // Date lue dans la Note ("2026-12-07"), null si la Note n'en contient pas
  dateIso: string | null;
  // Ce qui s'affiche : la date en jj/mm/aaaa, sinon le texte de la Note tel quel, sinon vide
  dateAffichee: string;
  note: string;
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

function numeroDeProforma(numero: string) {
  const chiffres = Number.parseInt(numero.replace(/-\d+$/, ""), 10);
  return Number.isFinite(chiffres) ? chiffres : Number.MAX_SAFE_INTEGER;
}

// Les commandes arrivent dans l'ordre du Tableau (les plus anciennes d'abord) ; la 1ere commande d'un groupe donne client, statut et Note, exactement
// comme les colonnes du Tableau. Classement : BL transforme, En cours, Stand ; dans chaque couleur la date la plus proche d'abord (sans date a la fin),
// puis le numero de proforma.
export function preparerListeClients(commandes: CommandeLue[]): LigneListeClients[] {
  const vues = new Set<string>();
  const lignes: LigneListeClients[] = [];

  for (const commande of commandes) {
    if (vues.has(commande.cle)) continue;
    vues.add(commande.cle);

    const note = String(commande.note_tableau_commande ?? "").trim();
    const date = lireDateDeLaNote(note);
    lignes.push({
      cle: commande.cle,
      client: String(commande.client ?? "").trim() || "-",
      numeroProforma: String(commande.numero_proforma ?? "").trim(),
      statut: statutDeListe(commande.statut),
      dateIso: date.iso,
      dateAffichee: date.affichee,
      note,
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
    const parNumero = numeroDeProforma(a.numeroProforma) - numeroDeProforma(b.numeroProforma);
    if (parNumero !== 0) return parNumero;
    return a.client.localeCompare(b.client, "fr", { sensitivity: "base" });
  });
}

export function compterParStatut(lignes: LigneListeClients[]): Record<StatutListe, number> {
  const total: Record<StatutListe, number> = { BL_TRANSFORME: 0, EN_COURS: 0, STAND: 0 };
  for (const ligne of lignes) total[ligne.statut] += 1;
  return total;
}
