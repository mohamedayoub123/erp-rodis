"use server";

// Corriger ou supprimer un mouvement deja enregistre.

import { getCurrentStockUser, canDeletePageUser } from "@/lib/stock-auth";
import { supabaseServer } from "@/lib/supabase-server";
import { supprimerEcriturePourSource } from "@/lib/comptabilite";
import { logAudit } from "@/lib/audit-log";
import { revalidateMouvementsMpPages, peutSupprimerMouvementMp, peutModifierMouvementMp } from "./droits";
import { deleteMpDetailLineAndRedirectIfEmpty } from "./supprimer-ligne-detail";
import { parseOptionalNumber, parseOptionalText } from "@/lib/lire-formulaire";
import { assertLotBalanceStaysNonNegative } from "./stock-jamais-negatif";

// Supprime tout un mouvement TE/TS matiere premiere (toutes ses lignes).
export async function deleteMouvementMpGroupAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canDeletePageUser(currentUser, "mouvementsMatierePremiere"))) {
    throw new Error("Cet utilisateur ne peut pas supprimer un mouvement.");
  }

  const groupeId = Number(String(formData.get("groupe_id") || "0"));

  if (!groupeId) {
    throw new Error("Mouvement invalide.");
  }

  const { data: lignesAvant } = await supabaseServer
    .from("lots_stock_matiere_premiere")
    .select("id, numero_lot, code_normalise, qte_entree, qte_sortie, article_id")
    .eq("mouvement_groupe_id", groupeId);
  const lignesAvantRows = (lignesAvant ?? []) as {
    id: number;
    numero_lot: string | null;
    code_normalise: string | null;
    qte_entree: number;
    qte_sortie: number;
    article_id: number | null;
  }[];

  const { error } = await supabaseServer.rpc("stock_mp_delete_lot_group", { p_groupe_id: groupeId });

  if (error) {
    throw new Error(error.message);
  }

  // Meme correctif que deleteMpDetailLineAndRedirectIfEmpty - un mouvement
  // groupe peut contenir plusieurs lots, chacun avec sa propre ecriture
  // Achat MP (indexee par son propre id de lot, pas par mouvement_groupe_id).
  for (const ligne of lignesAvantRows) {
    await supprimerEcriturePourSource("mp_achat", String(ligne.id));
    await supprimerEcriturePourSource("mp_stock_entree", String(ligne.id));
  }

  await logAudit({
    utilisateur: currentUser,
    module: "StockMP",
    action: "suppression",
    cible: `#${groupeId}`,
    resume: `Mouvement stock MP #${groupeId} supprime (${lignesAvantRows.length} ligne(s))`,
    avant: { lots: lignesAvantRows },
  });

  revalidateMouvementsMpPages();
}

export async function deleteLotFromEntreeMpDetailAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await peutSupprimerMouvementMp(currentUser, "mouvementsMatierePremiereEntreeDetail"))) {
    throw new Error("Cet utilisateur ne peut pas supprimer une ligne.");
  }

  const lotId = Number(String(formData.get("lot_id") || "0"));

  if (!lotId) {
    throw new Error("Ligne stock matiere premiere invalide.");
  }

  await deleteMpDetailLineAndRedirectIfEmpty(lotId);
}

export async function deleteLotFromSortieMpDetailAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await peutSupprimerMouvementMp(currentUser, "mouvementsMatierePremiereSortieDetail"))) {
    throw new Error("Cet utilisateur ne peut pas supprimer une ligne.");
  }

  const lotId = Number(String(formData.get("lot_id") || "0"));

  if (!lotId) {
    throw new Error("Ligne stock matiere premiere invalide.");
  }

  await deleteMpDetailLineAndRedirectIfEmpty(lotId);
}

export async function updateLotFromEntreeMpDetailAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await peutModifierMouvementMp(currentUser, "mouvementsMatierePremiereEntreeDetail"))) {
    throw new Error("Cet utilisateur ne peut pas modifier une ligne.");
  }

  const lotId = Number(String(formData.get("lot_id") || "0"));
  const quantite = parseOptionalNumber(formData, "quantite");
  const numeroLot = parseOptionalText(formData, "numero_lot");

  if (!lotId || quantite === null || quantite <= 0) {
    throw new Error("Ligne stock matiere premiere invalide.");
  }

  await assertLotBalanceStaysNonNegative(lotId, quantite, 0);

  const { data: avantData } = await supabaseServer
    .from("lots_stock_matiere_premiere")
    .select("article_id, qte_entree, numero_lot, code_normalise, date_jour, date_reception")
    .eq("id", lotId)
    .maybeSingle();
  const avant = avantData as
    | {
        article_id: number | null;
        qte_entree: number;
        numero_lot: string | null;
        code_normalise: string | null;
        date_jour: string | null;
        date_reception: string | null;
      }
    | null;

  // Un numero de lot peut etre partage par PLUSIEURS lignes (une par
  // mouvement entree/sortie du meme lot physique) - renommer seulement
  // cette ligne cassait le regroupement par code (bug reel signale : editer
  // le numero de lot plantait des qu'il y avait d'autres mouvements dessus).
  // Le renommage doit donc s'appliquer a TOUTES les lignes du meme article
  // qui partagent l'ancien numero/code, avant de modifier cette ligne en
  // particulier.
  const ancienCodeKey = (avant?.code_normalise || avant?.numero_lot || "").trim().toUpperCase();
  if (avant?.article_id && ancienCodeKey && numeroLot && numeroLot.toUpperCase() !== ancienCodeKey) {
    const { data: siblingRows, error: siblingError } = await supabaseServer
      .from("lots_stock_matiere_premiere")
      .select("id, numero_lot, code_normalise")
      .eq("article_id", avant.article_id);
    if (siblingError) {
      throw new Error(siblingError.message);
    }
    const siblingIds = (
      (siblingRows ?? []) as { id: number; numero_lot: string | null; code_normalise: string | null }[]
    )
      .filter((row) => (row.code_normalise || row.numero_lot || "").trim().toUpperCase() === ancienCodeKey)
      .map((row) => row.id);

    if (siblingIds.length > 0) {
      const { error: renameError } = await supabaseServer
        .from("lots_stock_matiere_premiere")
        .update({ numero_lot: numeroLot, code_normalise: numeroLot.toUpperCase() })
        .in("id", siblingIds);
      if (renameError) {
        throw new Error(renameError.message);
      }
    }
  }

  // Seuls les champs ENVOYES par le formulaire sont modifies : le formulaire de
  // Stock MP n'affiche qu'une partie des champs (ni emplacement, ni dossiers
  // ERP/4D, ni date de reception) - avant, les champs absents etaient remis a
  // vide a chaque "Enregistrer" depuis cette page. Un champ envoye vide reste
  // un champ que l'utilisateur a vide expres.
  const champTexte = (name: string) => (formData.has(name) ? parseOptionalText(formData, name) : undefined);

  const miseAJour: Record<string, unknown> = {
    qte_entree: quantite,
    numero_lot: numeroLot,
    // code_normalise doit suivre numero_lot (meme convention qu'a la
    // creation, voir createEntreeMpBatchAction).
    code_normalise: numeroLot ? numeroLot.toUpperCase() : null,
  };

  // Date de l'entree : a la creation, date_jour (date affichee et filtree dans
  // Stock MP) et date_reception portent la meme date - on les change donc
  // ensemble, mais seulement si la date a REELLEMENT change (sinon un simple
  // "Enregistrer" ecraserait une date_reception volontairement differente).
  const dateEntree = parseOptionalText(formData, "date_entree");
  const dateReception = champTexte("date_reception");
  const formatDate = /^\d{4}-\d{2}-\d{2}$/;

  if (dateEntree) {
    if (!formatDate.test(dateEntree)) {
      throw new Error("Date d'entree invalide.");
    }
    if (dateEntree !== avant?.date_jour) {
      miseAJour.date_jour = dateEntree;
      miseAJour.date_reception = dateEntree;
    }
  } else if (dateReception !== undefined) {
    if (dateReception !== null && !formatDate.test(dateReception)) {
      throw new Error("Date de reception invalide.");
    }
    miseAJour.date_reception = dateReception;
    if (dateReception && dateReception !== avant?.date_reception) {
      miseAJour.date_jour = dateReception;
    }
  }

  for (const nom of [
    "date_fabrication",
    "date_expiration",
    "fournisseur",
    "emplacement",
    "n_doss_erp",
    "n_doss_4d",
    "note",
  ]) {
    const valeur = champTexte(nom);
    if (valeur !== undefined) miseAJour[nom] = valeur;
  }

  const { error } = await supabaseServer.from("lots_stock_matiere_premiere").update(miseAJour).eq("id", lotId);

  if (error) {
    throw new Error(error.message);
  }

  await logAudit({
    utilisateur: currentUser,
    module: "StockMP",
    action: "modification",
    cible: numeroLot || `#${lotId}`,
    resume: `Lot MP ${numeroLot || `#${lotId}`} modifie (entree)`,
    avant: {
      qte_entree: avant?.qte_entree ?? null,
      numero_lot: avant?.numero_lot ?? null,
      date_jour: avant?.date_jour ?? null,
    },
    apres: {
      qte_entree: quantite,
      numero_lot: numeroLot,
      date_jour: (miseAJour.date_jour as string | undefined) ?? avant?.date_jour ?? null,
    },
  });

  revalidateMouvementsMpPages();
}

export async function updateLotFromSortieMpDetailAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await peutModifierMouvementMp(currentUser, "mouvementsMatierePremiereSortieDetail"))) {
    throw new Error("Cet utilisateur ne peut pas modifier une ligne.");
  }

  const lotId = Number(String(formData.get("lot_id") || "0"));
  const quantite = parseOptionalNumber(formData, "quantite");

  if (!lotId || quantite === null || quantite <= 0) {
    throw new Error("Ligne stock matiere premiere invalide.");
  }

  const dateSortie = parseOptionalText(formData, "date_sortie");

  if (!dateSortie) {
    throw new Error("Date de sortie invalide.");
  }

  await assertLotBalanceStaysNonNegative(lotId, 0, quantite);

  const { data: avantData } = await supabaseServer
    .from("lots_stock_matiere_premiere")
    .select("qte_sortie, numero_lot")
    .eq("id", lotId)
    .maybeSingle();
  const avant = avantData as { qte_sortie: number; numero_lot: string | null } | null;

  const { error } = await supabaseServer
    .from("lots_stock_matiere_premiere")
    .update({
      qte_sortie: quantite,
      date_jour: dateSortie,
      client: parseOptionalText(formData, "client"),
      n_doss_erp: parseOptionalText(formData, "n_doss_erp"),
      n_doss_4d: parseOptionalText(formData, "n_doss_4d"),
      note: parseOptionalText(formData, "note"),
    })
    .eq("id", lotId);

  if (error) {
    throw new Error(error.message);
  }

  const codeLabel = avant?.numero_lot || `#${lotId}`;
  await logAudit({
    utilisateur: currentUser,
    module: "StockMP",
    action: "modification",
    cible: codeLabel,
    resume: `Lot MP ${codeLabel} modifie (sortie)`,
    avant: { qte_sortie: avant?.qte_sortie ?? null },
    apres: { qte_sortie: quantite },
  });

  revalidateMouvementsMpPages();
}
