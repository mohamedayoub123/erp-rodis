import { supabaseServer } from "@/lib/supabase-server";
import { lignesDispatcherDuCode } from "@/lib/diviser-code-vrac";
import type { EntreeDetailLot } from "@/lib/diviser-code-vrac-shared";
import { arrondi2, calculerQuantites, type DemandeQuantite, type ProduitDuCode, type QuantiteLigne } from "@/lib/quantite-vrac-shared";

// Dashboard > Fabrication : changer le vrac prevu d'un code sur une ligne de programme, les cartons suivent (calcul : lib/quantite-vrac-shared.ts).
//
// Ce qui change : sur la ligne de programme, le vrac et les cartons prevus du code (numero_lot_detail, vrac_a_fabriquer, qt_carton) ; les autres
// produits du meme programme et du meme jour qui portent ce code, quand on les regroupe (0 kg de vrac prevu, ils gardent leurs cartons) ; les
// lignes du PD (le dernier) et du dispatcher en cours.
//
// Refuse quand une ligne qui doit changer a deja un Besoin valide (salle de pesage ou de conditionnement) ou une Fin programme, ou quand on veut
// enlever le vrac d'une ligne qui a deja de la Fabrication saisie.

type LigneBrute = Record<string, unknown> & {
  id: number;
  groupe_id: number | null;
  date_jour: string | null;
  article_id: number | null;
  produit: string | null;
  numero_lot: string | null;
  numero_lot_detail: EntreeDetailLot[] | null;
  vrac_a_fabriquer: number | null;
  qt_carton: number | null;
  programme_termine: boolean | null;
};

type ArticleBrut = { id: number; nom_article: string | null; contenance: number | null; piece_par_carton: number | null; vrac_article_id: number | null };

export type SaisiesDuCode = { vracKg: number; cartons: number };

export type ContexteQuantite =
  | {
      ok: true;
      code: string;
      ligne: ProduitDuCode;
      autres: ProduitDuCode[];
      // ligne -> pourquoi ses quantites ne peuvent plus changer
      bloques: Record<number, string>;
      saisies: Record<number, SaisiesDuCode>;
      brutes: Map<number, LigneBrute>;
    }
  | { ok: false; message: string };

const codesDe = (ligne: Pick<LigneBrute, "numero_lot">) => (ligne.numero_lot || "").split(",").map((c) => c.trim()).filter(Boolean);
const nombreOuNull = (valeur: unknown) => (valeur === null || valeur === undefined ? null : Number(valeur));

// Les quantites d'UN code sur une ligne, comme le Dashboard les affiche : une ligne a un seul code = les quantites de la ligne ; une ligne a
// plusieurs codes = le detail (null = repartition incomplete, la ligne ne se modifie pas)
function quantitesDuCode(ligne: LigneBrute, code: string): { vrac: number | null; cartons: number | null } | null {
  const codes = codesDe(ligne);
  if (codes.length <= 1) return { vrac: nombreOuNull(ligne.vrac_a_fabriquer), cartons: nombreOuNull(ligne.qt_carton) };
  const detail = ligne.numero_lot_detail;
  if (!Array.isArray(detail) || detail.length !== codes.length || !codes.every((lot) => detail.some((entree) => entree.code === lot))) return null;
  const entree = detail.find((e) => e.code === code)!;
  return { vrac: nombreOuNull(entree.qt_vrac), cartons: nombreOuNull(entree.qt_carton) };
}

export async function lireContexteQuantite(ligneId: number, codeSaisi: string): Promise<ContexteQuantite> {
  const code = String(codeSaisi ?? "").trim();
  if (!code || code === "-") return { ok: false, message: "Ce code n'a pas de numero de lot." };

  const { data: ligneData, error: ligneErreur } = await supabaseServer.from("programme_lignes").select("*").eq("id", ligneId).maybeSingle();
  if (ligneErreur) return { ok: false, message: ligneErreur.message };
  const ligne = ligneData as LigneBrute | null;
  if (!ligne) return { ok: false, message: "Cette ligne n'existe plus. Recharge la page." };
  if (ligne.programme_termine) return { ok: false, message: "Le programme de cette ligne est termine." };
  if (ligne.groupe_id === null) return { ok: false, message: "Cette ligne ne vient pas d'un programme : sa quantite ne se change pas ici." };
  if (!codesDe(ligne).includes(code)) return { ok: false, message: "Ce code n'existe plus sur cette ligne. Recharge la page." };
  if (!quantitesDuCode(ligne, code)) return { ok: false, message: "La repartition des lots de cette ligne est incomplete : sa quantite ne se change pas ici." };

  const { data: programmeData, error: programmeErreur } = await supabaseServer
    .from("programme_lignes")
    .select("*")
    .eq("groupe_id", ligne.groupe_id)
    .order("id", { ascending: true });
  if (programmeErreur) return { ok: false, message: programmeErreur.message };
  const candidates = ((programmeData ?? []) as LigneBrute[]).filter(
    (autre) =>
      autre.id !== ligne.id &&
      !autre.programme_termine &&
      autre.date_jour === ligne.date_jour &&
      codesDe(autre).includes(code) &&
      quantitesDuCode(autre, code) !== null
  );

  const articleIds = [...new Set([ligne, ...candidates].map((l) => l.article_id).filter((id): id is number => id !== null))];
  const { data: articlesData, error: articlesErreur } = articleIds.length
    ? await supabaseServer.from("articles").select("id, nom_article, contenance, piece_par_carton, vrac_article_id").in("id", articleIds)
    : { data: [], error: null };
  if (articlesErreur) return { ok: false, message: articlesErreur.message };
  const articles = new Map(((articlesData ?? []) as ArticleBrut[]).map((a) => [a.id, a]));
  const vracDe = (l: LigneBrute) => (l.article_id === null ? null : (articles.get(l.article_id)?.vrac_article_id ?? null));
  // seulement les produits du MEME vrac
  const autresLignes = candidates.filter((autre) => vracDe(ligne) === null || vracDe(autre) === vracDe(ligne));

  const toutes = [ligne, ...autresLignes];
  const ids = toutes.map((l) => l.id);
  const [vrac, cartons, termines] = await Promise.all([
    supabaseServer.from("production_vrac_entries").select("programme_ligne_id, code, quantite").in("programme_ligne_id", ids),
    supabaseServer.from("production_carton_entries").select("programme_ligne_id, code, quantite").in("programme_ligne_id", ids),
    supabaseServer.from("production_code_termine").select("programme_ligne_id, code, stage").in("programme_ligne_id", ids),
  ]);
  for (const resultat of [vrac, cartons, termines]) if (resultat.error) return { ok: false, message: resultat.error.message };

  type Entree = { programme_ligne_id: number; code: string | null; quantite?: number | string | null; stage?: string };
  const duCode = (resultat: { data: unknown }, l: LigneBrute) =>
    ((resultat.data ?? []) as Entree[]).filter((e) => {
      const codeEntree = (e.code ?? "").trim();
      // une ancienne saisie sans code compte pour le code d'une ligne qui n'en a qu'un
      return e.programme_ligne_id === l.id && (codeEntree === code || (!codeEntree && codesDe(l).length === 1));
    });

  const bloques: Record<number, string> = {};
  const saisies: Record<number, SaisiesDuCode> = {};
  for (const l of toutes) {
    saisies[l.id] = {
      vracKg: arrondi2(duCode(vrac, l).reduce((total, e) => total + Number(e.quantite ?? 0), 0)),
      cartons: arrondi2(duCode(cartons, l).reduce((total, e) => total + Number(e.quantite ?? 0), 0)),
    };
    const etapes = duCode(termines, l).map((e) => e.stage ?? "");
    if (etapes.some((etape) => etape === "pesage" || etape === "salle_conditionnement")) {
      bloques[l.id] = "le Besoin est deja valide (salle de pesage ou de conditionnement)";
    } else if (etapes.length > 0) {
      bloques[l.id] = "la Fin programme est deja faite (ramene-la d'abord : Historique Fin programme)";
    }
  }

  const produit = (l: LigneBrute): ProduitDuCode => {
    const article = l.article_id === null ? undefined : articles.get(l.article_id);
    const quantites = quantitesDuCode(l, code)!;
    return {
      ligneId: l.id,
      produit: l.produit || article?.nom_article || `ligne ${l.id}`,
      vrac: quantites.vrac,
      cartons: quantites.cartons,
      contenance: nombreOuNull(article?.contenance),
      piecesParCarton: nombreOuNull(article?.piece_par_carton),
    };
  };

  return {
    ok: true,
    code,
    ligne: produit(ligne),
    autres: autresLignes.map(produit),
    bloques,
    saisies,
    brutes: new Map(toutes.map((l) => [l.id, l])),
  };
}

// Les nouvelles valeurs de la ligne de programme quand les quantites d'un code changent
export function modificationDeLaLigne(ligne: LigneBrute, code: string, quantites: { vrac: number | null; cartons: number | null }) {
  const codes = codesDe(ligne);
  const entree: EntreeDetailLot = { code, qt_vrac: quantites.vrac, qt_carton: quantites.cartons };
  const detail = Array.isArray(ligne.numero_lot_detail) ? ligne.numero_lot_detail.map((e) => (e.code === code ? { ...e, ...entree } : e)) : null;
  if (codes.length <= 1) {
    return { vrac_a_fabriquer: quantites.vrac, qt_carton: quantites.cartons, ...(detail ? { numero_lot_detail: detail } : {}) };
  }
  const lots = detail!;
  const total = (valeurs: (number | null)[]) => arrondi2(valeurs.reduce<number>((somme, v) => somme + Number(v ?? 0), 0));
  return {
    numero_lot_detail: lots,
    vrac_a_fabriquer: lots.every((e) => e.qt_vrac === null) ? null : total(lots.map((e) => e.qt_vrac)),
    qt_carton: lots.every((e) => e.qt_carton !== null && e.qt_carton !== undefined) ? total(lots.map((e) => e.qt_carton)) : ligne.qt_carton,
  };
}

export type ModificationQuantite =
  | {
      ok: true;
      message: string;
      code: string;
      changements: { avant: QuantiteLigne; apres: QuantiteLigne }[];
      avertissements: string[];
    }
  | { ok: false; message: string };

const texte = (valeur: number | null) => (valeur === null ? "-" : valeur.toLocaleString("fr-FR", { maximumFractionDigits: 2 }));

// attendu = les quantites que la personne avait sous les yeux : si elles ont change entre-temps, rien n'est ecrit
export async function modifierQuantiteVrac(
  ligneId: number,
  code: string,
  demande: DemandeQuantite,
  attendu?: Record<number, { vrac: number | null; cartons: number | null }>
): Promise<ModificationQuantite> {
  const contexte = await lireContexteQuantite(ligneId, code);
  if (!contexte.ok) return contexte;
  const { ligne, autres, bloques, saisies, brutes } = contexte;

  if (attendu) {
    const change = [ligne, ...autres].some((p) => {
      const vu = attendu[p.ligneId];
      return !vu || vu.vrac !== p.vrac || vu.cartons !== p.cartons;
    });
    if (change) return { ok: false, message: "Les quantites ont change entre-temps. Ferme la case et recommence." };
  }

  const calcul = calculerQuantites(ligne, autres, demande);
  if (!calcul.ok) return calcul;
  const { changements } = calcul.plan;
  if (changements.length === 0) return { ok: true, message: "Rien a changer.", code: contexte.code, changements, avertissements: [] };

  const avertissements: string[] = [];
  for (const { apres } of changements) {
    if (bloques[apres.ligneId]) return { ok: false, message: `${apres.produit} : ${bloques[apres.ligneId]}. Sa quantite ne peut plus changer.` };
    const deja = saisies[apres.ligneId];
    if (apres.vrac === 0 && deja.vracKg > 0) {
      return {
        ok: false,
        message: `${apres.produit} : de la Fabrication est deja saisie (${texte(deja.vracKg)} kg). Fais le changement depuis CETTE ligne pour y regrouper le code.`,
      };
    }
    if (apres.ligneId === ligne.ligneId && deja.vracKg > 0 && apres.vrac !== null && apres.vrac <= deja.vracKg) {
      avertissements.push(`${texte(deja.vracKg)} kg sont deja saisis en Fabrication : la ligne n'a plus rien a fabriquer`);
    }
    if (apres.cartons !== null && deja.cartons > apres.cartons) {
      avertissements.push(`${apres.produit} : ${texte(deja.cartons)} cartons sont deja saisis, plus que les ${texte(apres.cartons)} prevus`);
    }
  }

  // Les lignes du PD / dispatcher qui correspondent aux quantites d'AVANT : cherchees avant toute ecriture
  const tables = [
    { table: "programme_dispatcher_history", colonne: "source_groupe_id", libelle: "Le PD", dernierSeulement: true },
    { table: "programme_dispatcher_lignes", colonne: "groupe_id", libelle: "Le dispatcher en cours", dernierSeulement: false },
  ] as const;
  const suivis: { table: (typeof tables)[number]["table"]; id: number; apres: QuantiteLigne }[] = [];
  for (const { table, colonne, libelle, dernierSeulement } of tables) {
    const pris = new Set<number>();
    for (const { avant, apres } of changements) {
      const brute = brutes.get(apres.ligneId)!;
      const { lignes, erreur } = await lignesDispatcherDuCode(table, colonne, brute, contexte.code, Number(avant.vrac ?? 0), dernierSeulement);
      if (erreur) {
        avertissements.push(`${libelle} n'a pas pu etre lu : ${erreur}`);
        continue;
      }
      // une seule ligne par ligne de programme (2 lignes jumelles ont chacune la leur) ; le dispatcher en cours peut en avoir une par PD
      const libres = lignes.filter((r) => !pris.has(Number(r.id)));
      const retenues = dernierSeulement ? libres.slice(0, 1) : libres;
      if (retenues.length === 0) {
        if (table === "programme_dispatcher_history") avertissements.push(`${libelle} : la ligne de ${apres.produit} n'a pas ete retrouvee, il n'a pas change`);
        continue;
      }
      for (const retenue of retenues) {
        pris.add(Number(retenue.id));
        suivis.push({ table, id: Number(retenue.id), apres });
      }
    }
  }

  // Ecriture des lignes de programme ; si l'une echoue, celles deja ecrites sont remises
  const ecrites: LigneBrute[] = [];
  for (const { apres } of changements) {
    const brute = brutes.get(apres.ligneId)!;
    const { data, error } = await supabaseServer
      .from("programme_lignes")
      .update(modificationDeLaLigne(brute, contexte.code, apres))
      .eq("id", apres.ligneId)
      .eq("numero_lot", brute.numero_lot ?? "")
      .select("id");
    if (error || (data ?? []).length !== 1) {
      for (const ancienne of ecrites) {
        await supabaseServer
          .from("programme_lignes")
          .update({ numero_lot_detail: ancienne.numero_lot_detail, vrac_a_fabriquer: ancienne.vrac_a_fabriquer, qt_carton: ancienne.qt_carton })
          .eq("id", ancienne.id);
      }
      return { ok: false, message: error?.message ?? "La ligne a change entre-temps. Recharge la page." };
    }
    ecrites.push(brute);
  }

  for (const { table, id, apres } of suivis) {
    const { error } = await supabaseServer.from(table).update({ qt_vrac: apres.vrac, qt_carton: apres.cartons }).eq("id", id);
    if (error) avertissements.push(`${table === "programme_dispatcher_history" ? "Le PD" : "Le dispatcher en cours"} n'a pas pu etre mis a jour (${apres.produit}) : ${error.message}`);
  }

  const resume = changements.map(({ apres }) => `${apres.produit} : ${texte(apres.vrac)} kg, ${texte(apres.cartons)} cartons`).join(" ; ");
  return { ok: true, message: `${contexte.code} - ${resume}`, code: contexte.code, changements, avertissements };
}
