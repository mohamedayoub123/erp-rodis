import { NextResponse } from "next/server";
import { getCurrentStockUser, isAdminUser } from "@/lib/stock-auth";
import { lireDemandesAdmin, lireDemandesDe } from "@/lib/autorisations";
import { peutRecevoirAutorisations } from "@/lib/autorisations-regles";

// Les demandes que le panneau doit afficher : les demandes en attente pour un admin, les siennes pour un demandeur.
export const dynamic = "force-dynamic";

export async function GET() {
  const utilisateur = await getCurrentStockUser();
  const demandes = !utilisateur
    ? []
    : isAdminUser(utilisateur)
      ? await lireDemandesAdmin()
      : peutRecevoirAutorisations(utilisateur)
        ? await lireDemandesDe(utilisateur)
        : [];
  return NextResponse.json({ demandes }, { headers: { "Cache-Control": "no-store" } });
}
