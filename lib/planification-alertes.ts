// Notification de la planification : les produits qui attendent des articles de conditionnement, puis ceux dont des articles
// sont arrives (a programmer). L'etat est garde dans le navigateur d'une lecture a l'autre.
// Un produit programme pour une partie seulement (les articles en stock ne suffisent pas) attend encore pour le reste : quand de
// nouveaux articles rentrent, la planification propose plus de cartons qu'au controle precedent et on annonce "articles arrives".

export type ReponseAlertes = {
  bloques: { articleId: number; nom: string }[]; // il manque des articles de conditionnement (en tout ou pour le reste)
  prets: { articleId: number; nom: string; cartons?: number }[]; // proposes par la planification (cartons proposes)
};

export type EtatAlertes = {
  quand: number; // dernier controle
  attente: Record<string, string>; // id article -> nom
  arrives: Record<string, string>;
  cartons: Record<string, number>; // id article -> cartons proposes au dernier controle (produits en attente ou arrives)
  vus: string[]; // deja fermes par l'utilisateur
};

export const ETAT_VIDE: EtatAlertes = { quand: 0, attente: {}, arrives: {}, cartons: {}, vus: [] };

export function majEtat(ancien: EtatAlertes, reponse: ReponseAlertes, maintenant: number): EtatAlertes {
  const attente = Object.fromEntries(reponse.bloques.map((produit) => [produit.articleId, produit.nom]));
  const cartonsAvant = ancien.cartons ?? {};
  const arrives = Object.fromEntries(
    reponse.prets
      .filter((produit) => {
        const attendait = produit.articleId in ancien.attente || produit.articleId in ancien.arrives;
        if (!attendait) return false;
        // Plus bloque : ses articles sont la. Encore bloque pour le reste : si on peut programmer plus qu'avant, ou si c'est deja
        // annonce et pas encore programme
        if (!(produit.articleId in attente)) return true;
        const cartons = produit.cartons ?? 0;
        return cartons > (cartonsAvant[produit.articleId] ?? 0) || (produit.articleId in ancien.arrives && cartons > 0);
      })
      .map((produit) => [produit.articleId, produit.nom])
  );
  // Les cartons proposes ne servent que pour les produits qui attendent ou dont les articles viennent d'arriver
  const cartons = Object.fromEntries(
    reponse.prets.filter((produit) => produit.articleId in attente || produit.articleId in arrives).map((produit) => [produit.articleId, produit.cartons ?? 0])
  );
  const actuels = new Set(clesDe({ attente, arrives }));
  return { quand: maintenant, attente, arrives, cartons, vus: ancien.vus.filter((cle) => actuels.has(cle)) };
}

export function clesDe(etat: Pick<EtatAlertes, "attente" | "arrives">): string[] {
  return [...Object.keys(etat.attente).map((id) => `m${id}`), ...Object.keys(etat.arrives).map((id) => `a${id}`)];
}

// A montrer : il y a quelque chose que l'utilisateur n'a pas encore ferme
export function aMontrer(etat: EtatAlertes): boolean {
  const vus = new Set(etat.vus);
  return clesDe(etat).some((cle) => !vus.has(cle));
}
