// Ecriture du numero de BL dans le commentaire d'une commande (serveur seulement, les droits sont verifies par l'appelant).

import { supabaseServer } from "@/lib/supabase-server";
import { upsertNumeroBlComment } from "./marqueurs-statut";

export async function ecrireNumeroBl(commandeId: number, numeroBl: string) {
  const { data, error } = await supabaseServer
    .from("commandes")
    .select("commentaire, numero_proforma")
    .eq("id", commandeId)
    .single();
  if (error || !data) throw new Error(error?.message || "Commande introuvable.");

  const avant = (data.commentaire as string | null) ?? "";
  const apres = upsertNumeroBlComment(avant, numeroBl);
  const { error: erreurEcriture } = await supabaseServer.from("commandes").update({ commentaire: apres }).eq("id", commandeId);
  if (erreurEcriture) throw new Error(erreurEcriture.message);

  return { avant, apres, numeroProforma: String(data.numero_proforma ?? `#${commandeId}`) };
}
