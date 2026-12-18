// La depense de l'IA jour par jour (page Admin > Depense IA) : les lignes de usage_ia additionnees par jour (heure du Togo), photos d'un cote et
// questions de l'autre, avec les jours sans depense (un jour vide reste visible dans le tableau).

export type LigneUsage = { cree_le: string; fonction: string; cout_usd: number | string | null };

export type Somme = { nombre: number; dollars: number };
// vercel : les dollars Vercel de ce jour (0 si Vercel n'est pas branche) ; total = photos + questions + vercel
export type JourUsage = { jour: string; photos: Somme; questions: Somme; vercel: number; total: number };

const vide = (): Somme => ({ nombre: 0, dollars: 0 });

// Le jour de l'ERP (Togo) au format AAAA-MM-JJ
export function jourDuTogo(instant: string | Date): string {
  return new Date(instant).toLocaleDateString("sv-SE", { timeZone: "Africa/Lome" });
}

export function ajouterJours(jour: string, nombre: number): string {
  const date = new Date(`${jour}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + nombre);
  return date.toISOString().slice(0, 10);
}

// Les `jours` derniers jours jusqu'a `aujourdhui` compris, le plus recent en premier
export function resumerParJour(lignes: LigneUsage[], jours: number, aujourdhui: string, vercelParJour?: Map<string, number>): JourUsage[] {
  const parJour = new Map<string, JourUsage>();
  for (let i = 0; i < jours; i++) {
    const jour = ajouterJours(aujourdhui, -i);
    const vercel = vercelParJour?.get(jour) ?? 0;
    parJour.set(jour, { jour, photos: vide(), questions: vide(), vercel, total: vercel });
  }
  for (const ligne of lignes) {
    const fiche = parJour.get(jourDuTogo(ligne.cree_le));
    if (!fiche) continue;
    const dollars = Number(ligne.cout_usd) || 0;
    const somme = ligne.fonction === "photo_to" ? fiche.photos : ligne.fonction === "question" ? fiche.questions : null;
    if (!somme) continue;
    somme.nombre += 1;
    somme.dollars += dollars;
    fiche.total += dollars;
  }
  return [...parJour.values()];
}

// Le total d'une liste de jours (une carte de la page)
export function totalDesJours(jours: JourUsage[]): { photos: Somme; questions: Somme; vercel: number; total: number } {
  const photos = vide();
  const questions = vide();
  let vercel = 0;
  for (const jour of jours) {
    vercel += jour.vercel;
    photos.nombre += jour.photos.nombre;
    photos.dollars += jour.photos.dollars;
    questions.nombre += jour.questions.nombre;
    questions.dollars += jour.questions.dollars;
  }
  return { photos, questions, vercel, total: photos.dollars + questions.dollars + vercel };
}

// Trois decimales : une photo ou une question coute quelques centimes, et les colonnes doivent s'additionner a l'oeil
export function formaterDollars(valeur: number): string {
  if (!(valeur > 0)) return "0 $";
  if (valeur < 0.001) return "< 0,001 $";
  return `${valeur.toLocaleString("fr-FR", { minimumFractionDigits: 3, maximumFractionDigits: 3 })} $`;
}
