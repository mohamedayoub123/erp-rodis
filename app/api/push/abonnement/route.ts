import { NextResponse } from "next/server";
import { getCurrentStockUser, isAdminUser } from "@/lib/stock-auth";
import { abonnementValide, enregistrerAbonnement, supprimerAbonnement } from "@/lib/push-notifications";

// Abonner / desabonner CET appareil aux notifications (comptes admin seulement).
export const dynamic = "force-dynamic";

async function admin() {
  const utilisateur = await getCurrentStockUser();
  return isAdminUser(utilisateur) ? (utilisateur as string) : null;
}

export async function POST(requete: Request) {
  const utilisateur = await admin();
  if (!utilisateur) return NextResponse.json({ ok: false, message: "Reserve aux comptes admin." }, { status: 403 });
  const corps = (await requete.json().catch(() => null)) as { subscription?: unknown } | null;
  const abonnement = abonnementValide(corps?.subscription);
  if (!abonnement) return NextResponse.json({ ok: false, message: "Abonnement refuse par l'ERP." }, { status: 400 });
  const resultat = await enregistrerAbonnement(utilisateur, abonnement, requete.headers.get("user-agent"));
  return NextResponse.json(resultat.ok ? { ok: true } : { ok: false, message: resultat.message }, { status: resultat.ok ? 200 : 500 });
}

export async function DELETE(requete: Request) {
  const utilisateur = await admin();
  if (!utilisateur) return NextResponse.json({ ok: false, message: "Reserve aux comptes admin." }, { status: 403 });
  const corps = (await requete.json().catch(() => null)) as { endpoint?: unknown } | null;
  if (typeof corps?.endpoint !== "string") return NextResponse.json({ ok: false, message: "Appareil inconnu." }, { status: 400 });
  const resultat = await supprimerAbonnement(utilisateur, corps.endpoint);
  return NextResponse.json(resultat.ok ? { ok: true } : { ok: false, message: resultat.message }, { status: resultat.ok ? 200 : 500 });
}
