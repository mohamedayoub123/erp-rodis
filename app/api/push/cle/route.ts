import { NextResponse } from "next/server";
import { getCurrentStockUser, isAdminUser } from "@/lib/stock-auth";
import { lireCles } from "@/lib/push-notifications";

// Cle publique d'envoi : le navigateur en a besoin pour s'abonner aux notifications (comptes admin seulement).
export const dynamic = "force-dynamic";

export async function GET() {
  const utilisateur = await getCurrentStockUser();
  if (!isAdminUser(utilisateur)) {
    return NextResponse.json({ erreur: "Reserve aux comptes admin." }, { status: 403 });
  }
  const cles = await lireCles(true);
  if (!cles) {
    // Le script scripts/sql/add_push_abonnements.sql n'est pas encore lance
    return NextResponse.json({ erreur: "pas_pret" }, { status: 503 });
  }
  return NextResponse.json({ cle: cles.publique }, { headers: { "Cache-Control": "no-store" } });
}
