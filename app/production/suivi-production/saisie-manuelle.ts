// Fiches « + » : creation de la ligne hors programme et limites des quantites.

import { getCurrentStockUser, canWritePageUser, isAdminUser } from "@/lib/stock-auth";
import { parseOptionalText } from "@/lib/lire-formulaire";
import { supabaseServer } from "@/lib/supabase-server";
import { controleSaisie } from "@/lib/autorisations";
import { sansLimiteFichePlus, MAX_CARTONS_FICHE_PLUS, MAX_FICHES_PLUS_PAR_CODE } from "@/lib/limites-saisie-production";
import { messageSiVracInsuffisantFichePlus } from "@/lib/conditionnement-codes-vrac";
import { logAudit } from "@/lib/audit-log";

// Fiche Conditionnement/Emballage "nouveau" (bouton "+" sur le Dashboard) :
// cree une ligne minimale (pas de quantite prevue, cette fiche n'est pas
// suivie en "reste a faire" - une fois saisie elle disparait simplement,
// comme deja terminee) pour un lot qui ne vient pas d'un programme deja
// dispatche, avec Zone/Chaine/Produit/N de lot choisis a la main, puis
// delegue TOUT le reste (arrets, dechets, dates, quantite...) au meme
// traitement que le Save normal de "Entrer", pour ne jamais dupliquer cette
// logique.
export async function createManualEntryLigne(
  formData: FormData,
  permissionKey:
    | "productionSuiviProductionConditionnement"
    | "productionSuiviProductionEmballage"
    | "productionSuiviProductionFabrication",
  dateFieldName: string
): Promise<{ id: number; numeroLot: string }> {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, permissionKey))) {
    throw new Error("Cet utilisateur ne peut pas creer de fiche.");
  }

  const zoneChaine = String(formData.get("zone_chaine") || "").trim();
  const [zone, chaine] = zoneChaine.split("::");
  const articleId = Number(formData.get("article_id") || "0") || null;
  const produit = parseOptionalText(formData, "produit");
  const numeroLot = String(formData.get("numero_lot") || "").trim();
  const dateJour = String(formData.get(dateFieldName) || "").trim();

  if (!zone || !chaine || !numeroLot || !dateJour) {
    throw new Error("Zone, chaine, N de lot et date sont obligatoires.");
  }

  // Si ce code existe DEJA quelque part dans le suivi (une autre fiche "+"
  // deja saisie pour ce meme code, ou un programme dispatche), reutilise
  // CETTE ligne au lieu d'en creer une nouvelle - demande explicite : "si le
  // code se trouve deja dans le suivi il faut ajouter sur le meme code qui
  // existe, pas creer une nouvelle ligne separee". Un code qui se
  // retrouverait sur 2 programme_lignes differentes casse les rapports qui
  // comptent "par code" (meme probleme deja rencontre sur Test Labo/PD27
  // cette session) - jamais souhaitable, y compris pour une fiche manuelle.
  // Prend la plus recente si plusieurs existent deja (rare, redispatch).
  const { data: existingLigneRaw } = await supabaseServer
    .from("programme_lignes")
    .select("id, article_id, produit")
    .eq("numero_lot", numeroLot)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const existingLigne = existingLigneRaw as { id: number; article_id: number | null; produit: string | null } | null;

  if (existingLigne) {
    // La ligne existante appartient a un AUTRE article que celui choisi ici
    // (bug reel signale : saisie "Gel Douche LUXURY COCOA", le suivi
    // affichait "Gel Douche LUXURY AVOCADO" - le code tape correspondait en
    // realite deja a une ligne AVOCADO, et l'ancienne version reutilisait
    // cette ligne en silence sans jamais le signaler, gardant l'ancien
    // produit affiche malgre la nouvelle saisie). Un premier correctif
    // bloquait ce cas - demande explicite ensuite : ne plus bloquer, mais
    // creer une ligne SEPAREE pour ce nouvel article plutot que d'ecraser en
    // silence celle qui existe deja (les 2 produits gardent chacun leur
    // propre ligne, meme code). Meme article -> reutilise normalement.
    const articleMismatch =
      (articleId !== null && existingLigne.article_id !== null && articleId !== existingLigne.article_id) ||
      (articleId === null &&
        existingLigne.article_id === null &&
        produit &&
        existingLigne.produit &&
        produit.trim().toLowerCase() !== existingLigne.produit.trim().toLowerCase());

    if (!articleMismatch) {
      return { id: existingLigne.id, numeroLot };
    }
  }

  const { data, error } = await supabaseServer
    .from("programme_lignes")
    .insert([
      {
        zone,
        chaine,
        article_id: articleId,
        produit,
        numero_lot: numeroLot,
        date_jour: dateJour,
        confirme_production: true,
        cree_par: currentUser,
      },
    ])
    .select("id")
    .single();

  if (error || !data) {
    throw new Error(error?.message || "Erreur pendant la creation de la ligne.");
  }

  return { id: data.id, numeroLot };
}

type EtapeFichePlus = "Emballage" | "Conditionnement";

export function estRedirectionNext(error: unknown): error is { digest: string } {
  return (
    !!error &&
    typeof error === "object" &&
    "digest" in error &&
    String((error as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")
  );
}

export function nombreSaisi(formData: FormData, champ: string) {
  return Number(String(formData.get(champ) || "0").replace(",", "."));
}

export async function controleFichePlus(etape: EtapeFichePlus, code: string) {
  return controleSaisie(
    {
      utilisateur: await getCurrentStockUser(),
      etape: etape.toLowerCase(),
      code,
      titre: `${etape} (fiche +)`,
      unite: "cartons",
      url: `/production/suivi-production/${etape.toLowerCase()}/nouveau`,
    },
    (message) => {
      throw new Error(message);
    }
  );
}

// "+" Conditionnement / Emballage : au plus MAX_CARTONS_FICHE_PLUS cartons par fiche et MAX_FICHES_PLUS_PAR_CODE fiches "+" pour un
// meme code (comptees dans le journal d'audit, module "Fiche + <etape>" - voir noterFichePlus). Seul un admin peut depasser.
export async function messageLimiteFichePlus(formData: FormData, etape: EtapeFichePlus, champCartons: string): Promise<string | null> {
  const utilisateur = await getCurrentStockUser();
  if (isAdminUser(utilisateur)) return null;

  const cartons = nombreSaisi(formData, champCartons);

  // Utilisateur sans maximum (lib/limites-saisie-production.ts) : ni limite de cartons ni limite de fiches, mais au Conditionnement le vrac du
  // code doit pouvoir faire les cartons saisis, sinon la saisie est refusee.
  if (sansLimiteFichePlus(utilisateur)) {
    if (etape !== "Conditionnement") return null;
    return messageSiVracInsuffisantFichePlus(
      Number(formData.get("article_id") || "0") || null,
      String(formData.get("numero_lot") || "").trim(),
      cartons
    );
  }

  if (cartons > MAX_CARTONS_FICHE_PLUS) {
    return `Maximum ${MAX_CARTONS_FICHE_PLUS} cartons par fiche ${etape} avec le bouton + (tu as saisi ${cartons}). Au-dela, seul Mayoub peut enregistrer.`;
  }

  const code = String(formData.get("numero_lot") || "").trim();
  if (!code) return null;
  const { count } = await supabaseServer
    .from("audit_log")
    .select("id", { count: "exact", head: true })
    .eq("module", `Fiche + ${etape}`)
    .eq("action", "creation")
    .eq("cible", code);
  if ((count ?? 0) >= MAX_FICHES_PLUS_PAR_CODE) {
    return (
      `Le code ${code} a deja ${count} fiches ${etape} faites avec le bouton + : maximum ${MAX_FICHES_PLUS_PAR_CODE} fois pour un meme code. ` +
      "Au-dela, seul Mayoub peut en ajouter."
    );
  }
  return null;
}

// Enregistre l'usage du "+" (pour le comptage par code) une fois la fiche reellement enregistree : la Server Action se termine
// par une redirection - vers le dashboard si tout s'est bien passe, vers la page avec "erreur=" sinon (rien n'est alors enregistre).
export async function noterFichePlus(formData: FormData, etape: EtapeFichePlus, champCartons: string, redirection: { digest: string }) {
  if (redirection.digest.includes("erreur=")) return;
  const cartons = nombreSaisi(formData, champCartons);
  const code = String(formData.get("code") || formData.get("numero_lot") || "").trim();
  if (!code || !(cartons > 0)) return;
  await logAudit({
    utilisateur: await getCurrentStockUser(),
    module: `Fiche + ${etape}`,
    action: "creation",
    cible: code,
    resume: `Nouvelle fiche + ${etape} - code ${code} - ${cartons} cartons`,
    apres: { code, cartons, ligne_id: formData.get("ligne_id") },
  });
}
