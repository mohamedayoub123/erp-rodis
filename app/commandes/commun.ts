// Ce que partagent les actions des commandes : les droits demandes, les pages a rafraichir, le retour avec erreur.

import { revalidatePath } from "next/cache";
import { getCurrentStockUser, canWritePageUser, canDeleteCommandesUser, canChangeStatusCommandesUser } from "@/lib/stock-auth";
import { redirect } from "next/navigation";

// Toute creation/modification/suppression de commande peut changer ce que
// montrent les pages statistique, tableau-commandes et stock dormant sans
// commande (elles lisent toutes les commandes/leur statut) - sans ca, une
// commande supprimee peut continuer a s'afficher sur ces pages tant que le
// cache de navigation cote client n'a pas ete invalide.
export function revalidateCommandeDependentPages(commandeId?: number) {
  revalidatePath("/commandes");
  if (commandeId) {
    revalidatePath(`/commandes/${commandeId}`);
  }
  revalidatePath("/clients/[id]", "page");
  revalidatePath("/fifo");
  revalidatePath("/tableau-commandes");
  revalidatePath("/stock-dormant-sans-commande");
  revalidatePath("/statistique-livraison");
  revalidatePath("/statistique-livraison-client");
  revalidatePath("/statistique-chargements");
  revalidatePath("/admin");
  revalidatePath("/");
}

export async function requireCommandesWriteAccess() {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "commandesNouvelle"))) {
    throw new Error("Cet utilisateur ne peut pas ajouter des commandes.");
  }
}

export async function requireCommandesEditAccess() {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "commandesDetail"))) {
    throw new Error("Cet utilisateur ne peut pas modifier les commandes.");
  }
}

export async function requireCommandesDeleteAccess() {
  const currentUser = await getCurrentStockUser();

  if (!(await canDeleteCommandesUser(currentUser))) {
    throw new Error("Cet utilisateur ne peut pas supprimer une commande.");
  }
}

export async function requireCommandesChangeStatusAccess() {
  const currentUser = await getCurrentStockUser();

  if (!(await canChangeStatusCommandesUser(currentUser))) {
    throw new Error("Cet utilisateur ne peut pas changer le statut d'une commande.");
  }
}

// Comptes qui ecrivent le N° BL de la liste des commandes SANS avoir le droit de changer le statut
const COMPTES_QUI_ECRIVENT_LE_BL = new Set(["david"]);

export async function peutEcrireNumeroBl(username: string | null | undefined) {
  const nom = String(username ?? "").trim().toLowerCase();
  return !!nom && (COMPTES_QUI_ECRIVENT_LE_BL.has(nom) || (await canChangeStatusCommandesUser(nom)));
}

export async function requireNumeroBlAccess() {
  if (!(await peutEcrireNumeroBl(await getCurrentStockUser()))) {
    throw new Error("Cet utilisateur ne peut pas ecrire le numero de BL.");
  }
}

// Pour les actions encore appelees via <form action={...}> classique (pas
// de JS client autour pour attraper l'erreur) : au lieu de laisser
// l'exception remonter jusqu'a app/error.tsx (page de crash complete,
// message toujours redige en production - meme constat que ci-dessus),
// on redirige vers la meme page avec le vrai message en query string,
// exactement comme le fait deja saveTestLaboAction. La page le lit et
// l'affiche dans un bandeau rouge au lieu de planter.
export function commandeErreurRedirect(commandeId: number, err: unknown): never {
  const message = err instanceof Error ? err.message : "Erreur inconnue.";
  redirect(`/commandes/${commandeId || ""}?erreur=${encodeURIComponent(message)}`);
}
