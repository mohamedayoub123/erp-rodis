"use server";

// Numero de BL d'une commande (un camion), saisi dans la liste des commandes. Range dans le commentaire comme les autres marqueurs.

import { revalidatePath } from "next/cache";
import { logAudit } from "@/lib/audit-log";
import { extractNumeroBl } from "@/lib/commandes";
import { getCurrentStockUser } from "@/lib/stock-auth";
import { requireCommandesChangeStatusAccess, revalidateCommandeDependentPages } from "./commun";
import { ecrireNumeroBl } from "./ecrire-numero-bl";

export async function enregistrerNumeroBlAction(
  commandeId: number,
  numeroBl: string
): Promise<{ ok: true; numeroBl: string } | { ok: false; message: string }> {
  try {
    await requireCommandesChangeStatusAccess();
    if (!Number.isInteger(commandeId) || commandeId <= 0) throw new Error("Commande invalide.");

    const { avant, apres, numeroProforma } = await ecrireNumeroBl(commandeId, String(numeroBl ?? ""));
    const nouveau = extractNumeroBl(apres);

    await logAudit({
      utilisateur: await getCurrentStockUser(),
      module: "Commandes",
      action: "modification",
      cible: numeroProforma,
      resume: `Commande ${numeroProforma} : numero BL ${nouveau || "efface"}`,
      avant: { numero_bl: extractNumeroBl(avant) || null },
      apres: { numero_bl: nouveau || null },
    });

    revalidateCommandeDependentPages(commandeId);
    revalidatePath("/tableau-commandes/liste-clients");
    return { ok: true, numeroBl: nouveau };
  } catch (cause) {
    return { ok: false, message: cause instanceof Error ? cause.message : "Numero BL non enregistre." };
  }
}
