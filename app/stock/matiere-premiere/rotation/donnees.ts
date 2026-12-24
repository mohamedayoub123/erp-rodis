// Rotation du stock matiere premiere : les lectures en base.

import { lireArticlesMp } from "../lectures";
import { fonctionAbsente } from "@/lib/fonction-absente";
import { supabaseServer } from "@/lib/supabase-server";

type ArticleMpRow = {
  id: number;
  nom_article: string;
  categorie: string | null;
  unite: string | null;
  // Gamme de l'article (champ Gamme des Articles Matiere Premiere), distincte de la gamme statistique
  gamme: string | null;
  gamme_statistique: string | null;
  utilisation: string | null;
};

type AgregatMp = {
  article_id: number;
  stock: number;
  stock_avant_12_mois: number;
  consommation_12_mois: number;
  consommation_1_mois: number;
};

export type NiveauRotation = "FORTE" | "MOYENNE" | "FAIBLE" | "DORMANT";

export type RotationRow = {
  article_id: number;
  nom_article: string;
  categorie: string | null;
  gamme: string | null;
  gamme_statistique: string | null;
  unite: string | null;
  // Champ "Utilisation" de l'article (Articles Matiere Premiere) : les produits auxquels il sert, un par element
  utilisations: string[];
  stock_actuel: number;
  stock_avant_12_mois: number;
  stock_moyen: number;
  consommation_12_mois: number;
  consommation_par_mois: number;
  rotation: number | null;
  jours_couverture: number | null;
  niveau: NiveauRotation | null;
};

export const fetchAllArticlesMp = () => lireArticlesMp<ArticleMpRow>("id, nom_article, categorie, unite, gamme, gamme_statistique, utilisation", "id");

// Les 4 sommes par article (stock, stock d'il y a 12 mois, sorties 12 mois,
// sorties 1 mois) sont calculees directement par la base (voir
// scripts/sql/create_rotation_stock_mp_agregats.sql) : avant, la page
// telechargeait les ~62 000 mouvements de matiere premiere, 1000 a la fois,
// pour les additionner ici (~20 s).
//
// Seul le Depot E compte (demande explicite) : la fonction a 3 parametres (add_depot_rotation_stock_mp_agregats.sql) limite les
// 4 sommes aux mouvements de ce depot. Tant que ce SQL n'est pas lance, on retombe sur la version a 2 parametres (tous les
// depots) et la page le signale (depotEPret = false).
const DEPOT_ROTATION = "Depot E";

export async function fetchAgregatsMouvements(debut12MoisIso: string, debut1MoisIso: string) {
  // 2e essai apres une courte pause si la base, tres sollicitee, depasse son
  // delai maximum (la requete suivante passe en general sans probleme).
  async function avecReessai(appel: () => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>) {
    let resultat = await appel();
    if (resultat.error && !fonctionAbsente(resultat.error)) {
      await new Promise((resolve) => setTimeout(resolve, 600));
      resultat = await appel();
    }
    return resultat;
  }

  const { data: depot, error: erreurDepot } = await supabaseServer.from("depots").select("id").eq("nom", DEPOT_ROTATION).maybeSingle();
  if (erreurDepot) return { rows: [] as AgregatMp[], error: erreurDepot, depotEPret: false };
  const depotId = (depot as { id: number } | null)?.id;
  if (!depotId) return { rows: [] as AgregatMp[], error: { message: `Depot "${DEPOT_ROTATION}" introuvable.` }, depotEPret: false };

  const duDepot = await avecReessai(() =>
    supabaseServer.rpc("rotation_stock_mp_agregats", {
      p_debut_12_mois: debut12MoisIso,
      p_debut_1_mois: debut1MoisIso,
      p_depot_id: depotId,
    })
  );
  if (!duDepot.error) return { rows: (duDepot.data as AgregatMp[] | null) ?? [], error: null, depotEPret: true };
  if (!fonctionAbsente(duDepot.error)) return { rows: [] as AgregatMp[], error: duDepot.error, depotEPret: false };

  const tousDepots = await avecReessai(() =>
    supabaseServer.rpc("rotation_stock_mp_agregats", { p_debut_12_mois: debut12MoisIso, p_debut_1_mois: debut1MoisIso })
  );
  return { rows: (tousDepots.data as AgregatMp[] | null) ?? [], error: tousDepots.error, depotEPret: false };
}
