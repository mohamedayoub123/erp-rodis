"use server";

// Salle de pesage / de conditionnement : le Besoin d'un code et sa validation.

import { type LotDisponible, fetchLotsDisponiblesPourBesoin } from "./lots-besoin";
import { supabaseServer } from "@/lib/supabase-server";
import { getCurrentStockUser, getDashboardProductionUser, isAdminUser } from "@/lib/stock-auth";
import type { CodeTermineStage } from "./dashboard/dashboard-data";
import { redirect } from "next/navigation";
import { markCodeTermine } from "./code-termine";

// Utilise par la page "Besoin" quand l'utilisateur choisit/change un
// article MP sur une ligne (ligne auto-calculee depuis la recette ou
// ligne ajoutee a la main) - renvoie l'unite, le disponible reel (stock -
// deja reserve ailleurs, meme calcul que le chargement initial de la
// page) et les lots existants au Depot B pour peupler le select.
export async function fetchBesoinArticleInfoAction(articleMpId: number, depotId: number) {
  if (!articleMpId || !depotId) {
    return { unite: "-", disponible: 0, lots: [] as LotDisponible[] };
  }

  const [{ data: articleData }, lots] = await Promise.all([
    supabaseServer.from("articles_matiere_premiere").select("unite").eq("id", articleMpId).maybeSingle(),
    fetchLotsDisponiblesPourBesoin(articleMpId, depotId),
  ]);

  return {
    unite: (articleData as { unite: string | null } | null)?.unite ?? "-",
    disponible: lots.reduce((sum, l) => sum + l.solde, 0),
    lots,
  };
}

// Utilise depuis la page "Besoin" (Salle de pesage/conditionnement,
// accessible depuis le Dashboard) - suivi INDEPENDANT de Fabrication/
// Conditionnement (stage "pesage"/"salle_conditionnement", jamais "vrac"/
// "carton" - sinon Valider ici faisait aussi disparaitre la ligne des
// colonnes Fabrication/Conditionnement, qui partagent leur propre suivi
// via Fin programme). Reserve aussi chaque MP besoin (article_mp_id[]/
// besoin[] - meme convention getAll() indexee que partout ailleurs) dans
// Depot B, pour qu'un AUTRE batch ayant besoin de la meme MP ne la voit
// plus comme disponible, meme si le stock reel n'a pas encore bouge.
// Redirige vers le Dashboard apres coup pour que la ligne validee
// disparaisse immediatement.
export async function validerBatchAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();
  const besoinStage = String(formData.get("stage") || "") === "carton" ? "carton" : "vrac";
  const storedStage: CodeTermineStage = besoinStage === "carton" ? "salle_conditionnement" : "pesage";

  // Admin, ou case "Salle de pesage" / "Salle de conditionnement" cochee dans Admin > permissions de l'utilisateur
  const droitsDashboard = await getDashboardProductionUser(currentUser);
  if (!isAdminUser(currentUser) && !(besoinStage === "carton" ? droitsDashboard.salleConditionnement : droitsDashboard.sallePesage)) {
    throw new Error("Cet utilisateur ne peut pas valider dans cette salle.");
  }

  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const code = String(formData.get("code") || "").trim();
  const qt = String(formData.get("qt") || "");
  const numeroLot = String(formData.get("numero_lot") || "").trim();

  // Ce numero de lot alimente ensuite lots_stock.numero_lot (NOT NULL) au
  // credit Fabrication et a la consommation Conditionnement - le laisser
  // vide ici faisait planter ces sauvegardes bien plus tard avec une
  // erreur Postgres illisible au lieu d'etre bloque des la validation.
  if (!numeroLot) {
    redirect(
      `/production/suivi/dashboard/besoin/${ligneId}?code=${encodeURIComponent(code)}&stage=${besoinStage}&qt=${encodeURIComponent(qt)}&erreur=${encodeURIComponent(
        "Le numero de lot est obligatoire pour valider."
      )}`
    );
  }

  const articleMpIds = formData.getAll("article_mp_id");
  const besoins = formData.getAll("besoin");
  const numeroLotsMp = formData.getAll("numero_lot_mp");
  const reservations = articleMpIds
    .map((raw, index) => ({
      articleMpId: Number(raw || "0"),
      quantite: Number(String(besoins[index] || "0").replace(",", ".")),
      numeroLot: String(numeroLotsMp[index] || "").trim(),
    }))
    .filter((r) => r.articleMpId > 0 && r.quantite > 0);

  // Chaque MP reservee doit avoir SON PROPRE numero de lot, distinct du
  // numero de lot du produit fini (code/batch) saisi plus haut - sinon
  // consommerReservationMp (Fabrication/Conditionnement) enregistrait a
  // tort la meme sortie de stock MP pour toutes les MP d'un code, alors
  // qu'elles proviennent chacune d'un lot physique different.
  if (reservations.some((r) => !r.numeroLot)) {
    redirect(
      `/production/suivi/dashboard/besoin/${ligneId}?code=${encodeURIComponent(code)}&stage=${besoinStage}&qt=${encodeURIComponent(qt)}&erreur=${encodeURIComponent(
        "Le numero de lot est obligatoire pour chaque matiere premiere."
      )}`
    );
  }

  let depotBId: number | null = null;

  if (reservations.length > 0) {
    const { data: depotBData } = await supabaseServer
      .from("depots")
      .select("id")
      .ilike("nom", "Depot B")
      .maybeSingle();
    depotBId = (depotBData as { id: number } | null)?.id ?? null;

    // Recalcule le meme disponible PAR LOT que la page Besoin affiche deja
    // (voir fetchLotsDisponiblesPourBesoin) - jamais confiance aux champs
    // caches du formulaire seuls, sinon la validation reste possible meme
    // si le stock a bouge entre l'affichage et le clic. La verification
    // porte sur le LOT precis choisi, jamais sur le total de l'article :
    // un besoin de 200kg couvert par 2 lots de 100kg doit forcement se
    // traduire par 2 lignes de reservation (voir Dispatch auto cote
    // client), jamais une seule ligne de 200kg sur un lot qui n'en a que
    // 100 (bug confirme, cas reel LANETTE SX). Bloque AVANT tout ecriture
    // (markCodeTermine inclus) des qu'un seul lot est en rupture.
    if (depotBId) {
      // Cumule d'abord la demande par (article, lot) - plusieurs lignes du
      // MEME formulaire (Dispatch auto ou ajout manuel) peuvent viser le
      // meme lot, la verification doit porter sur leur somme.
      const demandeParLot = new Map<string, number>();
      for (const r of reservations) {
        const key = `${r.articleMpId}|${r.numeroLot}`;
        demandeParLot.set(key, (demandeParLot.get(key) ?? 0) + r.quantite);
      }

      const articleMpIdsUniques = [...new Set(reservations.map((r) => r.articleMpId))];
      const disponibleParLotParArticle = new Map<number, Map<string, number>>();
      for (const articleMpId of articleMpIdsUniques) {
        const lots = await fetchLotsDisponiblesPourBesoin(articleMpId, depotBId);
        disponibleParLotParArticle.set(articleMpId, new Map(lots.map((l) => [l.numeroLot, l.solde])));
      }

      for (const r of reservations) {
        const key = `${r.articleMpId}|${r.numeroLot}`;
        const demandeTotale = demandeParLot.get(key) ?? 0;
        const disponible = disponibleParLotParArticle.get(r.articleMpId)?.get(r.numeroLot) ?? 0;

        if (demandeTotale > disponible + 1e-6) {
          redirect(
            `/production/suivi/dashboard/besoin/${ligneId}?code=${encodeURIComponent(code)}&stage=${besoinStage}&qt=${encodeURIComponent(qt)}&erreur=${encodeURIComponent(
              `Stock Depot B insuffisant sur le lot "${r.numeroLot}" - utilise Dispatch auto pour repartir sur plusieurs lots.`
            )}`
          );
        }
      }
    }
  }

  const codeTermineId = await markCodeTermine(formData, storedStage);

  if (reservations.length > 0 && depotBId) {
    // Salle de pesage : une fois pesee, la MP est physiquement sortie de
    // l'entrepot tout de suite (emmenee vers la cuve) - pas seulement
    // "reservee" jusqu'a un eventuel Fin Programme plus tard, qui peut ne
    // jamais arriver. quantite est donc ecrite a 0 des l'insertion (deja
    // sortie reellement, voir l'insert lots_stock_matiere_premiere
    // ci-dessous) ; quantite_initiale garde la trace de ce qui a ete pese.
    // Salle de conditionnement reste purement une reservation ici (voir
    // consommerRemainingMpReserve/releaseRemainingMpReserve a Fin
    // Programme) : la MP n'est physiquement consommee que si elle sert
    // vraiment, sinon elle redevient disponible.
    const quantiteReservee = storedStage === "pesage" ? 0 : undefined;

    const { error: reserveError } = await supabaseServer.from("production_mp_reserve").insert(
      reservations.map((r) => ({
        production_code_termine_id: codeTermineId,
        article_mp_id: r.articleMpId,
        depot_id: depotBId,
        quantite: quantiteReservee ?? r.quantite,
        quantite_initiale: r.quantite,
        numero_lot: r.numeroLot,
      }))
    );
    if (reserveError) {
      throw new Error(reserveError.message);
    }

    if (storedStage === "pesage") {
      const dateJour = new Date().toISOString().slice(0, 10);
      const { error: sortieError } = await supabaseServer.from("lots_stock_matiere_premiere").insert(
        reservations.map((r) => ({
          article_id: r.articleMpId,
          numero_lot: r.numeroLot,
          qte_entree: 0,
          qte_sortie: r.quantite,
          depot_id: depotBId,
          date_jour: dateJour,
          utilisateur: currentUser,
          note: "Consommation production (pesage)",
        }))
      );
      if (sortieError) {
        throw new Error(sortieError.message);
      }
    }
  }

  redirect("/production/suivi/dashboard");
}
