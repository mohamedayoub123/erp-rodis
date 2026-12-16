// Emballage d'une ligne qui a PLUSIEURS codes vrac choisis (Dashboard > Conditionnement) : les cartons et l'emballage sont comptes code par code.
// Fonction pure (les lectures sont dans lib/emballage-par-code-vrac-lecture.ts).
//
// Cartons : une saisie de Conditionnement va au code vrac que la MEME personne avait choisi en dernier avant de saisir ; sinon au dernier code
// choisi avant la saisie ; sinon au premier code choisi.
// Emballage : une saisie qui note son code (choixId) va a ce code ; une ancienne saisie sans code prend les premiers cartons faits.

export type ChoixVracDate = { id: number; codeVrac: string; creeLe: string; par: string | null };
export type CartonsSaisis = { id: number; quantite: number; creeLe: string; par: string | null };
export type EmballageSaisi = { id: number; quantite: number; choixId: number | null };

export type PartEmballage = { choixId: number; codeVrac: string; cartons: number; emballe: number };
export type MorceauSaisie = { choixId: number; codeVrac: string; quantite: number };
export type RepartitionEmballage = {
  // dans l'ordre du choix des codes
  parts: PartEmballage[];
  // id d'une saisie d'emballage -> les codes vrac qu'elle couvre
  parSaisie: Map<number, MorceauSaisie[]>;
  // id d'une saisie de cartons -> son code vrac
  parCarton: Map<number, { choixId: number; codeVrac: string }>;
};

const arrondi = (valeur: number) => Math.round(valeur * 100) / 100;
const instant = (date: string) => Date.parse(date) || 0;

export function repartirEmballageParCodeVrac(choix: ChoixVracDate[], cartons: CartonsSaisis[], emballages: EmballageSaisi[]): RepartitionEmballage {
  const tries = [...choix].sort((a, b) => instant(a.creeLe) - instant(b.creeLe) || a.id - b.id);
  const parts: PartEmballage[] = tries.map((c) => ({ choixId: c.id, codeVrac: c.codeVrac, cartons: 0, emballe: 0 }));
  const parSaisie = new Map<number, MorceauSaisie[]>();
  const parCarton = new Map<number, { choixId: number; codeVrac: string }>();
  if (parts.length === 0) return { parts, parSaisie, parCarton };

  for (const saisie of cartons) {
    const avant = tries.filter((c) => instant(c.creeLe) <= instant(saisie.creeLe));
    const siens = avant.filter((c) => c.par !== null && c.par === saisie.par);
    const cible = siens[siens.length - 1] ?? avant[avant.length - 1] ?? tries[0];
    const part = parts.find((p) => p.choixId === cible.id) as PartEmballage;
    part.cartons = arrondi(part.cartons + saisie.quantite);
    parCarton.set(saisie.id, { choixId: part.choixId, codeVrac: part.codeVrac });
  }

  const noter = (saisieId: number, part: PartEmballage, quantite: number) => {
    part.emballe = arrondi(part.emballe + quantite);
    const morceaux = parSaisie.get(saisieId) ?? [];
    const deja = morceaux.find((m) => m.choixId === part.choixId);
    if (deja) deja.quantite = arrondi(deja.quantite + quantite);
    else morceaux.push({ choixId: part.choixId, codeVrac: part.codeVrac, quantite: arrondi(quantite) });
    parSaisie.set(saisieId, morceaux);
  };

  // D'abord les saisies qui disent leur code, ensuite les anciennes : les premiers cartons faits sont les premiers emballes
  const ordonnees = [...emballages].sort((a, b) => a.id - b.id);
  const partDe = (saisie: EmballageSaisi) => parts.find((p) => p.choixId === saisie.choixId);
  for (const saisie of ordonnees) {
    const part = partDe(saisie);
    if (part) noter(saisie.id, part, saisie.quantite);
  }
  for (const saisie of ordonnees) {
    if (partDe(saisie)) continue;
    let reste = saisie.quantite;
    for (const part of parts) {
      const place = arrondi(part.cartons - part.emballe);
      if (reste <= 0 || place <= 0) continue;
      const pris = Math.min(place, reste);
      noter(saisie.id, part, pris);
      reste = arrondi(reste - pris);
    }
    // Plus d'emballes que de cartons saisis (a quelques cartons pres) : le surplus va sur le dernier code qui a des cartons
    if (reste > 0) noter(saisie.id, [...parts].reverse().find((p) => p.cartons > 0) ?? parts[parts.length - 1], reste);
  }

  return { parts, parSaisie, parCarton };
}
