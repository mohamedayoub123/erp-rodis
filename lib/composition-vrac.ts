// Rapport "Eau / Base / MP par type" : classement des produits par TYPE (lait hydratant, lait clarifiant, serum, huile...) et
// repartition du vrac d'un type avec ses pourcentages. % MP = 100 - % eau - % base. Fichier sans acces a la base : utilise par la page
// ET par le tableau dans le navigateur.

export type TypeVrac = { cle: string; libelle: string };

// Ordre d'affichage (d'abord les types cites par l'utilisateur), puis les autres types dans l'ordre alphabetique
const LIBELLES: [string, string][] = [
  ["lait_hydratant", "Lait hydratant"],
  ["lait_clarifiant", "Lait clarifiant"],
  ["lait_mentholee", "Lait mentholé"],
  ["lait_anti_moustique", "Lait anti-moustique"],
  ["lait", "Lait (autre)"],
  ["creme_hydratante", "Crème hydratante"],
  ["creme_clarifiante", "Crème clarifiante"],
  ["creme_mentholee", "Crème mentholée"],
  ["creme_anti_moustique", "Crème anti-moustique"],
  ["creme", "Crème (autre)"],
  ["serum", "Sérum"],
  ["dsr_clarifiant", "DSR clarifiant"],
  ["dsr_hydratant", "DSR hydratant"],
  ["dsr", "DSR (autre)"],
  ["huile", "Huile"],
  ["talc", "Talc"],
  ["parfum", "Parfum"],
  ["gel_douche", "Gel douche"],
  ["savon_liquide", "Savon liquide"],
  ["shampooing", "Shampooing"],
  ["pommade", "Pommade"],
  ["baume", "Baume"],
  ["savon", "Savon"],
  ["gelee_savon", "Gelée de savon"],
  ["gel_anti_moustique", "Gel anti-moustique"],
  ["gel", "Gel (autre)"],
  ["spray_anti_moustique", "Spray anti-moustique"],
  ["spray_antiseptique", "Spray antiseptique"],
  ["spray", "Spray (autre)"],
  ["tube_clarifiant", "Tube clarifiant"],
  ["tube_hydratant", "Tube hydratant"],
  ["tube_mentholee", "Tube mentholé"],
  ["tube", "Tube (autre)"],
  ["lave_vitre", "Lave vitre"],
  ["liquide_vaisselle", "Liquide vaisselle"],
];

const LIBELLE_PAR_CLE = new Map(LIBELLES);
const RANG_PAR_CLE = new Map(LIBELLES.map(([cle], rang) => [cle, rang]));

function normaliser(texte: string | null | undefined): string {
  return String(texte ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

function type(cle: string): TypeVrac {
  return { cle, libelle: LIBELLE_PAR_CLE.get(cle) ?? cle };
}

// Type d'un produit d'apres le DEBUT de son nom (la forme : lait, creme, serum...) et la colonne "Type" de l'article (clarifiant,
// hydratant, menthole... - voir lib/article-code-family.ts : elle ne dit jamais la forme). null = pas un produit fait avec du vrac
// cosmetique (plastique, coffret cadeau, kit).
export function typeDuProduit(nomArticle: string | null | undefined, typeArticle: string | null | undefined): TypeVrac | null {
  const nom = normaliser(nomArticle);
  const typeSaisi = normaliser(typeArticle);
  const premier = nom.split(" ")[0] ?? "";

  if (typeSaisi === "PLASTIQUE" || /^(GIFT|KIT)( |$)/.test(nom)) return null;

  const antiMoustique = typeSaisi === "ANTIMOUSTIQUE" || /MOSQUITO|MOSTDEFENCE|MOUSTIQUE/.test(nom);
  const clarifiant = typeSaisi.includes("CLARIFIANT");
  const hydratant = typeSaisi.includes("HYDRATANT");
  const menthole = typeSaisi.includes("MENTHOL");

  if (premier === "TUBE") {
    return type(clarifiant ? "tube_clarifiant" : menthole ? "tube_mentholee" : hydratant ? "tube_hydratant" : "tube");
  }
  if (premier === "LAIT" || premier === "CREME") {
    const forme = premier === "LAIT" ? "lait" : "creme";
    if (antiMoustique) return type(`${forme}_anti_moustique`);
    if (hydratant) return type(forme === "lait" ? "lait_hydratant" : "creme_hydratante");
    if (clarifiant) return type(forme === "lait" ? "lait_clarifiant" : "creme_clarifiante");
    if (menthole) return type(`${forme}_mentholee`);
    return type(forme);
  }
  if (premier === "SERUM") return type("serum");
  if (premier === "DSR") return type(clarifiant ? "dsr_clarifiant" : hydratant ? "dsr_hydratant" : "dsr");
  if (premier === "HUILE") return type("huile");
  if (premier === "TALC") return type("talc");
  if (/^(PARFUM|EDT|EDC|PSA|BRUME|BODY|MINI)( |$)/.test(nom)) return type("parfum");
  if (/^GEL ?DOUCHE/.test(nom)) return type("gel_douche");
  if (/^GELEE/.test(nom)) return type("gelee_savon");
  if (premier === "GEL") return type(antiMoustique ? "gel_anti_moustique" : "gel");
  if (premier === "SPRAY") {
    if (antiMoustique) return type("spray_anti_moustique");
    return type(/SEPTIQUE/.test(nom) || /SEPTIQUE|SPTIQUE/.test(typeSaisi) ? "spray_antiseptique" : "spray");
  }
  if (/^SAVON LIQUIDE/.test(nom)) return type("savon_liquide");
  if (premier === "SAVON") return type("savon");
  if (premier === "POMMADE") return type("pommade");
  if (premier === "BAUME") return type("baume");
  if (/^SHAMP/.test(premier)) return type("shampooing");
  if (/^LAVE ?VITRE/.test(nom)) return type("lave_vitre");
  if (/^LIQUIDE VAISSELLE/.test(nom)) return type("liquide_vaisselle");

  // Nom d'une forme inconnue : range sous la colonne "Type" de l'article, sinon "Autre"
  if (!typeSaisi) return { cle: "autre", libelle: "Autre" };
  const libelle = typeSaisi.charAt(0) + typeSaisi.slice(1).toLowerCase();
  return { cle: `autre_${typeSaisi.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`.slice(0, 60), libelle };
}

export function comparerTypes(a: TypeVrac, b: TypeVrac): number {
  const rangA = RANG_PAR_CLE.get(a.cle) ?? LIBELLES.length;
  const rangB = RANG_PAR_CLE.get(b.cle) ?? LIBELLES.length;
  return rangA - rangB || a.libelle.localeCompare(b.libelle, "fr");
}

// Pourcentages saisis pour un type. null = case vide.
export type Pourcentages = { eau: number | null; base: number | null };

export type Repartition = { eauPct: number; basePct: number; mpPct: number; eauKg: number; baseKg: number; mpKg: number };

// Case saisie ("12,5") -> nombre entre 0 et 100 avec 2 decimales ; "" -> null ; autre chose -> NaN (saisie invalide)
export function lirePourcentage(saisie: string | number | null | undefined): number | null {
  const texte = String(saisie ?? "").trim().replace(",", ".").replace(/\s*%$/, "");
  if (texte === "") return null;
  const valeur = Number(texte);
  if (!Number.isFinite(valeur) || valeur < 0 || valeur > 100) return Number.NaN;
  return Math.round(valeur * 100) / 100;
}

// Message quand les pourcentages d'un type ne vont pas, null quand tout va bien
export function erreurPourcentages(pourcentages: Pourcentages): string | null {
  const { eau, base } = pourcentages;
  if ((eau !== null && Number.isNaN(eau)) || (base !== null && Number.isNaN(base))) return "un pourcentage doit etre entre 0 et 100";
  if ((eau ?? 0) + (base ?? 0) > 100 + 1e-9) return "% eau + % base depasse 100";
  return null;
}

// % eau a appliquer pour un type (meme regle que le tableau) ; null = type pas encore rempli
export function pourcentageEauDuType(pourcentages: Pourcentages | undefined): number | null {
  return repartir(0, pourcentages)?.eauPct ?? null;
}

// Repartition du vrac d'un type. Les 2 cases vides (type pas encore rempli) ou une saisie invalide : null, rien n'est invente.
// Une seule case remplie : l'autre compte 0.
export function repartir(kg: number, pourcentages: Pourcentages | undefined): Repartition | null {
  if (!pourcentages || (pourcentages.eau === null && pourcentages.base === null) || erreurPourcentages(pourcentages)) return null;
  const eauPct = pourcentages.eau ?? 0;
  const basePct = pourcentages.base ?? 0;
  const mpPct = Math.round((100 - eauPct - basePct) * 100) / 100;
  const eauKg = (kg * eauPct) / 100;
  const baseKg = (kg * basePct) / 100;
  return { eauPct, basePct, mpPct, eauKg, baseKg, mpKg: kg - eauKg - baseKg };
}
