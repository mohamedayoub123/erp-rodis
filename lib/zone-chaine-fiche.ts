import { fetchConditionnementZoneChaineOptions, type ZoneChaineOption } from "@/lib/machines-conditionnement";

// ZONE / CHAINE D'UNE FICHE CONDITIONNEMENT (Entree simple et Entree par ligne).
//
// La zone / chaine est enregistree sur la ligne du programme (programme_lignes) : UNE seule valeur partagee par tous les iPad qui ouvrent la
// ligne. Quand une meme ligne tourne sur 2 chaines en meme temps, l'iPad qui change la chaine la changeait donc aussi pour l'autre, et un Save
// etiquetait la fournee avec la chaine de la ligne AU MOMENT du Save (donc parfois celle de l'autre iPad).
// Maintenant chaque fiche envoie la chaine qu'elle AFFICHE (champs caches "zone" et "chaine") et c'est celle-la qui est enregistree sur la
// fournee. La valeur de la ligne ne sert plus que de repli (ancienne page, champ absent ou valeur inconnue).

export type ZoneChaineLigne = { zone: string | null; chaine: string | null };

// Cle d'une paire zone / chaine, utilisee pour nommer la salle du direct et le brouillon : une chaine = une salle = un brouillon.
export function cleZoneChaine(zone: string | null | undefined, chaine: string | null | undefined): string {
  return `${zone ?? ""}::${chaine ?? ""}`;
}

function texte(valeur: FormDataEntryValue | null): string {
  return typeof valeur === "string" ? valeur.trim() : "";
}

function memePaire(a: { zone: string | null; chaine: string | null } | null, zone: string, chaine: string): boolean {
  return !!a && a.zone === zone && a.chaine === chaine;
}

// Choisit la zone / chaine a enregistrer : celle de la fiche si c'est une vraie machine du Conditionnement (ou la valeur actuelle de la
// ligne, qui peut encore porter une ancienne ecriture), sinon la valeur de la ligne.
export function choisirZoneChaineFiche(
  zoneFiche: string,
  chaineFiche: string,
  repli: ZoneChaineLigne | null,
  options: ZoneChaineOption[]
): ZoneChaineLigne | null {
  if (!zoneFiche || !chaineFiche) return repli;
  if (memePaire(repli, zoneFiche, chaineFiche)) return repli;
  if (options.some((option) => option.zone === zoneFiche && option.chaine === chaineFiche)) {
    return { zone: zoneFiche, chaine: chaineFiche };
  }
  return repli;
}

// Lecture dans le formulaire envoye : la liste des machines n'est lue que si la fiche n'affiche pas la meme chaine que la ligne
// (cas courant : meme chaine, aucune lecture de plus).
export async function zoneChaineDeLaFiche(formData: FormData, repli: ZoneChaineLigne | null): Promise<ZoneChaineLigne | null> {
  const zoneFiche = texte(formData.get("zone"));
  const chaineFiche = texte(formData.get("chaine"));
  if (!zoneFiche || !chaineFiche || memePaire(repli, zoneFiche, chaineFiche)) return repli;
  return choisirZoneChaineFiche(zoneFiche, chaineFiche, repli, await fetchConditionnementZoneChaineOptions());
}
