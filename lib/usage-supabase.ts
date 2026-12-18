// Taille de la base de donnees Supabase (page Admin > Consommation). Les dollars de Supabase ne se lisent pas depuis un programme :
// seule la taille de la base est donnee, par l'adresse "metrics" du projet, avec la cle serveur que l'ERP utilise deja (aucun jeton de plus).

// Ligne de la forme : pg_database_size_bytes{...,datname="postgres"} 1.27782035e+08
export function tailleBaseDepuisMetriques(texte: string): number | null {
  for (const ligne of texte.split("\n")) {
    if (!ligne.startsWith("pg_database_size_bytes{") || !ligne.includes('datname="postgres"')) continue;
    const valeur = Number(ligne.trim().split(/\s+/).pop());
    if (Number.isFinite(valeur) && valeur >= 0) return valeur;
  }
  return null;
}

export function formaterOctets(octets: number): string {
  const mo = octets / 1024 / 1024;
  if (mo < 1024) return `${Math.round(mo).toLocaleString("fr-FR")} Mo`;
  return `${(mo / 1024).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Go`;
}

// Jamais d'exception : sans reponse, la page n'affiche simplement pas la taille.
export async function lireTailleBase(): Promise<number | null> {
  const adresse = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const cle = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!adresse || !cle) return null;
  try {
    const reponse = await fetch(`${adresse.replace(/\/$/, "")}/customer/v1/privileged/metrics`, {
      headers: { Authorization: `Basic ${Buffer.from(`service_role:${cle}`).toString("base64")}` },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!reponse.ok) return null;
    return tailleBaseDepuisMetriques(await reponse.text());
  } catch {
    return null;
  }
}
