import { supabaseServer } from "@/lib/supabase-server";

// Combien l'IA coute : chaque appel a Claude (lecture d'une photo de Transfer Order, question de l'Accueil) ajoute une ligne dans usage_ia
// (scripts/sql/add_usage_ia.sql), que la page Admin > Depense IA additionne par jour. Le montant est une ESTIMATION : jetons lus dans la reponse
// de l'IA x tarif public du modele. Un enregistrement qui echoue (table pas encore creee, base lente) ne casse jamais la fonction elle-meme.

export type FonctionIa = "photo_to" | "question";

// Dollars par million de jetons (entree, sortie). Le prefixe le plus long gagne ; un modele inconnu est compte comme Opus 5.5.
const TARIFS: [string, { entree: number; sortie: number }][] = [
  ["claude-fable-5-2", { entree: 8, sortie: 40 }],
  ["claude-mythos-5-2", { entree: 8, sortie: 40 }],
  ["claude-fable-5", { entree: 10, sortie: 50 }],
  ["claude-mythos-5", { entree: 10, sortie: 50 }],
  ["claude-opus-5-5", { entree: 4, sortie: 20 }],
  ["claude-opus-5", { entree: 5, sortie: 25 }],
  ["claude-opus-4", { entree: 5, sortie: 25 }],
  ["claude-sonnet-5", { entree: 2, sortie: 10 }],
  ["claude-sonnet-4", { entree: 3, sortie: 15 }],
  ["claude-haiku-5", { entree: 0.1, sortie: 0.5 }],
  ["claude-haiku-4", { entree: 1, sortie: 5 }],
];
const TARIF_PAR_DEFAUT = { entree: 4, sortie: 20 };

export function tarifDuModele(modele: string): { entree: number; sortie: number } {
  const nom = String(modele || "").toLowerCase();
  let meilleur: { entree: number; sortie: number } | null = null;
  let longueur = 0;
  for (const [prefixe, tarif] of TARIFS) {
    if (nom.startsWith(prefixe) && prefixe.length > longueur) {
      meilleur = tarif;
      longueur = prefixe.length;
    }
  }
  return meilleur ?? TARIF_PAR_DEFAUT;
}

export function coutEnDollars(modele: string, jetonsEntree: number, jetonsSortie: number): number {
  const tarif = tarifDuModele(modele);
  return (Math.max(0, jetonsEntree) * tarif.entree + Math.max(0, jetonsSortie) * tarif.sortie) / 1_000_000;
}

export async function enregistrerUsageIa(usage: {
  fonction: FonctionIa;
  utilisateur: string | null | undefined;
  modele: string;
  jetonsEntree: number;
  jetonsSortie: number;
}): Promise<void> {
  try {
    const entree = Math.max(0, Math.round(Number(usage.jetonsEntree) || 0));
    const sortie = Math.max(0, Math.round(Number(usage.jetonsSortie) || 0));
    if (entree + sortie === 0) return;
    const { error } = await supabaseServer.from("usage_ia").insert({
      fonction: usage.fonction,
      utilisateur: usage.utilisateur ?? null,
      modele: usage.modele,
      jetons_entree: entree,
      jetons_sortie: sortie,
      cout_usd: Math.round(coutEnDollars(usage.modele, entree, sortie) * 1_000_000) / 1_000_000,
    });
    if (error) console.warn("usage_ia : appel non compte (", error.message, ")");
  } catch (error) {
    console.warn("usage_ia : appel non compte", error instanceof Error ? error.message : error);
  }
}
