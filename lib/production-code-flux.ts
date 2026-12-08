import { supabaseServer } from "@/lib/supabase-server";
import { fetchPlCodeByGroupeId, fetchPdRefsBySourceGroupeId } from "@/lib/programme-numbering";
import {
  buildMouvementInfoByRowId,
  fetchWebMouvementSourceRows,
  traceProduitFiniPourCode,
  type MouvementSourceRow,
  type TraceEntreeProduction,
  type TraceSortie,
} from "@/app/mouvements/shared";
import { retrouverLigneDuCode, calculerAvancement } from "@/lib/code-flux-avancement";
import { fetchTosPourArticleLotDepot, fetchProductionParCode } from "@/lib/code-flux-lectures";

export type CodeFluxRef = { label: string; href: string };

export type CodeFluxTi = { label: string; href: string; statut: string };

export type CodeFluxTo = { label: string; href: string; statut: string; tis: CodeFluxTi[] };

export type CodeFluxMpSource = {
  articleNom: string;
  numeroLot: string | null;
  datePeremption: string | null;
  estConditionnement: boolean;
  depotNom: string;
  quantiteReservee: number;
  tos: CodeFluxTo[];
};

// Articles de conditionnement (flacon, capsule, pompe, sleeve, carton,
// etiquette, etui, dispenseur) n'ont pas de catalogue separe - ce sont des
// lignes articles_matiere_premiere comme les autres, reperees par mot-cle
// dans leur nom (aucun champ "type" dedie sur cette table). Meme
// convention que DECHET_KEYWORDS (app/production/retours-conditionnement/
// page.tsx) et que les besoin_* sur articles (produit fini) - reunit les 2
// listes pour couvrir tout ce qu'un code peut consommer en conditionnement.
const CONDITIONNEMENT_KEYWORDS = [
  "FLACON",
  "POT",
  "CAPSULE",
  "POMPE",
  "SLEEVE",
  "CARTON",
  "ETIQUETTE",
  "ETUI",
  "DISPENSEUR",
  "TOPETTE",
  "SPRAY",
];

function estArticleConditionnement(nomArticle: string): boolean {
  const nomMajuscule = nomArticle.toUpperCase();
  return CONDITIONNEMENT_KEYWORDS.some((motCle) => nomMajuscule.includes(motCle));
}

export type CodeFluxStageEntry = {
  quantite: number;
  dateJour: string | null;
  machine: string | null;
  operateur: string | null;
  chefLigne: string | null;
  chefZone: string | null;
  // Roles specifiques a certaines etapes seulement (jamais tous remplis en
  // meme temps) - preparateur (Fabrication), ravitailleur/tireur
  // (Conditionnement), scotcheuse (Emballage).
  preparateur: string | null;
  ravitailleur: string | null;
  tireur: string | null;
  scotcheuse: string | null;
};

export type CodeFluxProduction = {
  fabrication: CodeFluxStageEntry[];
  conditionnement: CodeFluxStageEntry[];
  emballage: CodeFluxStageEntry[];
};

export type CodeFluxTestLabo = {
  utilisateur: string | null;
  datePriseEchantillon: string | null;
  dateSaisie: string | null;
  nomLabo: string | null;
  dispositionQualite: string | null;
  sousDerogation: boolean | null;
  ph: number | null;
  densite: number | null;
  viscosite: number | null;
  degreAlcool: number | null;
  stabilite: string | null;
  couleur: string | null;
  odeur: string | null;
  texture: string | null;
  tauxHumidite: number | null;
  pressionAtmospherique: number | null;
  temperatureTest: number | null;
  motifDerogation: string | null;
  remarque: string | null;
};

// Avancement d'un code, meme sans "Fin programme" : ce qui est prevu, ce qui est fait et ce qu'il reste - par etape.
export type CodeFluxStatut = "Pas commence" | "En cours" | "Termine" | "Termine manuel";

export type CodeFluxEtape = {
  // Prevu (vrac en kg ; cartons pour Conditionnement ; cartons conditionnes pour Emballage), null = pas de quantite prevue
  prevu: number | null;
  fait: number;
  reste: number | null;
  statut: CodeFluxStatut;
};

export type CodeFluxAvancement = {
  statut: "Pas commence" | "En cours" | "Termine";
  vrac: CodeFluxEtape;
  conditionnement: CodeFluxEtape;
  emballage: CodeFluxEtape;
};

export type CodeFlux = {
  code: string;
  avancement: CodeFluxAvancement;
  // "MB" de la PL : le champ "Programme" de la ligne de programme (ex : "MB5371/AYOUB"), tel que saisi sur le Programme par ligne
  mb: string | null;
  pl: CodeFluxRef | null;
  pds: CodeFluxRef[];
  produit: string | null;
  // Une seule valeur par code (saisie sur le rapport Fabrication), pas une
  // par fournee - vient de production_rapports.date_peremption.
  datePeremption: string | null;
  testLabo: CodeFluxTestLabo | null;
  mpSources: CodeFluxMpSource[];
  production: CodeFluxProduction;
  entreeProduction: TraceEntreeProduction;
  sorties: TraceSortie[];
};

// Contexte partage (mouvements web + numerotation PL/PD charges UNE SEULE
// FOIS) pour tracer plusieurs codes sans refaire tourner
// fetchWebMouvementSourceRows/fetchPlCodeByGroupeId/fetchPdRefsBySourceGroupeId
// a chaque code - une meme page PL/PD peut avoir plusieurs codes (numero_lot
// splitte en plusieurs lots).
export type CodeFluxContext = {
  webRows: MouvementSourceRow[];
  mouvementInfoByRowId: Map<number, { code: string; groupeId: number }>;
  plCodeByGroupeId: Map<number, string>;
  pdRefsBySourceGroupeId: Map<number, { code: string; groupeId: number }[]>;
};

export async function buildCodeFluxContext(): Promise<CodeFluxContext> {
  const [webRows, plCodeByGroupeId, pdRefsBySourceGroupeId] = await Promise.all([
    fetchWebMouvementSourceRows(),
    fetchPlCodeByGroupeId(),
    fetchPdRefsBySourceGroupeId(),
  ]);
  return { webRows, mouvementInfoByRowId: await buildMouvementInfoByRowId(webRows), plCodeByGroupeId, pdRefsBySourceGroupeId };
}

type LigneProgrammeFlux = {
  id: number;
  groupe_id: number | null;
  produit: string | null;
  article_id: number | null;
  programe: string | null;
  numero_lot: string | null;
  numero_lot_detail: { code: string; qt_vrac: number | null; qt_carton: number | null }[] | null;
  qt_carton: number | null;
  vrac_a_fabriquer: number | null;
  programme_termine: boolean | null;
  vrac_termine: boolean | null;
  carton_termine: boolean | null;
  emballage_termine: boolean | null;
};

type LigneCodeTermine = { id: number; programme_ligne_id: number; code: string; stage: string };

const COLONNES_LIGNE_PROGRAMME_FLUX =
  "id, groupe_id, produit, article_id, programe, numero_lot, numero_lot_detail, qt_carton, vrac_a_fabriquer, programme_termine, vrac_termine, carton_termine, emballage_termine";

function cleProduitFlux(produit: string | null): string {
  return (produit ?? "").trim().replace(/\s+/g, " ").toUpperCase();
}

// Un MEME code peut avoir ete tire sur des produits DIFFERENTS (cas reel : BB0360 = "Creme PRECIOUS PERFECT 125grs" sur sa ligne du
// programme ET "CREME PRECIOUS PERFECT 250ML" sur une autre ligne de la meme chaine) : leurs cartons ne doivent pas s'additionner
// (246 au lieu de 200 + 50). Les lignes qui ont REELLEMENT travaille ce code (saisies Fabrication / Conditionnement / Emballage,
// ligne "code termine") sont regroupees par produit ; la ligne de depart reste la ligne de reference de SON groupe, qui passe en 1er.
// Une ligne qui porte le code sans aucune saisie ne cree jamais un produit a part : le flux ne montre que ce qui a ete tire.
async function grouperLignesParProduit(
  code: string,
  ligneDeBaseId: number,
  termineRows: LigneCodeTermine[]
): Promise<{ pl: LigneProgrammeFlux | null; ligneIds: number[] | undefined }[]> {
  const ids = new Set<number>([ligneDeBaseId]);
  // Lignes qui ont reellement travaille ce code (saisie ou "code termine") - la ligne de depart seule, sans rien, n'en fait pas partie
  const lignesTravaillees = new Set<number>();
  for (const t of termineRows) {
    ids.add(t.programme_ligne_id);
    lignesTravaillees.add(t.programme_ligne_id);
  }
  const saisies = await Promise.all(
    ["production_rapports", "production_carton_entries", "production_emballage_entries", "production_vrac_entries"].map((table) =>
      supabaseServer.from(table).select("programme_ligne_id").eq("code", code).limit(1000)
    )
  );
  for (const { data } of saisies) {
    for (const ligne of (data ?? []) as { programme_ligne_id: number | null }[]) {
      if (ligne.programme_ligne_id === null) continue;
      ids.add(ligne.programme_ligne_id);
      lignesTravaillees.add(ligne.programme_ligne_id);
    }
  }

  const { data: lignesData } = await supabaseServer
    .from("programme_lignes")
    .select(COLONNES_LIGNE_PROGRAMME_FLUX)
    .in("id", [...ids]);
  const lignes = (lignesData ?? []) as LigneProgrammeFlux[];
  // Ligne de depart introuvable (supprimee) : comportement d'avant, un seul flux sans ligne de programme, tout ce qui porte le code
  if (!lignes.some((ligne) => ligne.id === ligneDeBaseId)) return [{ pl: null, ligneIds: undefined }];

  // Une ligne sans article_id mais au nom d'un produit deja identifie ailleurs rejoint ce produit
  const articleParNom = new Map<string, number>();
  for (const ligne of lignes) {
    if (ligne.article_id !== null && ligne.produit) articleParNom.set(cleProduitFlux(ligne.produit), ligne.article_id);
  }
  const cleDeLaLigne = (ligne: LigneProgrammeFlux) => {
    const articleId = ligne.article_id ?? (ligne.produit ? articleParNom.get(cleProduitFlux(ligne.produit)) ?? null : null);
    return articleId !== null ? `article-${articleId}` : `produit-${cleProduitFlux(ligne.produit)}`;
  };

  const parProduit = new Map<string, LigneProgrammeFlux[]>();
  for (const ligne of lignes) {
    const cle = cleDeLaLigne(ligne);
    parProduit.set(cle, [...(parProduit.get(cle) ?? []), ligne]);
  }
  const cleBase = cleDeLaLigne(lignes.find((ligne) => ligne.id === ligneDeBaseId) as LigneProgrammeFlux);

  // Un produit dont aucune ligne n'a rien tire avec ce code (ex : la ligne du plan dit 250ml mais tout a ete tire sur le 500ml) n'a pas de
  // flux a montrer a cote de celui qui a travaille - on ne le garde que si AUCUN produit n'a travaille ce code.
  const entrees = [...parProduit.entries()];
  const aTravaille = entrees.filter(([, lignesDuProduit]) => lignesDuProduit.some((ligne) => lignesTravaillees.has(ligne.id)));
  const gardes = aTravaille.length > 0 ? aTravaille : entrees;

  return gardes
    .sort(([cleA, lignesA], [cleB, lignesB]) => {
      if (cleA === cleBase) return -1;
      if (cleB === cleBase) return 1;
      return Math.min(...lignesA.map((l) => l.id)) - Math.min(...lignesB.map((l) => l.id));
    })
    .map(([cle, lignesDuProduit]) => ({
      // Groupe de la ligne de depart : exactement la ligne d'avant. Autre produit : sa vraie ligne de programme (celle rattachee a un PL) d'abord.
      pl:
        cle === cleBase
          ? (lignesDuProduit.find((ligne) => ligne.id === ligneDeBaseId) ?? lignesDuProduit[0])
          : [...lignesDuProduit].sort((a, b) => Number(b.groupe_id !== null) - Number(a.groupe_id !== null) || a.id - b.id)[0],
      ligneIds: lignesDuProduit.map((ligne) => ligne.id),
    }));
}

// Flux de CHAQUE produit tire avec ce code (un seul le plus souvent). Page "Flux par Code" : un bloc par produit.
export async function fetchCodeFluxParProduit(codeRaw: string, ctx: CodeFluxContext): Promise<CodeFlux[]> {
  return fluxDuCode(codeRaw, ctx, true);
}

// Flux du code tel qu'il a toujours ete (pages PL / PD : un code = un bloc, sur la ligne de programme du code).
export async function fetchCodeFlux(codeRaw: string, ctx: CodeFluxContext): Promise<CodeFlux | null> {
  return (await fluxDuCode(codeRaw, ctx, false))[0] ?? null;
}

async function fluxDuCode(codeRaw: string, ctx: CodeFluxContext, tousLesProduits: boolean): Promise<CodeFlux[]> {
  const codeSaisi = codeRaw.trim();
  if (!codeSaisi) return [];

  // ilike sans wildcard = comparaison exacte insensible a la casse - un
  // utilisateur qui tape "aa4256" doit retrouver le code stocke "AA4256",
  // meme principe que matchesCode() dans lib/cout-reel-periode.ts.
  const { data: termineData } = await supabaseServer
    .from("production_code_termine")
    .select("id, programme_ligne_id, code, stage")
    .ilike("code", codeSaisi);
  const termineRows = (termineData ?? []) as LigneCodeTermine[];

  // Le vrai code stocke (casse exacte) - reutilise pour l'affichage et pour
  // matcher lots_stock.numero_lot plus bas (traceProduitFiniPourCode fait
  // deja sa propre comparaison insensible a la casse, mais autant retrouver
  // le libelle exact plutot que celui tape par l'utilisateur).
  let code: string;
  let programmeLigneId: number;
  if (termineRows.length > 0) {
    code = termineRows[0].code;
    programmeLigneId = termineRows[0].programme_ligne_id;
  } else {
    const trouve = await retrouverLigneDuCode(codeSaisi);
    if (!trouve) return [];
    code = trouve.code;
    programmeLigneId = trouve.programmeLigneId;
  }

  // Pages PL / PD : exactement le flux d'avant (la ligne du code, tout ce qui porte le code) - le decoupage par produit n'est que dans "Flux par Code"
  if (!tousLesProduits) {
    const { data: plData } = await supabaseServer
      .from("programme_lignes")
      .select(COLONNES_LIGNE_PROGRAMME_FLUX)
      .eq("id", programmeLigneId)
      .maybeSingle();
    return [await construireFluxCode(code, plData as LigneProgrammeFlux | null, undefined, termineRows, ctx)];
  }

  const groupes = await grouperLignesParProduit(code, programmeLigneId, termineRows);
  return Promise.all(
    groupes.map(({ pl, ligneIds }) =>
      construireFluxCode(
        code,
        pl,
        ligneIds,
        ligneIds ? termineRows.filter((t) => ligneIds.includes(t.programme_ligne_id)) : termineRows,
        ctx
      )
    )
  );
}

// ligneIds : les lignes de programme de CE produit (undefined = pas de decoupage, tout ce qui porte le code)
async function construireFluxCode(
  code: string,
  pl: LigneProgrammeFlux | null,
  ligneIds: number[] | undefined,
  termineRows: LigneCodeTermine[],
  ctx: CodeFluxContext
): Promise<CodeFlux> {
  // MB de la PL = champ libre "Programme" de la ligne (ex : "MB5371/AYOUB") ; vide = pas de MB
  const mb = pl?.programe?.trim() ? pl.programe.trim() : null;

  const plRef: CodeFluxRef | null =
    pl?.groupe_id != null
      ? { label: ctx.plCodeByGroupeId.get(pl.groupe_id) ?? `PL-${pl.groupe_id}`, href: `/historique-programme/${pl.groupe_id}` }
      : null;
  const pds: CodeFluxRef[] =
    pl?.groupe_id != null
      ? (ctx.pdRefsBySourceGroupeId.get(pl.groupe_id) ?? []).map((ref) => ({
          label: ref.code,
          href: `/historique-programme-dispatcher/${ref.groupeId}`,
        }))
      : [];

  // Les reservations de matiere premiere sont rattachees a une ligne "code termine" : sans elle, pas de matiere reservee a montrer
  const { data: reserveData } =
    termineRows.length > 0
      ? await supabaseServer
          .from("production_mp_reserve")
          .select("article_mp_id, depot_id, numero_lot, quantite_initiale")
          .in(
            "production_code_termine_id",
            termineRows.map((t) => t.id)
          )
      : { data: [] };
  const reserves = (reserveData ?? []) as {
    article_mp_id: number;
    depot_id: number;
    numero_lot: string | null;
    quantite_initiale: number;
  }[];

  const parCle = new Map<string, { articleMpId: number; depotId: number; numeroLot: string | null; quantite: number }>();
  for (const r of reserves) {
    const key = `${r.article_mp_id}::${r.depot_id}::${r.numero_lot ?? ""}`;
    const existing = parCle.get(key);
    if (existing) existing.quantite += Number(r.quantite_initiale ?? 0);
    else
      parCle.set(key, {
        articleMpId: r.article_mp_id,
        depotId: r.depot_id,
        numeroLot: r.numero_lot,
        quantite: Number(r.quantite_initiale ?? 0),
      });
  }

  const mpSources: CodeFluxMpSource[] = [];
  for (const { articleMpId, depotId, numeroLot, quantite } of parCle.values()) {
    // "ancien_lot" est un numero place-holder pour du stock migre sans vrai
    // lot (voir fetchTosPourArticleLotDepot plus haut) - jamais une clef de
    // recherche valable sur lots_stock_matiere_premiere.
    const rechercherPeremption = numeroLot && numeroLot !== "ancien_lot";
    const [{ data: articleData }, { data: depotData }, tos, { data: lotStockData }] = await Promise.all([
      supabaseServer.from("articles_matiere_premiere").select("nom_article").eq("id", articleMpId).maybeSingle(),
      supabaseServer.from("depots").select("nom").eq("id", depotId).maybeSingle(),
      fetchTosPourArticleLotDepot(articleMpId, numeroLot, depotId, pl?.groupe_id ?? null),
      rechercherPeremption
        ? supabaseServer
            .from("lots_stock_matiere_premiere")
            .select("date_expiration")
            .eq("article_id", articleMpId)
            .eq("numero_lot", numeroLot)
            .not("date_expiration", "is", null)
            .order("date_expiration", { ascending: false })
            .limit(1)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    const articleNom = (articleData as { nom_article: string } | null)?.nom_article ?? `#${articleMpId}`;

    mpSources.push({
      articleNom,
      numeroLot,
      datePeremption: (lotStockData as { date_expiration: string } | null)?.date_expiration ?? null,
      estConditionnement: estArticleConditionnement(articleNom),
      depotNom: (depotData as { nom: string } | null)?.nom ?? `#${depotId}`,
      quantiteReservee: quantite,
      tos,
    });
  }

  const { entreeProduction, sorties } = traceProduitFiniPourCode(ctx.webRows, ctx.mouvementInfoByRowId, pl?.article_id, code);
  const { production, datePeremption, testLabo } = await fetchProductionParCode(code, ligneIds);

  const avancement = calculerAvancement(code, pl, production, new Set(termineRows.map((ligne) => ligne.stage)));

  return {
    code,
    avancement,
    mb,
    pl: plRef,
    pds,
    produit: pl?.produit ?? null,
    datePeremption,
    testLabo,
    mpSources,
    production,
    entreeProduction,
    sorties,
  };
}
