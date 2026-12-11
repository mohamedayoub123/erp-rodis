import { cache } from "react";
import { supabaseServer } from "@/lib/supabase-server";

// Contenance d'une matiere premiere : "Sac de 25 kg", "Fut de 200 kg", "Barrique de 220 kg", "Carton de 25 kg". La
// contenance est en kg, sauf pour les articles comptes a la piece (cartons, flacons, sleeves, etiquettes... : unite "pcs")
// ou elle est en PIECES ("Carton de 1 000 pieces", voir uniteContenance) ; le type (Sac, Fut, Barrique, Carton, Bidon, Colis) se choisit
// dans une liste fixe. Elle existe a 3 endroits :
//  - sur l'article (Articles Matiere Premiere) : la contenance habituelle, proposee a la reception ;
//  - sur chaque lot recu (lots_stock_matiere_premiere) : la contenance REELLE de ce lot, car un meme article peut
//    arriver en sacs de 25 kg dans un lot et de 20 kg dans un autre ;
//  - sur la reception d'import (bons_commande_mp_imports), pour l'historique du dossier.
// Colonnes creees par scripts/sql/add_contenance_mp.sql (contenance) et scripts/sql/add_conditionnement_mp.sql (type) ;
// tant qu'un de ces SQL n'est pas execute, la partie correspondante n'est ni lue, ni ecrite, ni demandee.
const TABLES_CONTENANCE = ["articles_matiere_premiere", "lots_stock_matiere_premiere", "bons_commande_mp_imports"];

async function colonnePresenteSurLesTables(colonne: string): Promise<boolean> {
  const resultats = await Promise.all(TABLES_CONTENANCE.map((table) => supabaseServer.from(table).select(colonne).limit(1)));
  return resultats.every((resultat) => !resultat.error);
}

export const contenanceMpDisponible = cache(() => colonnePresenteSurLesTables("contenance"));
export const conditionnementMpDisponible = cache(() => colonnePresenteSurLesTables("conditionnement"));

export const SQL_CONTENANCE = "scripts/sql/add_contenance_mp.sql";
export const SQL_CONDITIONNEMENT = "scripts/sql/add_conditionnement_mp.sql";

// Parties pures (types, unite, lecture, texte) : voir contenance-mp-pur.ts, reexportees ici pour ne rien changer aux autres fichiers
export { CONDITIONNEMENTS, uniteContenance, lireContenance, lireConditionnement, formaterContenance, type CodeConditionnement } from "./contenance-mp-pur";
