import { lireChoixLigneCode } from "@/lib/conditionnement-codes-vrac";

// Fin du titre d'une fiche Conditionnement : "- produit - Lot X". X = le ou les codes vrac choisis (colonne N Lot du Dashboard) ;
// sans choix, le code programme. Quand les deux different, le code programme reste rappele en petit.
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
  const programme = code || numeroLot || "";
  const lot = choisis || programme;

  return (
    <>
      <span>
        - {produit || "-"}
        {lot ? ` - Lot ${lot}` : ""}
      </span>
      {choisis && programme && choisis.toLowerCase() !== programme.toLowerCase() ? (
        <span className="text-xs text-slate-400">(code programmé : {programme})</span>
      ) : null}
    </>
  );
}
