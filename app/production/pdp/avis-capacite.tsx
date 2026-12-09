import type { CapaciteDuMois, ProduitHorsMois } from "@/lib/capacite-mois";

const f = (valeur: number) => Math.round(valeur).toLocaleString("fr-FR");

function Liste({ produits }: { produits: ProduitHorsMois[] }) {
  return (
    <ul className="mt-2 max-h-64 space-y-0.5 overflow-auto text-sm">
      {produits.map((produit) => (
        <li key={produit.articleId} className="flex justify-between gap-4">
          <span className="font-semibold">{produit.nom}</span>
          <span className="whitespace-nowrap">{f(produit.cartons)} cartons</span>
        </li>
      ))}
    </ul>
  );
}

// Avis sur la capacite des chaines pour un mois : tout tient, le stock deborde sur le mois suivant, ou des commandes ne tiennent pas
export function AvisCapacite({ mois, capacite }: { mois: string; capacite: CapaciteDuMois }) {
  const { commandes, stock, totalCommandes, totalStock } = capacite;
  if (commandes.length === 0 && stock.length === 0) {
    return (
      <p className="rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-3 text-sm font-semibold text-emerald-800">
        {mois} : tout ce qui est demande tient dans les chaines ce mois.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      {commandes.length > 0 ? (
        <div className="rounded-2xl border border-red-300 bg-red-50 px-5 py-4 text-red-900">
          <p className="text-sm font-bold">
            Impossible de faire toutes les commandes en {mois} : les chaines sont pleines. {f(totalCommandes)} cartons de commandes ne tiennent pas.
          </p>
          <p className="mt-1 text-sm">A planifier le mois prochain : changez la date de ces commandes pour le mois suivant.</p>
          <Liste produits={commandes} />
        </div>
      ) : null}
      {stock.length > 0 ? (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 px-5 py-4 text-amber-900">
          <p className="text-sm font-bold">
            On ne peut pas tout fabriquer en {mois} : la capacite des chaines est depassee.
            {commandes.length === 0 ? " Les commandes passent en urgent d'abord, elles tiennent." : ""} Stock a planifier le mois prochain : {f(totalStock)} cartons.
          </p>
          <Liste produits={stock} />
        </div>
      ) : null}
    </div>
  );
}
