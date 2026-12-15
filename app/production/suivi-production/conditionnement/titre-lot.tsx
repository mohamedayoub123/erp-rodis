import { lotDuTitre } from "@/lib/conditionnement-codes-vrac";

// Fin du titre d'une fiche Conditionnement : "- produit - Lot X" (X : voir lotDuTitre, le code vrac choisi remplace le code programme).
export async function TitreLot({
  ligneId,
  code,
  numeroLot,
  produit,
}: {
  ligneId: number;
  code: string;
  numeroLot: string | null;
  produit: string | null;
}) {
  const lot = await lotDuTitre(ligneId, code, numeroLot);

  return (
    <span>
      - {produit || "-"}
      {lot ? ` - Lot ${lot}` : ""}
    </span>
  );
}
