// Rapports par code : meme regle que Suivi Production - les cartons (conditionnement et emballage) se lisent sous le code du VRAC donne
// au Conditionnement (Dashboard), le vrac reste sous le code du programme. Les quantites sont calculees comme avant, par (ligne, code du
// programme) : seul le code sous lequel elles se lisent change.
import { cleChoix, lireTousLesChoix } from "@/lib/conditionnement-codes-vrac";
import { lireRepartitionsEmballage } from "@/lib/emballage-par-code-vrac-lecture";
import type { RepartitionEmballage } from "@/lib/emballage-par-code-vrac";
import { supabaseServer } from "@/lib/supabase-server";
import { lireToutesLesLignes } from "@/lib/lire-toutes-les-lignes";
import { decouper } from "@/lib/decouper";

export type VracDonne = { codes: string[]; repartition?: RepartitionEmballage };
// cle : cleChoix(ligneId, code du programme)
export type VracsDonnes = Map<string, VracDonne>;

export type Cartons = { cartonDemande: number; cartonFabrique: number; cartonEmballe: number };
// part : la fraction des cartons de la ligne qui revient a ce code
export type PortionCartons = Cartons & { code: string; part: number };

type ChoixDonne = { ligneId: number; code: string; codeVrac: string };

// parLigneCode : les choix de chaque (ligne, code du programme), dans l'ordre du choix
async function versVracsDonnes(parLigneCode: Map<string, ChoixDonne[]>): Promise<VracsDonnes> {
  // 2 codes vrac ou plus sur une meme saisie : chaque fournee va a son code. Lecture en erreur : tout reste sur le dernier code choisi.
  const repartitions = await lireRepartitionsEmballage(
    [...parLigneCode.values()].filter((liste) => liste.length > 1).map(([c]) => ({ ligneId: c.ligneId, code: c.code }))
  ).catch(() => new Map<string, RepartitionEmballage>());
  return new Map(
    [...parLigneCode].map(([cle, liste]) => [cle, { codes: liste.map((c) => c.codeVrac), repartition: repartitions.get(cle) }])
  );
}

// Table des choix absente (script SQL pas lance) : rien ne change.
export async function lireVracsDonnes(): Promise<VracsDonnes> {
  const choix = await lireTousLesChoix();
  return choix.ok ? versVracsDonnes(choix.parLigneCode) : new Map();
}

// La meme chose pour quelques lignes seulement, sans calculer les kg de vrac consommes (inutiles pour ranger les cartons) : bien plus rapide.
export async function lireVracsDonnesDesLignes(ligneIds: number[]): Promise<VracsDonnes> {
  const parLigneCode = new Map<string, ChoixDonne[]>();
  for (const paquet of decouper(ligneIds, 200)) {
    const { rows, error } = await lireToutesLesLignes<{ programme_ligne_id: number; code: string; code_vrac: string }>((from, to) =>
      supabaseServer
        .from("conditionnement_codes_vrac")
        .select("programme_ligne_id, code, code_vrac")
        .in("programme_ligne_id", paquet)
        .order("id", { ascending: true })
        .range(from, to)
    );
    if (error) throw new Error(error.message);
    for (const row of rows) {
      const cle = cleChoix(row.programme_ligne_id, row.code);
      parLigneCode.set(cle, [...(parLigneCode.get(cle) ?? []), { ligneId: row.programme_ligne_id, code: row.code, codeVrac: row.code_vrac }]);
    }
  }
  return versVracsDonnes(parLigneCode);
}

export function vracDonne(vracs: VracsDonnes, ligneId: number, code: string): VracDonne | undefined {
  return vracs.get(cleChoix(ligneId, code));
}

// Les cartons d'un (ligne, code du programme), code par code. Rien de conditionne ni emballe : ils restent sous le code du programme.
export function portionsCartons(code: string, cartons: Cartons, donne: VracDonne | undefined): PortionCartons[] {
  const { cartonDemande, cartonFabrique, cartonEmballe } = cartons;
  const sous = (autre: string): PortionCartons[] => [{ code: autre, part: 1, cartonDemande, cartonFabrique, cartonEmballe }];
  if (!donne || donne.codes.length === 0 || (cartonFabrique <= 0 && cartonEmballe <= 0)) return sous(code);
  if (donne.codes.length === 1) return sous(donne.codes[0]);

  const parCode = new Map<string, { fait: number; emballe: number }>();
  for (const p of donne.repartition?.parts ?? []) {
    const avant = parCode.get(p.codeVrac) ?? { fait: 0, emballe: 0 };
    parCode.set(p.codeVrac, { fait: avant.fait + p.cartons, emballe: avant.emballe + p.emballe });
  }
  const utiles = [...parCode].filter(([, p]) => p.fait > 0 || p.emballe > 0);
  const totalFait = utiles.reduce((somme, [, p]) => somme + p.fait, 0);
  const totalEmballe = utiles.reduce((somme, [, p]) => somme + p.emballe, 0);
  if (totalFait <= 0) return sous(donne.codes[donne.codes.length - 1]);

  // chaque code porte ce qu'il a fait ; ce qui reste a faire reste sur le dernier
  let reste = cartonDemande;
  return utiles.map(([autre, p], rang) => {
    const part = p.fait / totalFait;
    const fabrique = cartonFabrique * part;
    const demande = rang === utiles.length - 1 ? Math.max(0, reste) : Math.min(fabrique, Math.max(0, reste));
    reste -= demande;
    return {
      code: autre,
      part,
      cartonDemande: demande,
      cartonFabrique: fabrique,
      cartonEmballe: totalEmballe > 0 ? (cartonEmballe * p.emballe) / totalEmballe : cartonEmballe * part,
    };
  });
}
