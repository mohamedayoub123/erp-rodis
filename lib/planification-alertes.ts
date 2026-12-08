// Notification de la planification : les produits qui attendent des articles de conditionnement, puis ceux dont les
// articles sont arrives (a programmer). L'etat est garde dans le navigateur d'une lecture a l'autre.

export type ReponseAlertes = {
  bloques: { articleId: number; nom: string }[]; // pas programmes : articles de conditionnement manquants
  prets: { articleId: number; nom: string }[]; // proposes par la planification
};

export type EtatAlertes = {
  quand: number; // dernier controle
  attente: Record<string, string>; // id article -> nom
  arrives: Record<string, string>;
  vus: string[]; // deja fermes par l'utilisateur
};

export const ETAT_VIDE: EtatAlertes = { quand: 0, attente: {}, arrives: {}, vus: [] };

export function majEtat(ancien: EtatAlertes, reponse: ReponseAlertes, maintenant: number): EtatAlertes {
  const attente = Object.fromEntries(reponse.bloques.map((produit) => [produit.articleId, produit.nom]));
  const arrives = Object.fromEntries(
    reponse.prets
      .filter((produit) => !(produit.articleId in attente))
      // arrive = attendait au controle precedent, ou deja annonce et pas encore programme
      .filter((produit) => produit.articleId in ancien.attente || produit.articleId in ancien.arrives)
      .map((produit) => [produit.articleId, produit.nom])
  );
  const actuels = new Set(clesDe({ attente, arrives }));
  return { quand: maintenant, attente, arrives, vus: ancien.vus.filter((cle) => actuels.has(cle)) };
}

export function clesDe(etat: Pick<EtatAlertes, "attente" | "arrives">): string[] {
  return [...Object.keys(etat.attente).map((id) => `m${id}`), ...Object.keys(etat.arrives).map((id) => `a${id}`)];
}

// A montrer : il y a quelque chose que l'utilisateur n'a pas encore ferme
export function aMontrer(etat: EtatAlertes): boolean {
  const vus = new Set(etat.vus);
  return clesDe(etat).some((cle) => !vus.has(cle));
}
