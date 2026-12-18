import { ajouterJours } from "@/lib/usage-ia-resume";

// Consommation Vercel en dollars, jour par jour (page Admin > Consommation) : API de facturation de Vercel (format FOCUS), lue avec un jeton
// en LECTURE que l'administrateur cree lui-meme sur Vercel et pose dans les variables du projet :
//   CONSO_VERCEL_TOKEN  = le jeton ; CONSO_VERCEL_EQUIPE = l'identifiant (team_...) ou le "slug" de l'equipe.
// Sans jeton, la page explique comment le brancher. Le jeton n'apparait jamais dans un message d'erreur ni dans une page.

export type ChargeVercel = { jour: string; service: string; dollars: number };

export type ResultatVercel = { etat: "non_branche" } | { etat: "erreur"; message: string } | { etat: "ok"; charges: ChargeVercel[] };

// Une ligne JSON par charge. Seule la consommation ("Usage") compte : pas l'abonnement ni les credits.
// Une journee Vercel va de minuit a minuit heure de Californie : on la date avec le jour de Californie.
export function chargesDepuisJsonl(texte: string): ChargeVercel[] {
  const charges: ChargeVercel[] = [];
  for (const ligne of texte.split("\n")) {
    const brut = ligne.trim();
    if (!brut) continue;
    let fiche: Record<string, unknown>;
    try {
      fiche = JSON.parse(brut) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (!fiche || fiche.ChargeCategory !== "Usage") continue;
    const dollars = Number(fiche.EffectiveCost ?? fiche.BilledCost);
    const debut = typeof fiche.ChargePeriodStart === "string" ? new Date(fiche.ChargePeriodStart) : null;
    if (!debut || Number.isNaN(debut.getTime()) || !Number.isFinite(dollars)) continue;
    const service = String(fiche.ChargeDescription ?? fiche.ServiceName ?? "").trim() || "Autre";
    charges.push({ jour: debut.toLocaleDateString("sv-SE", { timeZone: "America/Los_Angeles" }), service, dollars });
  }
  return charges;
}

export function vercelParJour(charges: ChargeVercel[]): Map<string, number> {
  const parJour = new Map<string, number>();
  for (const charge of charges) parJour.set(charge.jour, (parJour.get(charge.jour) ?? 0) + charge.dollars);
  return parJour;
}

// Ce qui coute le plus sur ces jours (du plus cher au moins cher, sans les services a zero)
export function vercelParService(charges: ChargeVercel[], jours: string[]): { service: string; dollars: number }[] {
  const gardes = new Set(jours);
  const parService = new Map<string, number>();
  for (const charge of charges) if (gardes.has(charge.jour)) parService.set(charge.service, (parService.get(charge.service) ?? 0) + charge.dollars);
  return [...parService.entries()]
    .map(([service, dollars]) => ({ service, dollars }))
    .filter((ligne) => ligne.dollars > 0)
    .sort((a, b) => b.dollars - a.dollars);
}

function messagePourStatut(statut: number): string {
  if (statut === 401 || statut === 403) return "Vercel a refusé le jeton : il est expiré, il n'est pas pour cette équipe ou il n'a pas le droit de lire la facturation.";
  if (statut === 404) return "Vercel ne trouve pas cette équipe : vérifie CONSO_VERCEL_EQUIPE.";
  if (statut === 429) return "Vercel limite les demandes pour le moment : réessaie dans une minute.";
  if (statut === 503) return "Les données de facturation de Vercel sont momentanément indisponibles : réessaie dans un moment.";
  return `Vercel a répondu une erreur (${statut}).`;
}

// premierJour / dernierJour : AAAA-MM-JJ. Un jour de marge de chaque cote : les journees de Vercel suivent l'heure de Californie.
export async function lireChargesVercel(premierJour: string, dernierJour: string): Promise<ResultatVercel> {
  const jeton = process.env.CONSO_VERCEL_TOKEN?.trim();
  if (!jeton) return { etat: "non_branche" };
  const equipe = process.env.CONSO_VERCEL_EQUIPE?.trim();

  const parametres = new URLSearchParams({
    from: `${ajouterJours(premierJour, -1)}T00:00:00.000Z`,
    to: `${ajouterJours(dernierJour, 2)}T00:00:00.000Z`,
  });
  if (equipe) parametres.set(equipe.startsWith("team_") ? "teamId" : "slug", equipe);

  try {
    const reponse = await fetch(`https://api.vercel.com/v1/billing/charges?${parametres.toString()}`, {
      headers: { Authorization: `Bearer ${jeton}` },
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    if (!reponse.ok) return { etat: "erreur", message: messagePourStatut(reponse.status) };
    return { etat: "ok", charges: chargesDepuisJsonl(await reponse.text()) };
  } catch {
    return { etat: "erreur", message: "Vercel ne répond pas pour le moment : réessaie dans un moment." };
  }
}
