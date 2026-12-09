import { NextResponse } from "next/server";
import { canViewPageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { calculerProposition } from "@/app/production/planification/donnees";
import { prochainJourDeTravail } from "@/lib/planification-calcul";
import type { ReponseAlertes } from "@/lib/planification-alertes";

// Pour la notification : les produits qui manquent d'articles de conditionnement et ceux qu'on peut programmer.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  const utilisateur = await getCurrentStockUser();
  if (!utilisateur || !(await canViewPageUser(utilisateur, "planificationAuto"))) {
    return NextResponse.json({ erreur: "Non autorise" }, { status: 403 });
  }

  const proposition = await calculerProposition(prochainJourDeTravail());
  const unSeulParArticle = (produits: { articleId: number; nom: string }[]) => [
    ...new Map(produits.map((p) => [p.articleId, { articleId: p.articleId, nom: p.nom }])).values(),
  ];
  // Cartons proposes par produit : un produit programme pour une partie seulement (articles en manque) les voit grandir quand des articles rentrent
  const cartonsProposes = new Map<number, number>();
  for (const ligne of proposition.lignes) cartonsProposes.set(ligne.articleId, (cartonsProposes.get(ligne.articleId) ?? 0) + ligne.cartons);
  const reponse: ReponseAlertes = {
    bloques: unSeulParArticle(proposition.nonPlanifies.filter((p) => p.raison === "composants")),
    prets: unSeulParArticle(proposition.lignes).map((produit) => ({ ...produit, cartons: cartonsProposes.get(produit.articleId) ?? 0 })),
  };
  return NextResponse.json(reponse, { headers: { "Cache-Control": "no-store" } });
}
