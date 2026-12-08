// La quantite « en cours de conditionnement » par article : deja emballe pas encore en stock + reste a produire.

import { fetchRestantConditionnementEmballageParCode, fetchNomsArticlesParId } from "../production/suivi/data";
import { supabaseServer } from "@/lib/supabase-server";
import { normalizeArticle } from "./stock-articles";

// "Qt en cours de Conditionnement" par article, cle par nom d'article
// normalise pour matcher les autres maps de cette page (stockByArticle,
// quantitiesByArticle...) - deux morceaux additionnes :
// 1. Deja emballe (Suivi Production) mais pas encore valide dans le stock
//    (meme liste que "Entree Production" - transfere_stock=false).
// 2. Encore a produire au Conditionnement/Emballage (meme calcul que les
//    colonnes "Restant" du Dashboard Production), donc pas encore compte
//    dans la liste "Entree Production" ci-dessus.
export async function fetchQtEnCoursConditionnementByArticle() {
  return additionnerQtEnCours(await fetchQtEnCoursConditionnementDetaille());
}

// Le meme "Qt en cours de Conditionnement", detaille par CODE de lot (un code = un PD, voir buildPdLabelByCode) : sert au filtre par PD du programme en
// cours (Commandes par type, Stock restant par type). "emballe" = deja emballe pas encore en stock, "restant" = encore a conditionner / emballer.
export type QtEnCoursDetail = { articleKey: string; code: string; quantite: number; source: "emballe" | "restant" };

export async function fetchQtEnCoursConditionnementDetaille(): Promise<QtEnCoursDetail[]> {
  const details = await fetchQtEmballeEnAttenteDetaille();

  const restantConditionnementEmballage = await fetchRestantConditionnementEmballageParCode();
  for (const restant of restantConditionnementEmballage) {
    details.push({ articleKey: restant.articleKey, code: restant.code, quantite: restant.restant, source: "restant" });
  }

  return details;
}

// Premier morceau seulement du programme en cours : ce qui est deja EMBALLE (Suivi Production) mais pas encore valide dans le stock (source
// "emballe"). Ces cartons sont deja produits, donc leurs articles de conditionnement (flacon, capsule, etiquette...) sont deja consommes : c'est
// la seule partie du programme en cours qu'on deduit du besoin en articles de conditionnement (voir lib/composants-conditionnement.ts). Lecture
// bien plus legere que le programme en cours complet (pas de lecture du restant a conditionner / emballer).
export async function fetchQtEmballeEnAttenteDetaille(): Promise<QtEnCoursDetail[]> {
  const details: QtEnCoursDetail[] = [];

  const { data: pendingData, error: pendingError } = await supabaseServer
    .from("production_emballage_entries")
    .select("programme_ligne_id, quantite, code")
    .eq("transfere_stock", false)
    .limit(10000);

  const pendingRows =
    !pendingError && pendingData
      ? (pendingData as { programme_ligne_id: number | null; quantite: number | null; code: string | null }[])
      : [];

  const ligneIds = [
    ...new Set(pendingRows.map((row) => Number(row.programme_ligne_id ?? 0)).filter((id) => id > 0)),
  ];

  if (ligneIds.length > 0) {
    const { data: lignesData } = await supabaseServer
      .from("programme_lignes")
      .select("id, produit, article_id, numero_lot")
      .in("id", ligneIds);

    const lignes =
      (lignesData as { id: number; produit: string | null; article_id: number | null; numero_lot: string | null }[] | null) ?? [];
    // Nom de l'article (par id) plutot que le nom ecrit dans le programme, qui peut differer d'une lettre
    const nomArticleParId = await fetchNomsArticlesParId(lignes.map((ligne) => ligne.article_id));
    const produitByLigneId = new Map(
      lignes.map((ligne) => [
        ligne.id,
        (ligne.article_id ? nomArticleParId.get(ligne.article_id) : null) ?? (ligne.produit || ""),
      ])
    );
    // Une entree sans code (ancienne saisie partagee entre les codes de la ligne) est rattachee au premier code de sa ligne
    const premierCodeParLigneId = new Map(
      lignes.map((ligne) => [ligne.id, (ligne.numero_lot || "").split(",").map((code) => code.trim()).find(Boolean) ?? ""])
    );

    for (const row of pendingRows) {
      const ligneId = Number(row.programme_ligne_id ?? 0);
      const articleKey = normalizeArticle(produitByLigneId.get(ligneId) || "");
      if (!articleKey) continue;

      const code = String(row.code ?? "").trim() || (premierCodeParLigneId.get(ligneId) ?? "");
      details.push({ articleKey, code, quantite: Number(row.quantite ?? 0), source: "emballe" });
    }
  }

  return details;
}

// Total par article du detail ci-dessus : exactement les memes additions, dans le meme ordre, que le calcul d'origine (d'abord ce qui est emballe,
// puis le restant deja additionne par article).
export function additionnerQtEnCours(details: QtEnCoursDetail[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const detail of details) {
    if (detail.source !== "emballe") continue;
    map.set(detail.articleKey, Number(map.get(detail.articleKey) ?? 0) + detail.quantite);
  }
  const restantParArticle = new Map<string, number>();
  for (const detail of details) {
    if (detail.source !== "restant") continue;
    restantParArticle.set(detail.articleKey, (restantParArticle.get(detail.articleKey) ?? 0) + detail.quantite);
  }
  for (const [articleKey, restant] of restantParArticle) {
    map.set(articleKey, Number(map.get(articleKey) ?? 0) + restant);
  }
  return map;
}
