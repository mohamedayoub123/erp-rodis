// Droits et rafraichissement des pages Mouvements matiere premiere.

import { getCurrentStockUser, canWritePageUser, canViewPageUser, canDeletePageUser } from "@/lib/stock-auth";
import { invaliderSoldesLotsMp } from "@/lib/lot-balances-mp";
import { revalidatePath } from "next/cache";

export async function requireMouvementsMpEntreeWriteAccess() {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "mouvementsMatierePremiereEntree"))) {
    throw new Error("Cet utilisateur ne peut pas saisir des mouvements matiere premiere.");
  }

  return currentUser;
}

export async function requireMouvementsMpSortieWriteAccess() {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "mouvementsMatierePremiereSortie"))) {
    throw new Error("Cet utilisateur ne peut pas saisir des mouvements matiere premiere.");
  }

  return currentUser;
}

export async function requireMouvementsMpSortieAdminWriteAccess() {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "mouvementsMatierePremiereSortieAdmin"))) {
    throw new Error("Cet utilisateur n'a pas l'autorisation Sortie Admin (stock force).");
  }

  return currentUser;
}

// Lectures a la demande pour les ecrans Entree / Sortie MP. Reservees aux utilisateurs qui voient au moins un de
// ces ecrans. Elles renvoient un message au lieu de lever une exception : en production Next.js masque le texte
// des exceptions des Server Actions.
export async function peutVoirEcransMouvementsMp(currentUser: string | null, ecrans: ("entree" | "sortie" | "sortieAdmin")[]) {
  const cles = {
    entree: "mouvementsMatierePremiereEntree",
    sortie: "mouvementsMatierePremiereSortie",
    sortieAdmin: "mouvementsMatierePremiereSortieAdmin",
  } as const;
  for (const ecran of ecrans) {
    if (await canViewPageUser(currentUser, cles[ecran])) return true;
  }
  return false;
}

// La page Stock Matiere Premiere a sa propre case Modifier/Supprimer dans
// Admin (stockMatierePremiere) : elle ouvre aussi ces actions, en plus des
// droits de detail deja existants (aucun acces retire).
export async function peutModifierMouvementMp(currentUser: string | null, detailKey: string) {
  return (
    (await canWritePageUser(currentUser, detailKey)) ||
    (await canWritePageUser(currentUser, "stockMatierePremiere"))
  );
}

export async function peutSupprimerMouvementMp(currentUser: string | null, detailKey: string) {
  return (
    (await canDeletePageUser(currentUser, detailKey)) ||
    (await canDeletePageUser(currentUser, "stockMatierePremiere"))
  );
}

export function revalidateMouvementsMpPages() {
  // le stock vient de changer : les soldes par lot gardes en memoire doivent etre relus
  invaliderSoldesLotsMp();
  revalidatePath("/stock/matiere-premiere/stock");
  revalidatePath("/mouvements/matiere-premiere");
  revalidatePath("/dashboard");
}
