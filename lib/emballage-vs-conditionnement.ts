import { supabaseServer } from "@/lib/supabase-server";
import { codeEffectifEntree } from "@/lib/conditionnement-codes-vrac";

// Controle de l'Emballage : on ne peut pas emballer plus de cartons que le Conditionnement (le "tirage") n'en a fabriques, a
// SURPLUS_MAX_EMBALLAGE_CARTONS cartons pres (un carton compte a la main, une erreur de saisie de quelques cartons). Au-dela, la saisie est
// refusee. Meme regle pour l'Emballage normal ("Entrer", "Modifier emb.") et pour la fiche "+" Emballage, pour tout le monde (admins compris).
//
// Le bilan se fait par CODE et par PRODUIT (comme Suivi Production : un meme code tire sur deux produits differents a deux flux separes), sur
// TOUTES les lignes de programme de ce produit qui portent ce code : un code reparti sur 2 lignes compte ses cartons une seule fois ensemble.
export const SURPLUS_MAX_EMBALLAGE_CARTONS = 5;

type LigneBrute = { id: number; article_id: number | null; produit: string | null; numero_lot: string | null };
type EntreeBrute = { programme_ligne_id: number; code: string | null; quantite: number | string | null };

export type BilanEmballageCode = {
  // cartons fabriques au Conditionnement pour ce code (ce produit)
  conditionne: number;
  // cartons deja emballes pour ce code (ce produit)
  emballe: number;
};

function arrondi(valeur: number): number {
  return Math.round(valeur * 100) / 100;
}

function formater(valeur: number): string {
  return arrondi(valeur).toLocaleString("fr-FR", { maximumFractionDigits: 2 });
}

function codesDe(numeroLot: string | null): string[] {
  return (numeroLot ?? "").split(",").map((c) => c.trim()).filter(Boolean);
}

// Cle du produit d'une ligne : son article, sinon son nom (lignes anciennes sans article)
function cleProduit(ligne: { article_id: number | null; produit: string | null }): string {
  return ligne.article_id !== null ? `article:${ligne.article_id}` : `nom:${(ligne.produit ?? "").trim().toLowerCase()}`;
}

async function lireEntrees(table: "production_carton_entries" | "production_emballage_entries", ligneIds: number[]): Promise<EntreeBrute[]> {
  const toutes: EntreeBrute[] = [];
  for (let debut = 0; ; debut += 1000) {
    const { data, error } = await supabaseServer
      .from(table)
      .select("id, programme_ligne_id, code, quantite")
      .in("programme_ligne_id", ligneIds)
      .order("id", { ascending: true })
      .range(debut, debut + 999);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as EntreeBrute[];
    toutes.push(...page);
    if (page.length < 1000) break;
  }
  return toutes;
}

// Bilan d'un code pour un produit : ligneId = la ligne ou on saisit (null pour la fiche "+" dont la ligne n'existe pas encore), articleId = le
// produit choisi (null : celui de la ligne). Rend null quand le code ne peut pas etre determine (ligne ancienne a plusieurs codes sans code
// saisi) : pas de controle possible.
export async function lireBilanEmballageCode(
  ligneId: number | null,
  code: string,
  articleId: number | null
): Promise<{ code: string; bilan: BilanEmballageCode } | null> {
  const codeSaisi = code.trim();

  let ligneCourante: LigneBrute | null = null;
  if (ligneId) {
    const { data, error } = await supabaseServer.from("programme_lignes").select("id, article_id, produit, numero_lot").eq("id", ligneId).maybeSingle();
    if (error) throw new Error(error.message);
    ligneCourante = (data as LigneBrute | null) ?? null;
  }

  // Code cible : celui saisi ; une ancienne saisie sans code vaut le code de sa ligne quand elle n'en a qu'un
  const codeCible = codeSaisi || (ligneCourante ? codeEffectifEntree("", ligneCourante.numero_lot) : "");
  if (!codeCible || codeCible === "-") return null;

  const { data: candidates, error: erreurLignes } = await supabaseServer
    .from("programme_lignes")
    .select("id, article_id, produit, numero_lot")
    .ilike("numero_lot", `%${codeCible}%`);
  if (erreurLignes) throw new Error(erreurLignes.message);
  const lignesDuCode = ((candidates ?? []) as LigneBrute[]).filter((l) => codesDe(l.numero_lot).includes(codeCible));
  if (ligneCourante && !lignesDuCode.some((l) => l.id === ligneCourante!.id)) lignesDuCode.push(ligneCourante);

  // Produit du flux : l'article choisi (fiche "+"), sinon celui de la ligne ou on saisit
  const cleDuFlux = articleId !== null ? `article:${articleId}` : ligneCourante ? cleProduit(ligneCourante) : null;
  const lignesDuFlux = cleDuFlux === null ? lignesDuCode : lignesDuCode.filter((l) => cleProduit(l) === cleDuFlux);
  if (lignesDuFlux.length === 0) return { code: codeCible, bilan: { conditionne: 0, emballe: 0 } };

  const ids = lignesDuFlux.map((l) => l.id);
  const lotDeLaLigne = new Map(lignesDuFlux.map((l) => [l.id, l.numero_lot]));
  const [cartons, emballages] = await Promise.all([lireEntrees("production_carton_entries", ids), lireEntrees("production_emballage_entries", ids)]);
  const somme = (entrees: EntreeBrute[]) =>
    entrees
      .filter((e) => codeEffectifEntree(e.code, lotDeLaLigne.get(e.programme_ligne_id) ?? null) === codeCible)
      .reduce((total, e) => total + Number(e.quantite ?? 0), 0);

  return { code: codeCible, bilan: { conditionne: somme(cartons), emballe: somme(emballages) } };
}

// Fonction PURE : message de refus (ou null) si emballer cartonsAjoutes cartons de plus fait depasser le Conditionnement de plus de
// SURPLUS_MAX_EMBALLAGE_CARTONS cartons.
export function messageSiEmballageDepasse(code: string, bilan: BilanEmballageCode, cartonsAjoutes: number): string | null {
  if (!(cartonsAjoutes > 0)) return null;
  const total = bilan.emballe + cartonsAjoutes;
  const depassement = total - bilan.conditionne;
  if (depassement <= SURPLUS_MAX_EMBALLAGE_CARTONS + 1e-6) return null;
  const peutEncore = Math.max(0, Math.floor(bilan.conditionne + SURPLUS_MAX_EMBALLAGE_CARTONS - bilan.emballe + 1e-6));
  return (
    `Pas possible : l'Emballage depasse le Conditionnement de plus de ${SURPLUS_MAX_EMBALLAGE_CARTONS} cartons. ` +
    `Code ${code} : ${formater(bilan.conditionne)} cartons conditionnes, ${formater(bilan.emballe)} deja emballes, tu veux en emballer ${formater(cartonsAjoutes)} de plus ` +
    `(total ${formater(total)} = ${formater(depassement)} de plus que le Conditionnement). ` +
    (bilan.conditionne <= 0
      ? "Aucun carton n'est conditionne pour ce code : fais d'abord le Conditionnement."
      : `Tu peux encore emballer ${formater(peutEncore)} cartons au maximum.`)
  );
}

// Controle a l'enregistrement d'un Emballage qui AJOUTE cartonsAjoutes cartons. Une verification impossible (lecture en erreur) refuse aussi :
// on ne laisse pas passer ce qu'on n'a pas pu verifier.
export async function messageSiEmballageDepasseConditionnement(params: {
  ligneId: number | null;
  code: string;
  articleId: number | null;
  cartonsAjoutes: number;
}): Promise<string | null> {
  if (!(params.cartonsAjoutes > 0)) return null;
  try {
    const resultat = await lireBilanEmballageCode(params.ligneId, params.code, params.articleId);
    if (!resultat) return null;
    return messageSiEmballageDepasse(resultat.code, resultat.bilan, params.cartonsAjoutes);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "erreur inconnue";
    return `Impossible de verifier l'Emballage par rapport au Conditionnement du code ${params.code} (${detail}) : reessaie dans un instant.`;
  }
}
