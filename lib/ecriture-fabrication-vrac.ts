// L'ecriture comptable d'une fabrication de vrac.

import {
  supprimerEcriturePourSource,
  creerEcriture,
  COMPTE_EN_COURS_PRODUCTION,
  COMPTE_STOCK_MP,
  enregistrerLotsUtilisesPourEcriture,
} from "@/lib/comptabilite";
import { supabaseServer } from "@/lib/supabase-server";
import { resolveVracArticleId } from "@/lib/vrac-article";
import { fetchCoutReelDepuisReservation, fetchCoutVracParKg } from "@/lib/prix-revient";

// Recalcule (efface + recree si un cout est trouve) l'ecriture comptable
// "fabrication_vrac" d'un code precis, a partir de l'etat ACTUELLEMENT
// enregistre (production_rapports.vrac_fabrique) - jamais depuis des
// valeurs de formulaire, pour pouvoir etre rappelee hors d'un Enregistrer
// (voir lib/ecriture-recompute.ts, quand le prix d'un lot MP deja utilise
// ici est corrige apres coup). Exportee pour ca ; appelee aussi directement
// par saveFabricationRapportAction juste apres avoir enregistre le rapport.
export async function recalculerEcritureFabricationVrac(
  ligneId: number,
  code: string,
  currentUser: string | null,
  options?: { requireTrace?: boolean }
): Promise<void> {
  const sourceId = `${ligneId}-${code}`;
  await supprimerEcriturePourSource("fabrication_vrac", sourceId);

  const { data: rapportData } = await supabaseServer
    .from("production_rapports")
    .select("vrac_fabrique, date_fabrication_conditionnement")
    .eq("programme_ligne_id", ligneId)
    .eq("code", code)
    .maybeSingle();
  const rapport = rapportData as
    | { vrac_fabrique: number | null; date_fabrication_conditionnement: string | null }
    | null;
  const vracFabrique = rapport?.vrac_fabrique ?? null;
  if (!vracFabrique || vracFabrique <= 0) return;

  const { data: ligneData } = await supabaseServer
    .from("programme_lignes")
    .select("article_id")
    .eq("id", ligneId)
    .maybeSingle();
  const articleId = (ligneData as { article_id: number | null } | null)?.article_id ?? null;
  const vracArticleId = articleId ? await resolveVracArticleId(articleId) : null;
  if (!vracArticleId) return;

  // Prefere le cout REEL des lots effectivement reserves/consommes pour ce
  // (ligneId, code) en salle de pesage (production_mp_reserve garde la trace
  // exacte, meme si ces lots sont aujourd'hui epuises) - ne se rabat sur une
  // estimation FEFO du stock actuel que si aucune reservation n'a jamais
  // existe pour cette production (systeme trop ancien).
  const { data: codeTermineData } = await supabaseServer
    .from("production_code_termine")
    .select("id")
    .eq("programme_ligne_id", ligneId)
    .eq("code", code)
    .eq("stage", "pesage")
    .maybeSingle();
  const codeTermine = codeTermineData as { id: number } | null;
  const coutReel = codeTermine ? await fetchCoutReelDepuisReservation(codeTermine.id) : null;

  let montant: number;
  let lotsAEnregistrer;
  if (coutReel && coutReel.lotsUtilises.length > 0) {
    montant = coutReel.coutFcfa;
    lotsAEnregistrer = coutReel.lotsUtilises;
  } else {
    // Aucune reservation tracee (systeme trop ancien) : le mode strict
    // (utilise par le rattrapage historique) refuse d'inventer un cout
    // approximatif plutot que d'estimer via FEFO sur le stock actuel.
    if (options?.requireTrace) return;
    const coutVrac = await fetchCoutVracParKg(vracArticleId, vracFabrique);
    if (coutVrac.coutParKg === null) return;
    montant = coutVrac.coutTotal;
    lotsAEnregistrer = coutVrac.lotsUtilises;
  }
  if (montant <= 0) return;

  const ecritureId = await creerEcriture({
    dateEcriture: rapport?.date_fabrication_conditionnement || new Date().toISOString().slice(0, 10),
    pieceReference: code,
    libelle: `Fabrication - ${code}`,
    sourceType: "fabrication_vrac",
    sourceId,
    createdBy: currentUser,
    lignes: [
      { compteCode: COMPTE_EN_COURS_PRODUCTION, debit: montant, credit: 0 },
      { compteCode: COMPTE_STOCK_MP, debit: 0, credit: montant },
    ],
  });
  await enregistrerLotsUtilisesPourEcriture(ecritureId, lotsAEnregistrer);
}
