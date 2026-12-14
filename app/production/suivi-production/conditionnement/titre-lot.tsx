import { lireChoixLigneCode } from "@/lib/conditionnement-codes-vrac";

// Fin du titre d'une fiche Conditionnement : "- produit - Lot X". X = le ou les codes vrac choisis (colonne N Lot du Dashboard) ;
// sans choix, le code programme. Un code choisi REMPLACE le code programme : celui-ci n'apparait plus dans le titre.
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
  const resultat = await lireChoixLigneCode(ligneId, code);
  const choisis = resultat.ok
    ? [...new Set([...resultat.parLigneCode.values()].flat().map((choix) => choix.codeVrac))].join(", ")
    : "";
  const lot = choisis || code || numeroLot || "";

  return (
    <span>
      - {produit || "-"}
      {lot ? ` - Lot ${lot}` : ""}
    </span>
  );
}
