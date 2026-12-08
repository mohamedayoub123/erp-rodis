import { supabaseServer } from "@/lib/supabase-server";

// La "Cadence" ecrite sur l'article fini (pieces par minute) sert de capacite sur les chaines de conditionnement.
// Une valeur tapee a la main sur une chaine (differente de la cadence) reste la sienne.

// Au-dela, c'est une erreur de saisie sur l'article (aucune chaine ne va aussi vite) : on ne la reprend pas.
const CADENCE_MAXIMUM = 200;

export function cadenceCommeCapacite(cadence: unknown): number | null {
  const nombre = Number(cadence);
  return Number.isFinite(nombre) && nombre > 0 && nombre <= CADENCE_MAXIMUM ? nombre : null;
}

// Cadence changee sur l'article : les chaines qui n'avaient rien, ou l'ancienne cadence, prennent la nouvelle.
// Retourne le message d'erreur, null si tout va bien.
export async function suivreCadence(articleId: number, ancienne: number | null, nouvelle: number | null): Promise<string | null> {
  const capacite = cadenceCommeCapacite(nouvelle);
  // Cadence videe ou aberrante : les chaines gardent leur valeur
  if (capacite === null || Number(ancienne) === capacite) return null;

  const { data, error } = await supabaseServer.from("machines").select("id").eq("type", "Conditionnement");
  if (error) return error.message;
  const chaines = ((data ?? []) as { id: number }[]).map((machine) => machine.id);
  if (chaines.length === 0) return null;

  const maj = supabaseServer.from("machine_produits").update({ capacite }).eq("article_id", articleId).in("machine_id", chaines);
  const ancienneValeur = cadenceCommeCapacite(ancienne);
  const resultat = await (ancienneValeur === null ? maj.is("capacite", null) : maj.or(`capacite.is.null,capacite.eq.${ancienneValeur}`));
  return resultat.error ? resultat.error.message : null;
}
