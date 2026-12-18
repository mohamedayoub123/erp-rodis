// Recherche d'une page de l'ERP depuis l'Accueil. Pure (sans base ni registre), donc utilisable dans le navigateur.
// Elle pardonne ce qui arrive en tapant vite : accents oublies, lettres doublees ("comande"), une lettre fausse ou
// deux lettres inversees ("cleint").

export type PageRecherche = {
  href: string;
  titre: string;
  // Mots en plus du titre qui retrouvent la page (la parenthese du libelle du registre)
  detail: string;
  module: string;
};

export function normaliser(texte: string) {
  return texte
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// "commande" et "comande" doivent se valoir : une lettre doublee compte pour une
const sansDoubles = (mot: string) => mot.replace(/(.)\1+/g, "$1");

const mots = (texte: string) => normaliser(texte).split(" ").filter(Boolean).map(sansDoubles);

// Sigles ecrits dans les libelles et les mots qu'ils veulent dire (dans les deux sens : "mp" retrouve "Matiere Premiere")
const SIGLES: Record<string, string[]> = {
  pf: ["produit", "fini"],
  mp: ["matiere", "premiere"],
  cmd: ["commande"],
  to: ["transfer", "order"],
  pdp: ["programme", "directeur"],
  cond: ["conditionnement"],
};

// Mots tapes a la place d'un autre (abreviations, ecriture comme on l'entend)
const SYNONYMES: Record<string, string> = {
  cmds: "commandes",
  stat: "statistique",
  parpor: "rapport",
  parport: "rapport",
};

// Distance entre deux mots : une lettre ajoutee, retiree, changee, ou deux lettres inversees = 1
function distance(a: string, b: string) {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

const erreursPermises = (mot: string) => (mot.length >= 8 ? 2 : mot.length >= 4 ? 1 : 0);

// Ce que le mot tape peut vouloir dire : lui-meme, ou le mot qu'il remplace
const essais = (tape: string) => [tape, ...(SYNONYMES[tape] ? [sansDoubles(SYNONYMES[tape])] : [])];

// 3 = le mot de la page commence par ce qui est tape ; 1 = presque (faute de frappe) ; 0 = non
function correspondance(tape: string, mot: string) {
  let meilleur = 0;
  for (const essai of essais(tape)) {
    if (mot.startsWith(essai)) return 3;
    if (erreursPermises(essai) > 0 && distance(essai, mot.slice(0, essai.length)) <= erreursPermises(essai)) meilleur = 1;
  }
  return meilleur;
}

// Les mots d'une page, avec ce que ses sigles veulent dire
function avecSigles(liste: string[]) {
  return [...liste, ...liste.flatMap((mot) => (SIGLES[mot] ?? []).map(sansDoubles))];
}

// Le mot tape est un sigle ("mp") : la page doit avoir tous les mots qu'il veut dire
function pointsDuSigle(tape: string, titre: string[], autres: string[]) {
  const voulu = (SIGLES[tape] ?? []).map(sansDoubles);
  if (voulu.length === 0) return 0;
  const dans = (liste: string[]) => voulu.every((mot) => liste.some((m) => m.startsWith(mot)));
  return dans(titre) ? 5 : dans([...titre, ...autres]) ? 3 : 0;
}

// Points d'un mot tape contre les mots d'une page ; 0 = ne correspond pas
function pointsDuMot(tape: string, titre: string[], autres: string[]) {
  let meilleur = pointsDuSigle(tape, titre, autres);
  for (const [liste, bonus] of [[titre, 2], [autres, 0]] as const) {
    for (const mot of liste) {
      const c = correspondance(tape, mot);
      if (c > 0) meilleur = Math.max(meilleur, c + bonus / (c === 3 ? 1 : 2));
    }
  }
  return meilleur;
}

// Part des mots du titre que la recherche explique : "Commandes" (1 sur 1) passe avant "Commande MP - BC" (1 sur 3)
function couverture(tapes: string[], titre: string[]) {
  const couverts = titre.filter((mot) =>
    tapes.some(
      (tape) =>
        correspondance(tape, mot) > 0 ||
        (SIGLES[tape] ?? []).some((voulu) => mot.startsWith(sansDoubles(voulu))) ||
        (SIGLES[mot] ?? []).some((voulu) => sansDoubles(voulu).startsWith(tape))
    )
  );
  return couverts.length / titre.length;
}

// Mots sans valeur dans une question ("je veux savoir si ya un import sur le ... d ...")
const MOTS_VIDES = new Set(["le", "la", "les", "un", "une", "des", "du", "de", "si", "ya", "sur", "ou", "et", "en", "au", "aux", "pour", "je", "veux", "savoir"]);

// Ce que tape quelqu'un retrouve-t-il ce nom ? Chaque mot utile doit commencer un mot du nom (une faute de frappe est permise).
// "300 ml" et "300ml" sont le meme mot : le chiffre et son unite sont recolles des deux cotes avant de comparer
const motsAvecUnites = (texte: string) =>
  normaliser(texte)
    .replace(/(\d) (ml|cl|l|g|gr|grs|kg|mg)\b/g, "$1$2")
    .split(" ")
    .filter(Boolean)
    .map(sansDoubles);

export function nomCorrespond(nom: string, requete: string) {
  const voulus = motsAvecUnites(requete).filter((mot) => mot.length >= 2 && !MOTS_VIDES.has(mot));
  if (voulus.length === 0) return false;
  const motsNom = motsAvecUnites(nom);
  return voulus.every((voulu) => motsNom.some((mot) => correspondance(voulu, mot) > 0));
}

export function chercherPages(pages: PageRecherche[], requete: string, maximum = 8): PageRecherche[] {
  const tapes = mots(requete);
  if (tapes.length === 0) return [];
  const debutTitre = sansDoubles(normaliser(requete));

  return pages
    .flatMap((page, rang) => {
      const motsTitre = mots(page.titre);
      const titre = avecSigles(motsTitre);
      const autres = avecSigles(mots(`${page.detail} ${page.module}`));
      let total = 0;
      for (const tape of tapes) {
        const points = pointsDuMot(tape, titre, autres);
        if (points === 0) return [];
        total += points;
      }
      if (sansDoubles(normaliser(page.titre)).startsWith(debutTitre)) total += 2;
      return [{ page, rang, total, couvert: couverture(tapes, motsTitre) }];
    })
    // A points egaux : le titre le mieux couvert, puis l'ordre des pages dans l'ERP (la page principale d'abord)
    .sort((a, b) => b.total - a.total || b.couvert - a.couvert || a.rang - b.rang)
    .slice(0, maximum)
    .map(({ page }) => page);
}
