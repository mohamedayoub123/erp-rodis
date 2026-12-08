import { supabaseServer } from "@/lib/supabase-server";

// Production du 1er janvier au 31 aout 2026 (avant l'ERP, puis son premier mois), reprise du fichier Excel "GFPC-ENR-007 Suivi Production" pour le rapport
// "Eau / Base / MP par type". Les chiffres ne sont PAS dans le code : ils sont dans un fichier du stockage PRIVE Supabase, sans toucher
// aux tables de production (aucun stock, aucun programme n'est modifie). Pour retirer cet historique : supprimer ce fichier.
// En aout l'ERP etait deja utilise mais incomplet : dans ce rapport, le fichier Excel REMPLACE les saisies ERP de ce mois.
export const BUCKET_HISTORIQUE = "historique-production";
export const FICHIER_HISTORIQUE = "suivi-tirage-2026-v2.json";
export const DEBUT_HISTORIQUE = "2026-01-01";
export const FIN_HISTORIQUE = "2026-08-31";
export const DEBUT_REMPLACE_ERP = "2026-08-01";

export type LigneHistorique = {
  date: string;
  // Article de l'ERP qui correspond (sa Recette Conditionnement sert au calcul) ; null = aucun
  articleId: number | null;
  // Nom, categorie et pieces par carton tels qu'ils sont dans le fichier Excel
  nom: string;
  categorie: string;
  piecesParCarton: number;
  cartons: number;
  // Colonne "Quantite vrac", comptee une seule fois par code, a la date de son premier remplissage
  vracKg: number;
};

type LigneFichier = [string, number | null, string, string, number, number, number];

export type HistoriqueProduction = {
  lignes: LigneHistorique[];
  erreur: string | null;
  // Vrai seulement quand le fichier a ete lu : sans lui, les saisies de l'ERP restent comptees
  remplaceErp: boolean;
};

export const SANS_HISTORIQUE: HistoriqueProduction = { lignes: [], erreur: null, remplaceErp: false };

// Cette saisie de l'ERP (Fabrication ou Conditionnement) est-elle remplacee par le fichier Excel ?
export function remplaceeParExcel(historique: HistoriqueProduction, dateJour: string): boolean {
  return historique.remplaceErp && dateJour >= DEBUT_REMPLACE_ERP && dateJour <= FIN_HISTORIQUE;
}

// Lignes de l'historique comprises dans la periode (le fichier n'est lu que si la periode touche ces mois)
export async function lireHistoriqueProduction(dateDebut: string, dateFin: string): Promise<HistoriqueProduction> {
  if (dateDebut > FIN_HISTORIQUE || dateFin < DEBUT_HISTORIQUE) return SANS_HISTORIQUE;
  try {
    const { data, error } = await supabaseServer.storage.from(BUCKET_HISTORIQUE).download(FICHIER_HISTORIQUE);
    if (error || !data) throw new Error(error?.message || "fichier absent");
    const contenu = JSON.parse(await data.text()) as { lignes: LigneFichier[] };
    const lignes = contenu.lignes
      .filter(([date]) => date >= dateDebut && date <= dateFin)
      .map(([date, articleId, nom, categorie, piecesParCarton, cartons, vracKg]) => ({
        date,
        articleId,
        nom,
        categorie,
        piecesParCarton,
        cartons,
        vracKg,
      }));
    return { lignes, erreur: null, remplaceErp: true };
  } catch (e) {
    return { lignes: [], erreur: e instanceof Error ? e.message : "erreur inconnue", remplaceErp: false };
  }
}
