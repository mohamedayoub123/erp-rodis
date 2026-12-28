"use server";

// Modifier un dossier Import : evenement, prix d'un lot, statut, mode de transport.

import { requireEditAccess, revalidateCommandeMpPages } from "./droits";
import { resolveDevise } from "@/lib/devise-options";
import { supabaseServer } from "@/lib/supabase-server";
import {
  supprimerEcriturePourSource,
  resoudreOuCreerFournisseur,
  creerEcriture,
  COMPTE_ACHAT_MP,
  COMPTE_FOURNISSEURS,
  COMPTE_STOCK_MP,
  COMPTE_VARIATION_STOCK_MP,
} from "@/lib/comptabilite";
import { getCurrentStockUser, canWritePageUser } from "@/lib/stock-auth";
import { convertirEnFcfa } from "@/lib/prix-devise";
import { recalculerEcrituresDependantes } from "@/lib/ecriture-recompute";
import { type PaireDossier, suivreDossierApresChangement } from "./suivre-dossier";
import { parseOptionalText } from "@/lib/lire-formulaire";
import { recalculerEcritureAchatMp } from "./ecriture-achat";
import { logAudit } from "@/lib/audit-log";
import { redirect } from "next/navigation";
import { encodeDossierId } from "./dossier-id";
import { MODES_TRANSPORT, STATUT_DOSSIER_MP_OPTIONS } from "./constants";

// Corrige/remplit le prix d'un lot deja receptionne (page "Prix des lots
// MP") - les lots receptionnes avant l'ajout du prix, ou receptionnes sans,
// n'ont sinon aucune autre facon de le renseigner apres coup.
export async function updateLotPrixAction(formData: FormData) {
  await requireEditAccess();

  const lotId = Number(String(formData.get("lot_id") || "0"));
  if (!lotId) {
    throw new Error("Lot invalide.");
  }

  const prixUnitaireRaw = String(formData.get("prix_unitaire") || "").trim().replace(",", ".");
  const prixUnitaire = prixUnitaireRaw ? Number(prixUnitaireRaw) : null;
  const devise = resolveDevise(String(formData.get("devise") || ""));
  const tauxChangeRaw = String(formData.get("taux_change") || "").trim().replace(",", ".");
  const tauxChange = tauxChangeRaw ? Number(tauxChangeRaw) : null;

  if (prixUnitaireRaw && (prixUnitaire === null || Number.isNaN(prixUnitaire) || prixUnitaire < 0)) {
    throw new Error("Prix unitaire invalide.");
  }

  if (prixUnitaire !== null && devise !== "FCFA" && (tauxChange === null || Number.isNaN(tauxChange) || tauxChange <= 0)) {
    throw new Error("Taux de change invalide.");
  }

  const { error } = await supabaseServer
    .from("lots_stock_matiere_premiere")
    .update({
      prix_unitaire: prixUnitaire,
      devise,
      taux_change: devise !== "FCFA" ? tauxChange : null,
    })
    .eq("id", lotId);

  if (error) {
    throw new Error(error.message);
  }

  // Recalcule les 2 ecritures Achat/Stock MP de ce lot avec le prix
  // corrige - jamais laissees figees sur l'ancien prix. Efface d'abord
  // (que le nouveau prix soit connu ou non - un prix remis a vide/0 ne
  // doit plus laisser d'ecriture derriere lui, jamais un montant devine).
  // Try/catch qui n'interrompt jamais la correction de prix elle-meme.
  try {
    await supprimerEcriturePourSource("mp_achat", String(lotId));
    await supprimerEcriturePourSource("mp_stock_entree", String(lotId));

    const { data: lotData } = await supabaseServer
      .from("lots_stock_matiere_premiere")
      .select("article_id, qte_entree, fournisseur, date_reception, numero_lot")
      .eq("id", lotId)
      .maybeSingle();
    const lot = lotData as {
      article_id: number;
      qte_entree: number;
      fournisseur: string | null;
      date_reception: string | null;
      numero_lot: string;
    } | null;

    if (lot) {
      const currentUser = await getCurrentStockUser();

      if (prixUnitaire !== null && prixUnitaire > 0) {
        const prixUnitaireFcfa = convertirEnFcfa(prixUnitaire, devise, tauxChange);
        const montant = prixUnitaireFcfa !== null ? prixUnitaireFcfa * Number(lot.qte_entree) : null;

        if (montant !== null && montant > 0) {
          await resoudreOuCreerFournisseur(lot.fournisseur || "");
          const libelleFournisseur = lot.fournisseur || "Fournisseur non precise";
          const dateEcriture = lot.date_reception || new Date().toISOString().slice(0, 10);

          await creerEcriture({
            dateEcriture,
            pieceReference: lot.numero_lot,
            libelle: `Achat MP - ${lot.numero_lot} - ${libelleFournisseur}`,
            sourceType: "mp_achat",
            sourceId: String(lotId),
            createdBy: currentUser,
            lignes: [
              { compteCode: COMPTE_ACHAT_MP, debit: montant, credit: 0 },
              { compteCode: COMPTE_FOURNISSEURS, debit: 0, credit: montant },
            ],
          });

          await creerEcriture({
            dateEcriture,
            pieceReference: lot.numero_lot,
            libelle: `Entree stock MP - ${lot.numero_lot}`,
            sourceType: "mp_stock_entree",
            sourceId: String(lotId),
            createdBy: currentUser,
            lignes: [
              { compteCode: COMPTE_STOCK_MP, debit: montant, credit: 0 },
              { compteCode: COMPTE_VARIATION_STOCK_MP, debit: 0, credit: montant },
            ],
          });
        }
      }

      // Recalcule en cascade tout ce qui a deja ete chiffre en utilisant ce
      // lot (Fabrication, Entree production, Cout de vente) - sans ca, une
      // correction de prix ne se voyait que sur les 2 ecritures directes
      // ci-dessus, jamais sur ce qui avait deja consomme ce lot (demande
      // explicite de l'utilisateur).
      if (lot.numero_lot) {
        await recalculerEcrituresDependantes(lot.article_id, lot.numero_lot, currentUser);
      }
    }
  } catch (comptaError) {
    console.error("Ecriture comptable correction prix lot echouee:", comptaError);
  }

  revalidateCommandeMpPages();
}

// Corrige la DATE et/ou le DOSSIER 4D/ERP d'un evenement d'import - meme quand sa reception est DEJA ENTREE EN STOCK (avant, un
// evenement receptionne etait ignore en silence : "Enregistrer" ne changeait rien). La quantite ne se corrige pas ici (supprimer puis
// refaire la reception). Pour une reception deja en stock, le lot est corrige avec : numero de dossier, et date (date_jour et
// date_reception portent la meme date, comme a la creation) ; l'ecriture d'achat est refaite a la nouvelle date, et le statut du
// dossier suit (voir suivreDossierApresChangement). Un champ absent du formulaire n'est jamais modifie ; une date vide est ignoree.
// "retour_dossier" (formulaire du detail d'un dossier) : si le dossier de cette page n'a plus aucun import apres le changement,
// on ouvre le nouveau dossier au lieu d'une page introuvable.
export async function updateImportEvenementAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();
  const [peutModifierImport, peutModifierBc] = await Promise.all([
    canWritePageUser(currentUser, "commandeMp"),
    canWritePageUser(currentUser, "commandeBcMp"),
  ]);

  if (!peutModifierImport && !peutModifierBc) {
    throw new Error("Cet utilisateur ne peut pas modifier les imports.");
  }

  const importId = Number(String(formData.get("import_id") || "0"));

  if (!importId) {
    throw new Error("Evenement d'import invalide.");
  }

  const { data: evenementRow, error: evenementError } = await supabaseServer
    .from("bons_commande_mp_imports")
    .select("id, lot_stock_id, n_doss_4d_import, n_doss_erp_import, date_import, numero_lot")
    .eq("id", importId)
    .maybeSingle();

  if (evenementError || !evenementRow) {
    throw new Error("Import introuvable.");
  }

  const evenement = evenementRow as {
    lot_stock_id: number | null;
    n_doss_4d_import: string | null;
    n_doss_erp_import: string | null;
    date_import: string | null;
    numero_lot: string | null;
  };
  const lotId = evenement.lot_stock_id;

  if (lotId !== null && !peutModifierImport) {
    throw new Error(
      "Cet import est deja entre en stock : seul un utilisateur qui peut modifier les imports peut corriger sa date ou son dossier."
    );
  }

  const ancien: PaireDossier = { n4d: evenement.n_doss_4d_import, nErp: evenement.n_doss_erp_import };
  const nouveau: PaireDossier = {
    n4d: formData.has("n_doss_4d_import") ? parseOptionalText(formData, "n_doss_4d_import") : ancien.n4d,
    nErp: formData.has("n_doss_erp_import") ? parseOptionalText(formData, "n_doss_erp_import") : ancien.nErp,
  };
  const nouvelleDate = parseOptionalText(formData, "date_import");

  if (nouvelleDate && !/^\d{4}-\d{2}-\d{2}$/.test(nouvelleDate)) {
    throw new Error("Date invalide.");
  }

  const dossierChange = nouveau.n4d !== ancien.n4d || nouveau.nErp !== ancien.nErp;
  const dateChange = Boolean(nouvelleDate) && nouvelleDate !== (evenement.date_import || "").slice(0, 10);

  if (!dossierChange && !dateChange) {
    revalidateCommandeMpPages();
    return;
  }

  type LotAvant = {
    numero_lot: string | null;
    n_doss_4d: string | null;
    n_doss_erp: string | null;
    date_jour: string | null;
    date_reception: string | null;
  };
  let lotAvant: LotAvant | null = null;

  // Stock d'abord : si le lot ne peut pas etre corrige, rien d'autre n'est touche.
  if (lotId !== null) {
    const { data: lotData } = await supabaseServer
      .from("lots_stock_matiere_premiere")
      .select("numero_lot, n_doss_4d, n_doss_erp, date_jour, date_reception")
      .eq("id", lotId)
      .maybeSingle();
    lotAvant = (lotData as LotAvant | null) ?? null;

    if (lotAvant) {
      const miseAJourLot: Record<string, unknown> = {};
      if (dossierChange) {
        miseAJourLot.n_doss_4d = nouveau.n4d;
        miseAJourLot.n_doss_erp = nouveau.nErp;
      }
      if (dateChange) {
        miseAJourLot.date_jour = nouvelleDate;
        miseAJourLot.date_reception = nouvelleDate;
      }

      const { error: lotError } = await supabaseServer
        .from("lots_stock_matiere_premiere")
        .update(miseAJourLot)
        .eq("id", lotId);

      if (lotError) {
        throw new Error(lotError.message);
      }
    }
  }

  const miseAJourImport: Record<string, unknown> = {};
  if (dossierChange) {
    miseAJourImport.n_doss_4d_import = nouveau.n4d;
    miseAJourImport.n_doss_erp_import = nouveau.nErp;
  }
  if (dateChange) {
    miseAJourImport.date_import = nouvelleDate;
  }

  const { error: importError } = await supabaseServer
    .from("bons_commande_mp_imports")
    .update(miseAJourImport)
    .eq("id", importId);

  if (importError) {
    // Le stock a deja ete corrige : on le remet comme avant pour ne pas laisser lot et import avec des valeurs differentes.
    if (lotId !== null && lotAvant) {
      await supabaseServer
        .from("lots_stock_matiere_premiere")
        .update({
          n_doss_4d: lotAvant.n_doss_4d,
          n_doss_erp: lotAvant.n_doss_erp,
          date_jour: lotAvant.date_jour,
          date_reception: lotAvant.date_reception,
        })
        .eq("id", lotId);
    }
    throw new Error(importError.message);
  }

  // Il reste des imports sur l'ancien dossier ? (apres la mise a jour ci-dessus)
  let ancienVide = false;
  if (dossierChange) {
    let resteQuery = supabaseServer.from("bons_commande_mp_imports").select("id", { count: "exact", head: true });
    resteQuery = ancien.n4d ? resteQuery.eq("n_doss_4d_import", ancien.n4d) : resteQuery.is("n_doss_4d_import", null);
    resteQuery = ancien.nErp ? resteQuery.eq("n_doss_erp_import", ancien.nErp) : resteQuery.is("n_doss_erp_import", null);
    const { count } = await resteQuery;
    ancienVide = (count ?? 0) === 0;
  }

  if (lotId !== null) {
    if (dossierChange) {
      try {
        await suivreDossierApresChangement(ancien, nouveau, ancienVide);
      } catch (suiviError) {
        // Le stock et l'import sont deja corriges : ne jamais faire echouer l'action pour le seul statut du dossier.
        console.error("Mise a jour du statut du dossier apres correction echouee:", suiviError);
      }
    }

    if (dateChange) {
      // Meme precaution qu'a la reception : la comptabilite ne doit jamais bloquer la correction du stock.
      try {
        await recalculerEcritureAchatMp(lotId, currentUser);
      } catch (comptaError) {
        console.error("Ecriture comptable apres correction de date echouee:", comptaError);
      }
    }

    const cible = lotAvant?.numero_lot || evenement.numero_lot || `import #${importId}`;
    await logAudit({
      utilisateur: currentUser,
      module: "StockMP",
      action: "modification",
      cible,
      resume: `Reception MP ${cible} corrigee (${[dateChange ? "date" : null, dossierChange ? "dossier" : null]
        .filter(Boolean)
        .join(" + ")})`,
      avant: {
        date_reception: lotAvant?.date_reception ?? evenement.date_import,
        n_doss_4d: ancien.n4d,
        n_doss_erp: ancien.nErp,
      },
      apres: {
        date_reception: dateChange ? nouvelleDate : (lotAvant?.date_reception ?? evenement.date_import),
        n_doss_4d: nouveau.n4d,
        n_doss_erp: nouveau.nErp,
      },
    });
  }

  revalidateCommandeMpPages();

  if (formData.get("retour_dossier") && dossierChange && ancienVide) {
    redirect(`/stock/matiere-premiere/commande/${encodeDossierId(nouveau.n4d, nouveau.nErp)}`);
  }
}

// Statut de suivi manuel d'un dossier Import (Fabrication -> Import ->
// Receptionne au port -> Receptionne Rodis) + date prevue de reception
// (saisie manuelle). Un dossier n'a pas de table propre - identifie par la
// paire (n_doss_4d, n_doss_erp), comme partout ailleurs dans cette
// fonctionnalite.
export async function updateDossierMpStatutAction(formData: FormData) {
  await requireEditAccess();

  const nDoss4d = parseOptionalText(formData, "n_doss_4d");
  const nDossErp = parseOptionalText(formData, "n_doss_erp");
  const statut = String(formData.get("statut") || "").trim();
  const datePrevueReception = parseOptionalText(formData, "date_prevue_reception");

  if (!(STATUT_DOSSIER_MP_OPTIONS as readonly string[]).includes(statut)) {
    throw new Error("Statut invalide.");
  }

  let query = supabaseServer.from("dossiers_import_mp_statut").select("id, statut");
  query = nDoss4d ? query.eq("n_doss_4d", nDoss4d) : query.is("n_doss_4d", null);
  query = nDossErp ? query.eq("n_doss_erp", nDossErp) : query.is("n_doss_erp", null);
  const { data: existing } = await query.maybeSingle();

  if (existing) {
    // "Receptionne Rodis" est le statut final, mis automatiquement par la
    // Reception - plus modifiable a la main ensuite (sur demande
    // explicite), mais UNIQUEMENT le statut lui-meme : la date prevue
    // reste une info administrative modifiable a tout moment (un dossier
    // verrouille avant d'avoir eu sa date saisie doit pouvoir etre
    // corrige, pas rester bloque a "-" pour toujours).
    const receptionneRodis = STATUT_DOSSIER_MP_OPTIONS[STATUT_DOSSIER_MP_OPTIONS.length - 1];
    if ((existing as { statut: string }).statut === receptionneRodis && statut !== receptionneRodis) {
      throw new Error("Ce dossier est deja receptionne chez Rodis - le statut ne peut plus etre modifie.");
    }

    const { error } = await supabaseServer
      .from("dossiers_import_mp_statut")
      .update({ statut, date_prevue_reception: datePrevueReception, updated_at: new Date().toISOString() })
      .eq("id", (existing as { id: number }).id);

    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabaseServer
      .from("dossiers_import_mp_statut")
      .insert([{ n_doss_4d: nDoss4d, n_doss_erp: nDossErp, statut, date_prevue_reception: datePrevueReception }]);

    if (error) throw new Error(error.message);
  }

  revalidateCommandeMpPages();
}

// Mode de transport d'un dossier (Conteneur, Camion, Avion, Local). Information administrative : modifiable a tout statut.
// Choix vide = on retire le mode. Un dossier sans ligne de suivi en recoit une, au statut affiche par defaut.
export async function updateDossierMpTransportAction(formData: FormData) {
  await requireEditAccess();

  const nDoss4d = parseOptionalText(formData, "n_doss_4d");
  const nDossErp = parseOptionalText(formData, "n_doss_erp");
  const mode = parseOptionalText(formData, "mode_transport");

  if (!nDoss4d && !nDossErp) throw new Error("Dossier invalide.");
  if (mode && !(MODES_TRANSPORT as readonly string[]).includes(mode)) throw new Error("Mode de transport invalide.");

  let query = supabaseServer.from("dossiers_import_mp_statut").select("id");
  query = nDoss4d ? query.eq("n_doss_4d", nDoss4d) : query.is("n_doss_4d", null);
  query = nDossErp ? query.eq("n_doss_erp", nDossErp) : query.is("n_doss_erp", null);
  const { data: existing, error: lectureError } = await query.maybeSingle();
  if (lectureError) throw new Error(lectureError.message);

  const { error } = existing
    ? await supabaseServer
        .from("dossiers_import_mp_statut")
        .update({ mode_transport: mode, updated_at: new Date().toISOString() })
        .eq("id", (existing as { id: number }).id)
    : await supabaseServer
        .from("dossiers_import_mp_statut")
        .insert([{ n_doss_4d: nDoss4d, n_doss_erp: nDossErp, statut: STATUT_DOSSIER_MP_OPTIONS[0], mode_transport: mode }]);

  if (error) throw new Error(error.message);

  revalidateCommandeMpPages();
}

// ETD (depart prevu) ou ETA (arrivee prevue) d'un dossier : mois + annee saisis a la main, enregistres au 1er du mois.
// Modifiable a tout statut. Mois non choisi = on efface.
export async function updateDossierMpMoisPrevuAction(formData: FormData) {
  await requireEditAccess();

  const nDoss4d = parseOptionalText(formData, "n_doss_4d");
  const nDossErp = parseOptionalText(formData, "n_doss_erp");
  const champ = String(formData.get("champ") || "");
  const mois = Number(String(formData.get("mois") || "0"));
  const annee = Number(String(formData.get("annee") || "0"));

  if (!nDoss4d && !nDossErp) throw new Error("Dossier invalide.");
  if (champ !== "etd" && champ !== "eta") throw new Error("Colonne invalide.");
  if (mois && !(Number.isInteger(mois) && mois >= 1 && mois <= 12 && Number.isInteger(annee) && annee >= 2000 && annee <= 2100)) {
    throw new Error("Mois ou annee invalide.");
  }

  const valeur = mois ? `${annee}-${String(mois).padStart(2, "0")}-01` : null;

  let query = supabaseServer.from("dossiers_import_mp_statut").select("id");
  query = nDoss4d ? query.eq("n_doss_4d", nDoss4d) : query.is("n_doss_4d", null);
  query = nDossErp ? query.eq("n_doss_erp", nDossErp) : query.is("n_doss_erp", null);
  const { data: existing, error: lectureError } = await query.maybeSingle();
  if (lectureError) throw new Error(lectureError.message);

  const { error } = existing
    ? await supabaseServer
        .from("dossiers_import_mp_statut")
        .update({ [champ]: valeur, updated_at: new Date().toISOString() })
        .eq("id", (existing as { id: number }).id)
    : await supabaseServer
        .from("dossiers_import_mp_statut")
        .insert([{ n_doss_4d: nDoss4d, n_doss_erp: nDossErp, statut: STATUT_DOSSIER_MP_OPTIONS[0], [champ]: valeur }]);

  if (error) throw new Error(error.message);

  revalidateCommandeMpPages();
}
