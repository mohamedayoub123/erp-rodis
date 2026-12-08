// L'ecriture comptable d'une vente, creee a partir d'une commande livree.

import { supprimerEcriturePourSource, resoudreOuCreerClient, creerEcriture, COMPTE_CLIENTS, COMPTE_VENTES, COMPTE_VARIATION_STOCK_PF, COMPTE_STOCK_PRODUIT_FINI, enregistrerLotsUtilisesPourEcriture } from "@/lib/comptabilite";
import { supabaseServer } from "@/lib/supabase-server";
import { fetchCoutsParCartonProduitsFinis, type LotUtiliseInfo } from "@/lib/prix-revient";

// Ecritures Vente (Debit Client / Credit Ventes) + Cout de la vente (Debit
// Variation de stock PF / Credit Stock PF) au moment reel de la livraison
// (deliverCommandeAction) - le seul moment ou une commande devient une vraie
// sortie de stock. Quantite livree par article = fifo_resultats.quantite_chargee
// (deja la source de verite du stock reellement sorti par stock_deliver_commande,
// jamais recalculee autrement). 2 ecritures separees et independantes : le
// prix de vente (article.prix_vente ou prix_vente_speciaux si ce client en a
// un) et le cout de revient (fetchCoutsParCartonProduitsFinis) peuvent
// chacun etre connus ou non independamment de l'autre - jamais un montant
// devine, un article sans prix/cout connu est juste exclu de l'ecriture
// correspondante (jamais un total partiel traite comme complet). Try/catch
// qui n'interrompt jamais la livraison elle-meme si la comptabilite echoue.
// Exportee (au-dela du seul usage a la livraison) pour pouvoir etre
// rappelee directement quand le prix d'un lot MP deja utilise ici est
// corrige apres coup (voir lib/ecriture-recompute.ts) - ne depend d'aucune
// valeur de formulaire, tout vient de fifo_resultats/commandes deja
// enregistres, donc rejouable a l'identique a tout moment.
// Retourne {ok,message} au lieu de seulement logger l'erreur en console -
// avant ce correctif, un echec ici (transitoire : timeout, hoquet reseau...)
// laissait la commande LIVREE sans aucune ecriture Vente, invisible pour
// l'utilisateur (decouvert seulement en comparant 2 camions dont un seul
// avait un montant). L'appelant (deliverCommandeAction) affiche ce message
// comme avertissement APRES la livraison - jamais bloquant, le stock est
// deja sorti et ne doit pas etre remis en cause pour un probleme comptable.
// options.recalculerCoutVente (true par defaut) controle si le "Cout de
// vente" (commande_cout_vente, FEFO+recette - la partie VRAIMENT couteuse de
// cette fonction) est recalcule. A la livraison/auto-guerison, il faut les
// 2 (rien n'existe encore). Quand seul le prix de VENTE a change
// (recalculerEcrituresVentePourArticle), le cout de vente est totalement
// independant du prix de vente - le recalculer a chaque changement de prix
// rendait un simple changement de prix lent de plusieurs dizaines de
// secondes des qu'un article touchait beaucoup de commandes livrees, pour
// un montant qui n'avait de toute facon aucune raison de changer.
export async function creerEcritureVente(
  commandeId: number,
  currentUser: string | null,
  options?: { recalculerCoutVente?: boolean }
): Promise<{ ok: boolean; message?: string }> {
  const recalculerCoutVente = options?.recalculerCoutVente ?? true;
  try {
    const sourceIdVente = `${commandeId}`;
    await supprimerEcriturePourSource("commande_vente", sourceIdVente);
    if (recalculerCoutVente) {
      await supprimerEcriturePourSource("commande_cout_vente", sourceIdVente);
    }

    const { data: commande } = await supabaseServer
      .from("commandes")
      .select("client, numero_proforma")
      .eq("id", commandeId)
      .maybeSingle();
    if (!commande) return { ok: true };

    const { data: fifoRows } = await supabaseServer
      .from("fifo_resultats")
      .select("article_id, quantite_chargee")
      .eq("commande_id", commandeId);

    const quantiteParArticle = new Map<number, number>();
    for (const row of (fifoRows ?? []) as { article_id: number | null; quantite_chargee: number }[]) {
      if (!row.article_id) continue;
      quantiteParArticle.set(
        row.article_id,
        (quantiteParArticle.get(row.article_id) ?? 0) + Number(row.quantite_chargee ?? 0)
      );
    }
    if (quantiteParArticle.size === 0) return { ok: true };

    const articleIds = [...quantiteParArticle.keys()];
    const clientId = await resoudreOuCreerClient(commande.client || "");

    const [{ data: articlesData }, { data: speciauxData }, coutsParArticle] = await Promise.all([
      supabaseServer.from("articles").select("id, prix_vente").in("id", articleIds),
      clientId
        ? supabaseServer.from("prix_vente_speciaux").select("article_id, prix").eq("client_id", clientId).in("article_id", articleIds)
        : Promise.resolve({ data: [] as { article_id: number; prix: number }[] }),
      recalculerCoutVente
        ? fetchCoutsParCartonProduitsFinis(articleIds, quantiteParArticle)
        : Promise.resolve(new Map<number, { coutParCarton: number | null; lotsUtilises: LotUtiliseInfo[] }>()),
    ]);

    const prixStandardByArticle = new Map(
      ((articlesData ?? []) as { id: number; prix_vente: number | null }[]).map((a) => [a.id, a.prix_vente])
    );
    const prixSpecialByArticle = new Map(
      ((speciauxData ?? []) as { article_id: number; prix: number }[]).map((s) => [s.article_id, s.prix])
    );

    // Date de la LIVRAISON (aujourd'hui), pas la date de creation de la
    // commande (date_commande) - la vente comptable a lieu au moment reel ou
    // le stock sort, pas au moment ou la commande a ete passee.
    const dateEcriture = new Date().toISOString().slice(0, 10);

    let montantVente = 0;
    for (const [articleId, quantite] of quantiteParArticle) {
      const prix = prixSpecialByArticle.get(articleId) ?? prixStandardByArticle.get(articleId) ?? null;
      if (prix === null || prix <= 0) continue;
      montantVente += prix * quantite;
    }

    if (montantVente > 0 && clientId) {
      await creerEcriture({
        dateEcriture,
        pieceReference: commande.numero_proforma || null,
        libelle: `Vente - ${commande.numero_proforma || `#${commandeId}`} - ${commande.client || ""}`,
        sourceType: "commande_vente",
        sourceId: sourceIdVente,
        createdBy: currentUser,
        lignes: [
          { compteCode: COMPTE_CLIENTS, debit: montantVente, credit: 0 },
          { compteCode: COMPTE_VENTES, debit: 0, credit: montantVente },
        ],
      });
    }

    if (recalculerCoutVente) {
      let montantCout = 0;
      const lotsUtilisesCout: LotUtiliseInfo[] = [];
      for (const [articleId, quantite] of quantiteParArticle) {
        const coutInfo = coutsParArticle.get(articleId);
        if (!coutInfo || coutInfo.coutParCarton === null) continue;
        montantCout += coutInfo.coutParCarton * quantite;
        lotsUtilisesCout.push(...coutInfo.lotsUtilises);
      }

      if (montantCout > 0) {
        const ecritureId = await creerEcriture({
          dateEcriture,
          pieceReference: commande.numero_proforma || null,
          libelle: `Cout de vente - ${commande.numero_proforma || `#${commandeId}`}`,
          sourceType: "commande_cout_vente",
          sourceId: sourceIdVente,
          createdBy: currentUser,
          lignes: [
            { compteCode: COMPTE_VARIATION_STOCK_PF, debit: montantCout, credit: 0 },
            { compteCode: COMPTE_STOCK_PRODUIT_FINI, debit: 0, credit: montantCout },
          ],
        });
        await enregistrerLotsUtilisesPourEcriture(ecritureId, lotsUtilisesCout);
      }
    }

    return { ok: true };
  } catch (comptaError) {
    console.error("Ecriture comptable vente echouee:", comptaError);
    return {
      ok: false,
      message:
        comptaError instanceof Error
          ? comptaError.message
          : "Erreur inconnue pendant la creation de l'ecriture de vente.",
    };
  }
}
