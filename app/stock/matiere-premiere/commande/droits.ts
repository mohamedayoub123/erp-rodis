// Droits et rafraichissement des pages de la commande matiere premiere.

import { getCurrentStockUser, canWritePageUser, canDeletePageUser } from "@/lib/stock-auth";
import { revalidatePath } from "next/cache";

export async function requireEditAccess() {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "commandeMp"))) {
    throw new Error("Cet utilisateur ne peut pas modifier les imports.");
  }

  return currentUser;
}

export async function requireDeleteAccess() {
  const currentUser = await getCurrentStockUser();

  if (!(await canDeletePageUser(currentUser, "commandeMp"))) {
    throw new Error("Cet utilisateur ne peut pas supprimer les imports.");
  }

  return currentUser;
}

export function revalidateCommandeMpPages() {
  revalidatePath("/stock/matiere-premiere/bc");
  revalidatePath("/stock/matiere-premiere/commande");
  revalidatePath("/stock/matiere-premiere/stock");
  revalidatePath("/stock/matiere-premiere/alerte");
  revalidatePath("/mouvements/matiere-premiere");
  revalidatePath("/dashboard");
}
