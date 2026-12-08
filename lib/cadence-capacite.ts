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
export async function suivreCadence(
  articleId: number | number[],
  ancienne: number | null,
  nouvelle: number | null
): Promise<string | null> {
  const capacite = cadenceCommeCapacite(nouvelle);
  // Cadence videe ou aberrante : les chaines gardent leur valeur
  if (capacite === null || Number(ancienne) === capacite) return null;

  const { data, error } = await supabaseServer.from("machines").select("id").eq("type", "Conditionnement");
  if (error) return error.message;
  const chaines = ((data ?? []) as { id: number }[]).map((machine) => machine.id);
  if (chaines.length === 0) return null;

  const maj = supabaseServer.from("machine_produits").update({ capacite }).in("article_id", [articleId].flat()).in("machine_id", chaines);
  const ancienneValeur = cadenceCommeCapacite(ancienne);
  const resultat = await (ancienneValeur === null ? maj.is("capacite", null) : maj.or(`capacite.is.null,capacite.eq.${ancienneValeur}`));
  return resultat.error ? resultat.error.message : null;
}

// Capacite ecrite sur une chaine = cadence de l'article (c'est la meme chose) : on l'ecrit sur la fiche, puis les autres
// chaines suivent comme apres un changement de cadence.
export async function ecrireCadences(
  articleIds: number[],
  cadence: number
): Promise<{ erreur: string | null; avant: { article_id: number; cadence: number | null }[] }> {
  const { data, error } = await supabaseServer.from("articles").select("id, cadence").in("id", articleIds);
  if (error) return { erreur: error.message, avant: [] };
  const changes = ((data ?? []) as { id: number; cadence: number | null }[]).filter(
    (article) => article.cadence === null || Number(article.cadence) !== cadence
  );
  if (changes.length === 0) return { erreur: null, avant: [] };

  const avant = changes.map((article) => ({ article_id: article.id, cadence: article.cadence }));
  const { error: ecriture } = await supabaseServer
    .from("articles")
    .update({ cadence })
    .in("id", changes.map((article) => article.id));
  if (ecriture) return { erreur: ecriture.message, avant: [] };

  for (const ancienne of new Set(changes.map((article) => article.cadence))) {
    const ids = changes.filter((article) => article.cadence === ancienne).map((article) => article.id);
    const erreur = await suivreCadence(ids, ancienne, cadence);
    if (erreur) return { erreur, avant };
  }
  return { erreur: null, avant };
}
