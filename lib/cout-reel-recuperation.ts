// Cout reel : le cout transporte par le vrac recupere.

import type { RapportCoutRow } from "@/lib/cout-reel-lectures";
import type { LigneIncertaine } from "@/lib/cout-reel-periode";
import { lireRecuperations } from "@/lib/vrac-recuperations";
import { supabaseServer } from "@/lib/supabase-server";
import { lireRecetteVrac, chiffrerRecetteVrac, type RecetteVrac, type LotsMpCache } from "@/lib/prix-revient";

// Un code peut declarer avoir REUTILISE du vrac recupere d'un code anterieur
// (qt_vrac_recupere/code_vrac_recupere sur production_rapports, saisis au
// rapport Fabrication - voir LotSearchField, restreint aux vrais lots PF-vrac
// deja credites en stock via un test labo "a recuperer") - demande
// explicite : ce kg ne doit pas etre compte comme de la MP neuve pour ce
// code (deja payee lors de la fabrication SOURCE), le cout correspondant
// doit etre TRANSFERE de la source vers ce code, pas duplique. Best-effort
// sur un seul niveau (la source elle-meme n'est pas re-ajustee si elle a
// aussi ses propres recuperations) - une source introuvable ou sans
// vrac_fabrique connu est signalee et simplement ignoree (le kg recupere
// reste alors compte comme MP neuve, jamais un cout invente a sa place).
export async function computeCoutTransfereRecuperation(
  rapportsPertinents: RapportCoutRow[],
  vracArticleId: number
): Promise<{ qtRecupereTotal: number; coutTransfereTotal: number; incertaines: LigneIncertaine[] }> {
  // Une fiche peut recuperer le vrac de PLUSIEURS codes (voir lib/vrac-recuperations.ts) : une ligne par code recupere
  const recuperations = rapportsPertinents.flatMap((r) =>
    lireRecuperations(r.code_vrac_recupere, r.qt_vrac_recupere)
      .filter((recuperation) => recuperation.quantite > 0)
      .map((recuperation) => ({
        programme_ligne_id: r.programme_ligne_id,
        code: r.code,
        codeSource: recuperation.code,
        quantite: recuperation.quantite,
      }))
  );
  if (recuperations.length === 0) {
    return { qtRecupereTotal: 0, coutTransfereTotal: 0, incertaines: [] };
  }

  const codesSource = [...new Set(recuperations.map((r) => r.codeSource))];
  const { data: sourcesData } = await supabaseServer
    .from("production_rapports")
    .select("code, vrac_fabrique")
    .in("code", codesSource);
  const vracFabriqueByCode = new Map(
    ((sourcesData ?? []) as { code: string; vrac_fabrique: number | null }[]).map((r) => [r.code, r.vrac_fabrique])
  );

  let qtRecupereTotal = 0;
  let coutTransfereTotal = 0;
  const incertaines: LigneIncertaine[] = [];
  const coutParKgCache = new Map<string, number | null>();
  // Meme recette et memes lots MP pour tous les codes source : lus une seule
  // fois (les relire code par code prenait plus de 20 secondes).
  let recette: RecetteVrac | null = null;
  const lotCache: LotsMpCache = new Map();

  for (const r of recuperations) {
    const qt = r.quantite;
    const codeSource = r.codeSource;
    qtRecupereTotal += qt;

    let coutParKgSource = coutParKgCache.get(codeSource);
    if (coutParKgSource === undefined) {
      const vracFabriqueSource = vracFabriqueByCode.get(codeSource) ?? null;
      if (vracFabriqueSource && vracFabriqueSource > 0) {
        recette ??= await lireRecetteVrac(vracArticleId);
        coutParKgSource = (await chiffrerRecetteVrac(recette, vracFabriqueSource, lotCache)).coutParKg;
      } else {
        coutParKgSource = null;
      }
      coutParKgCache.set(codeSource, coutParKgSource);
    }

    if (coutParKgSource === null) {
      incertaines.push({
        ligneId: r.programme_ligne_id,
        code: r.code,
        motifs: [
          `Recuperation de ${qt} kg depuis le code "${codeSource}" : cout source introuvable, compte comme MP neuve a la place.`,
        ],
      });
      continue;
    }
    coutTransfereTotal += qt * coutParKgSource;
  }

  return { qtRecupereTotal, coutTransfereTotal, incertaines };
}
