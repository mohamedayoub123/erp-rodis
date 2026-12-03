import { createHmac } from "node:crypto";

// FICHE EN DIRECT (cote serveur) : calcule la "salle" d'une fiche et ce qu'il faut donner a la page pour qu'elle se branche.
//
// La salle est un nom IMPOSSIBLE A DEVINER (signature secrete du serveur) : seules les personnes connectees qui ouvrent la fiche le recoivent.
// Deux personnes sur la MEME fiche (meme type, meme ligne, meme code) ont la meme salle ; une autre fiche = une autre salle.
// Le direct passe par Supabase Realtime avec la cle publique ("anon public") : tant qu'elle n'est pas renseignee sur Vercel, rien ne change,
// la fiche marche comme avant (configFicheDirect renvoie null et la page n'affiche rien de plus).

export type ConfigFicheDirect = {
  url: string;
  cle: string;
  salle: string;
  utilisateur: string;
};

export type TypeFicheDirect = "conditionnement-par-ligne" | "conditionnement-simple" | "emballage" | "fabrication";

export function nomSalleFicheDirect(type: TypeFicheDirect, ligneId: number, code: string): string | null {
  const secret = process.env.STOCK_AUTH_SECRET;
  if (!secret) return null;
  return createHmac("sha256", secret).update(`fiche-direct:${type}:${ligneId}:${code}`).digest("hex").slice(0, 40);
}

export function configFicheDirect(
  type: TypeFicheDirect,
  ligneId: number,
  code: string,
  utilisateur: string | null
): ConfigFicheDirect | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const cle = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  if (!url || !cle || !utilisateur) return null;
  const salle = nomSalleFicheDirect(type, ligneId, code);
  if (!salle) return null;
  return { url, cle, salle, utilisateur };
}
