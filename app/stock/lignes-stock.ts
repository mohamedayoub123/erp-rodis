// Page Stock : la forme d'une ligne, sa derniere sortie et ses origines.

import { type OrigineStock, documentDeLaSource, origineLigneStock } from "@/lib/origine-stock-pf";
import { supabaseServer } from "@/lib/supabase-server";
import { canViewPathForUser } from "@/lib/stock-auth";

export type DisplayStockRow = {
  display_key: string;
  id: number;
  article_id: number | null;
  nom_article: string | null;
  type_article: string | null;
  marque: string | null;
  gamme: string | null;
  mouvement_type: "entree" | "sortie";
  numero_lot: string | null;
  date_fabrication: string | null;
  date_jour: string | null;
  qte_entree: number;
  qte_sortie: number;
  stock_code: number;
  stock_article: number;
  chambre: string | null;
  code_pays: string | null;
  note: string | null;
  created_at: string | null;
  source_import: string | null;
  total_rows: number;
  total_entree_visible: number;
  total_sortie_visible: number;
  code_sortie: string | null;
  livre_pour: string | null;
  numero_bl: string | null;
  preparateur: string | null;
  numero_proforma: string | null;
};

export function parseLatestSortieMeta(note: string | null, sourceImport: string | null) {
  const empty = {
    code_sortie: null,
    livre_pour: null,
    numero_bl: null,
    preparateur: null,
    numero_proforma: null,
  };

  if (!note) {
    return empty;
  }

  const lines = note
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .reverse();

  for (const line of lines) {
    if (!line.startsWith("SORTIEWEB|")) {
      if (!line.startsWith("SORTIEIMPORT|")) {
        continue;
      }
    }

    const parts = line.split("|");
    const code = parts[2] || "";
    const livrePour = parts[3] || "";
    let numeroBl = parts[4] || "";
    const preparateur = parts.length >= 7 ? parts[5] || "" : "";
    let numeroProforma = parts.length >= 9 ? parts[8] || "" : "";

    // Anciennes livraisons de commande (avant le 2026-08-11) : le numero de
    // proforma etait glisse par erreur dans le champ BL - meme correctif
    // que app/mouvements/shared.ts (parseSortieMeta), uniquement pour ces
    // lignes historiques de livraison, jamais les sorties manuelles.
    if (!numeroProforma && sourceImport === "web:sortie-commande" && numeroBl && numeroBl !== "-") {
      numeroProforma = numeroBl;
      numeroBl = "";
    }

    return {
      code_sortie: code && code !== "-" ? code : null,
      livre_pour: livrePour && livrePour !== "-" ? livrePour : null,
      numero_bl: numeroBl && numeroBl !== "-" ? numeroBl : null,
      preparateur: preparateur && preparateur !== "-" ? preparateur : null,
      numero_proforma: numeroProforma && numeroProforma !== "-" ? numeroProforma : null,
    };
  }

  return empty;
}

// Colonne "Vient de" : le document d'ou vient chaque ligne affichee (2 petites lectures : le groupe de mouvement des lignes, puis le numero
// des documents). Le lien n'est propose que vers une page que la personne a le droit de voir. Une lecture en panne ne bloque jamais le stock.
export async function lireOrigines(rows: DisplayStockRow[], utilisateur: string | null): Promise<Map<string, OrigineStock>> {
  const idsDocuments = [...new Set(rows.filter((row) => documentDeLaSource(row.source_import)).map((row) => row.id))];
  const groupeParLigne = new Map<number, number>();
  const numeroParDocument = new Map<string, { annee: number; numero: number }>();
  if (idsDocuments.length > 0) {
    const { data: lots } = await supabaseServer.from("lots_stock").select("id, mouvement_groupe_id").in("id", idsDocuments);
    for (const lot of (lots ?? []) as { id: number; mouvement_groupe_id: number | null }[]) {
      groupeParLigne.set(lot.id, lot.mouvement_groupe_id ?? lot.id);
    }
    // Lecture seule : un numero pas encore attribue le sera par la page Mouvements (jamais ici, la numerotation suit l'ordre de creation)
    const { data: numeros } = await supabaseServer
      .from("document_numeros")
      .select("kind, ref_id, annee, numero")
      .in("kind", ["TE", "EP", "TS"])
      .in("ref_id", [...new Set(groupeParLigne.values())]);
    for (const n of (numeros ?? []) as { kind: string; ref_id: number; annee: number | null; numero: number }[]) {
      numeroParDocument.set(`${n.kind}:${n.ref_id}`, { annee: Number(n.annee ?? 0), numero: Number(n.numero) });
    }
  }

  const origines = new Map<string, OrigineStock>();
  const droits = new Map<string, Promise<boolean>>();
  const peutVoir = (href: string) => {
    const chemin = href.split(/[?#]/)[0].replace(/\/\d+$/, "/0");
    if (!droits.has(chemin)) droits.set(chemin, canViewPathForUser(utilisateur, chemin));
    return droits.get(chemin)!;
  };
  for (const row of rows) {
    const groupe = groupeParLigne.get(row.id);
    const document = documentDeLaSource(row.source_import);
    const origine = origineLigneStock(row, groupe ?? row.id, document && groupe ? (numeroParDocument.get(`${document.kind}:${groupe}`) ?? null) : null);
    // groupe pas lu : pas de lien (il menerait au mauvais document)
    const href = origine.href && !(document && groupe === undefined) && (await peutVoir(origine.href)) ? origine.href : null;
    origines.set(row.display_key, { libelle: origine.libelle, href });
  }
  return origines;
}
