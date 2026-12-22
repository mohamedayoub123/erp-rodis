// Suivi par Etape, Conditionnement et Emballage : meme regle que Suivi Production (suivi-production/ranger-par-code-vrac.ts) - les cartons
// se lisent sous le code du VRAC donne au Conditionnement (Dashboard), pas sous le code du programme. Fonction pure : seul l'affichage change.
export type PartEtape = { code: string; demande: number; fabrique: number };

export function partsParCodeVrac(
  propre: PartEtape,
  // codes vrac choisis pour ce (ligne, code du programme)
  codesVrac: string[],
  // les saisies de l'etape pour ce (ligne, code du programme)
  saisies: { id: number; quantite: number }[],
  // seulement avec 2 codes vrac ou plus : les codes vrac d'une saisie (lib/emballage-par-code-vrac.ts)
  vracsDeLaSaisie: (saisieId: number) => { codeVrac: string; quantite: number }[] | undefined
): PartEtape[] {
  if (codesVrac.length === 0) return [propre];
  if (codesVrac.length === 1) return [{ ...propre, code: codesVrac[0] }];

  const parCode = new Map<string, number>();
  for (const saisie of saisies) {
    for (const morceau of vracsDeLaSaisie(saisie.id) ?? [{ codeVrac: propre.code, quantite: saisie.quantite }]) {
      parCode.set(morceau.codeVrac, (parCode.get(morceau.codeVrac) ?? 0) + Number(morceau.quantite));
    }
  }
  if (parCode.size === 0) return [propre];

  // chaque code porte ce qu'il a fait ; ce qui reste a faire reste sur le dernier
  let reste = propre.demande;
  return [...parCode].map(([code, fabrique], rang) => {
    const demande = rang === parCode.size - 1 ? Math.max(0, reste) : Math.min(fabrique, Math.max(0, reste));
    reste -= demande;
    return { code, demande, fabrique };
  });
}
