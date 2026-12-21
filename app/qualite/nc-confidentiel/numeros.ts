// La numerotation des NC.

import { supabaseServer } from "@/lib/supabase-server";
import { cleNumero, lireNumeros } from "../numeros-modifies";

// Des qu'un vrai numero est tape/corrige a la main sur une ligne, le
// compteur (qualite_numero_compteurs) avance tout seul pour "voir" cette
// sequence et continuer a partir de la - demande explicite : "il va voir je
// ajouter quoi et il va continuer a ajouter". Accepte le format historique
// complet ("AI-1-2026-NC-033") ET une forme plus courte sans "NC"
// ("AI.1.2026.1" - demande explicite), separateurs "-" ou "." indifferemment
// - jamais fige sur un seul format de ponctuation. Prend toujours le MAX
// entre la valeur deja enregistree et sequence+1 - ne fait jamais reculer le
// compteur (un numero tape par erreur plus petit qu'une sequence deja
// avancee ne doit pas ecraser le repere existant).
export const NUMERO_PATTERN = /^AI[-.](\d+)[-.](\d{4})[-.](?:NC[-.])?(\d+)$/i;

export async function synchroniserCompteursDepuisNumeros(rows: Record<string, string | number | null>[]): Promise<void> {
  const parsed = new Map<string, { audit: string; annee: number; sequence: number }>();

  for (const row of rows) {
    const m = String(row.numero || "").trim().match(NUMERO_PATTERN);
    if (!m) continue;

    const audit = m[1];
    const annee = Number(m[2]);
    const sequence = Number(m[3]);
    const key = `${audit}::${annee}`;
    const current = parsed.get(key);
    if (!current || sequence > current.sequence) {
      parsed.set(key, { audit, annee, sequence });
    }
  }

  if (parsed.size === 0) return;

  const { data: existingCompteurs } = await supabaseServer
    .from("qualite_numero_compteurs")
    .select("audit, annee, prochain_numero")
    .in(
      "audit",
      [...parsed.values()].map((v) => v.audit)
    );
  const existingByKey = new Map(
    ((existingCompteurs ?? []) as { audit: string; annee: number; prochain_numero: number }[]).map((c) => [
      `${c.audit}::${c.annee}`,
      c.prochain_numero,
    ])
  );

  const payload = [...parsed.entries()].map(([key, v]) => {
    const ancien = existingByKey.get(key) ?? 0;
    return {
      audit: v.audit,
      annee: v.annee,
      prochain_numero: Math.max(ancien, v.sequence + 1),
      updated_at: new Date().toISOString(),
    };
  });

  await supabaseServer.from("qualite_numero_compteurs").upsert(payload, { onConflict: "audit,annee" });
}

// Creation d'une nouvelle NC depuis /qualite/nc-confidentiel/nouvelle - page
// dediee (formulaire vertical) plutot que la ligne vierge de AuditTable,
// demande explicite ("il faut pas qu'il me ajoute une ligne, il faut qu'il
// ouvre page ecran plein"). Ne capture QUE le constat initial (Audit,
// Constat, Classe, Processus/Service concerne, Norme/Chapitre) - jamais les
// champs de suivi (Correction, AC, statuts, dates...), remplis plus tard
// via le tableau normal une fois l'instruction/investigation en cours.
// Genere et RESERVE (avance le compteur tout de suite, pas seulement au
// prochain save du tableau) le prochain numero pour cet audit, sur l'annee
// en cours - demande explicite : "pour le N il faut qu'il vienne
// automatique, pas que je l'ecrive moi-meme... par rapport au compteur de
// numero". Format historique (AI-audit-annee-NC-sequence sur 3 chiffres),
// coherent avec numeroSuggere() affiche sur /compteurs.
export async function genererProchainNumero(audit: string): Promise<string | null> {
  if (!audit) return null;
  const annee = new Date().getFullYear();

  const { data: existing } = await supabaseServer
    .from("qualite_numero_compteurs")
    .select("prochain_numero")
    .eq("audit", audit)
    .eq("annee", annee)
    .maybeSingle();
  let prochainNumero = (existing as { prochain_numero: number } | null)?.prochain_numero ?? 1;
  const formater = (sequence: number) => `AI-${audit}-${annee}-NC-${String(sequence).padStart(3, "0")}`;

  // Un numero corrige a la main peut tomber sur la suite du compteur : on saute ceux deja utilises.
  const pris = new Set([...(await lireNumeros("qualite_nc_confidentiel")).values()].map(cleNumero));
  while (pris.has(cleNumero(formater(prochainNumero)))) prochainNumero += 1;

  const { error } = await supabaseServer
    .from("qualite_numero_compteurs")
    .upsert(
      { audit, annee, prochain_numero: prochainNumero + 1, updated_at: new Date().toISOString() },
      { onConflict: "audit,annee" }
    );
  if (error) return null;

  return formater(prochainNumero);
}
