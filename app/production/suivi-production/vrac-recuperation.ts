// Le vrac mis de cote pour recuperation depuis une fabrication.

import { supabaseServer } from "@/lib/supabase-server";
import { noteVracEnRecuperationFabrication } from "@/lib/vrac-a-recuperer";
import { arrondi3 } from "@/lib/arrondi";
import { formaterQuantite } from "@/lib/formats";

// Mots-cles fixes utilises pour identifier/remplacer les mouvements Depot B
// crees par CETTE ligne+code (mis de cote et recuperation) sur une
// re-saisie - lots_stock n'a pas de FK vers production_rapports, ce marqueur
// texte joue ce role, meme principe que le "source_import" utilise ailleurs.
export function noteVracMisDeCote(ligneId: number, code: string) {
  return `Fabrication vrac mis de cote - ligne ${ligneId} code ${code}`;
}

export function noteVracRecuperation(ligneId: number, code: string) {
  return `Recuperation vrac - ligne ${ligneId} code ${code}`;
}

// Vrac que cette fiche (ligne + code) a MIS EN RECUPERATION : lignes de stock du Depot B creees a son Enregistrer (voir
// noteVracEnRecuperationFabrication), regroupees par lot, avec le stock actuel du lot (toutes entrees - toutes sorties) pour savoir ce qui
// a deja ete repris ailleurs. C'est la seule source de verite : la colonne qt_a_recuperer date de l'ancien "mis de cote" (dont le stock a
// ete retire de la base) et ne sert pas ici.
type MiseEnRecuperation = { articleId: number; depotId: number | null; numeroLot: string; total: number; solde: number };

export async function lireMisesEnRecuperation(ligneId: number, code: string): Promise<MiseEnRecuperation[]> {
  const { data, error } = await supabaseServer
    .from("lots_stock")
    .select("article_id, depot_id, numero_lot, qte_entree")
    .eq("note", noteVracEnRecuperationFabrication(ligneId, code))
    .gt("qte_entree", 0);
  if (error) throw new Error(error.message);

  const groupes = new Map<string, MiseEnRecuperation>();
  for (const ligne of (data ?? []) as {
    article_id: number;
    depot_id: number | null;
    numero_lot: string | null;
    qte_entree: number | null;
  }[]) {
    const numeroLot = ligne.numero_lot ?? "";
    const cle = `${ligne.article_id}|${ligne.depot_id ?? ""}|${numeroLot}`;
    const groupe = groupes.get(cle) ?? { articleId: ligne.article_id, depotId: ligne.depot_id, numeroLot, total: 0, solde: 0 };
    groupe.total = arrondi3(groupe.total + Number(ligne.qte_entree ?? 0));
    groupes.set(cle, groupe);
  }

  for (const groupe of groupes.values()) {
    let requete = supabaseServer
      .from("lots_stock")
      .select("qte_entree, qte_sortie")
      .eq("article_id", groupe.articleId)
      .eq("numero_lot", groupe.numeroLot);
    requete = groupe.depotId === null ? requete.is("depot_id", null) : requete.eq("depot_id", groupe.depotId);
    const { data: mouvements, error: mouvementsError } = await requete;
    if (mouvementsError) throw new Error(mouvementsError.message);
    groupe.solde = arrondi3(
      ((mouvements ?? []) as { qte_entree: number | null; qte_sortie: number | null }[]).reduce(
        (somme, ligne) => somme + Number(ligne.qte_entree ?? 0) - Number(ligne.qte_sortie ?? 0),
        0
      )
    );
  }
  return [...groupes.values()];
}

// Ce qui a deja ete repris ailleurs sur ce vrac mis en recuperation (0 = intact).
export function quantiteDejaReprise(mise: MiseEnRecuperation): number {
  return Math.max(0, arrondi3(mise.total - mise.solde));
}

// Message si la fiche (ligne + code) ne peut pas etre supprimee parce que son vrac mis en recuperation a deja ete repris ailleurs : le
// retirer du Depot B passerait le stock de ce code en negatif. null = on peut supprimer.
export async function messageSiVracEnRecuperationDejaRepris(ligneId: number, code: string): Promise<string | null> {
  for (const mise of await lireMisesEnRecuperation(ligneId, code)) {
    const reprise = quantiteDejaReprise(mise);
    if (reprise > 1e-6) {
      return `Impossible de supprimer ${code} : du vrac qu'il a mis en recuperation (${mise.numeroLot}) a deja ete repris ailleurs (${formaterQuantite(reprise)} kg sur ${formaterQuantite(mise.total)} kg). Corrige d'abord ces recuperations.`;
    }
  }
  return null;
}
