// Capacite des chaines sur un mois : ce qui ne tient pas dans les journees du mois, pour avertir (PDP et Planification) et decaler
// une date de commande au mois suivant. Calcul seul, sans base.

import type { NonPlanifie } from "@/lib/planification-calcul";

export type ProduitHorsMois = { articleId: number; nom: string; cartons: number };
export type CapaciteDuMois = {
  commandes: ProduitHorsMois[]; // les commandes ne tiennent pas dans le mois : a decaler au mois suivant
  stock: ProduitHorsMois[]; // le stock ne tient pas : a planifier le mois suivant
  totalCommandes: number;
  totalStock: number;
};

// Dernier jour (aaaa-mm-jj) d'un mois "aaaa-mm"
export function dernierJourDuMois(mois: string): string {
  const [annee, numero] = mois.split("-").map(Number);
  return new Date(Date.UTC(annee, numero, 0)).toISOString().slice(0, 10);
}

// Les produits que les chaines n'ont pas pu faire dans les journees calculees ("Les chaines sont pleines")
export function capaciteDuMois(nonPlanifies: NonPlanifie[]): CapaciteDuMois {
  const liste = (motif: "commande" | "stock") => {
    const parArticle = new Map<number, ProduitHorsMois>();
    for (const produit of nonPlanifies) {
      if (produit.raison !== "delai" || produit.motif !== motif || !(produit.cartons > 0)) continue;
      const deja = parArticle.get(produit.articleId);
      parArticle.set(produit.articleId, { articleId: produit.articleId, nom: produit.nom, cartons: (deja?.cartons ?? 0) + produit.cartons });
    }
    return [...parArticle.values()].sort((a, b) => b.cartons - a.cartons || a.nom.localeCompare(b.nom, "fr"));
  };
  const commandes = liste("commande");
  const stock = liste("stock");
  return {
    commandes,
    stock,
    totalCommandes: commandes.reduce((somme, produit) => somme + produit.cartons, 0),
    totalStock: stock.reduce((somme, produit) => somme + produit.cartons, 0),
  };
}
