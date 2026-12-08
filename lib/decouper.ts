// Couper une liste en paquets (les requetes .in() ne supportent pas des listes trop longues).

export function decouper<T>(liste: T[], taille: number): T[][] {
  const morceaux: T[][] = [];
  for (let debut = 0; debut < liste.length; debut += taille) morceaux.push(liste.slice(debut, debut + taille));
  return morceaux;
}
