import { NextResponse } from "next/server";
import { getCurrentStockUser, isAdminUser } from "@/lib/stock-auth";
import { notifierUtilisateur } from "@/lib/push-notifications";

// Bouton "Envoyer un test" : une notification d'essai sur les appareils du compte (pour verifier le son).
export const dynamic = "force-dynamic";

export async function POST() {
  const utilisateur = await getCurrentStockUser();
  if (!isAdminUser(utilisateur)) return NextResponse.json({ ok: false, message: "Reserve aux comptes admin." }, { status: 403 });
  const bilan = await notifierUtilisateur(utilisateur as string, {
    titre: "Test des notifications",
    corps: "Si tu vois ce message (avec le son), les demandes d'autorisation arriveront comme ça.",
    tag: "test-notifications",
  });
  if (!bilan || bilan.envoyes === 0) {
    return NextResponse.json({ ok: false, message: "Aucun téléphone n'a reçu le test. Désactive puis réactive les notifications." });
  }
  return NextResponse.json({ ok: true, message: `Test envoyé (${bilan.envoyes} appareil${bilan.envoyes > 1 ? "s" : ""}).` });
}
