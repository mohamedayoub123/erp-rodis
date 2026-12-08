import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { ExportManqueButton } from "./export-manque-button";
import type { SectionManque } from "@/lib/classeur-manque-articles";
import { calculerCartonsAProduireGlobal } from "@/lib/composants-conditionnement";
import { calculerDeductionTiProgrammes, type DeductionTiMp } from "@/lib/ti-programmes";
import { lireArrivagesMp } from "@/lib/besoin-proforma-lectures";
import {
  rangTypeConditionnement,
  typeConditionnement,
  type Arrivages,
} from "@/lib/besoin-conditionnement-proforma";
import { fetchStockActuelMpDepotE, type StockActuelMpRow } from "../../../stock/matiere-premiere/rapport/capacite-conditionnement/capacite-lib";
import { round } from "@/lib/arrondi";
import {
  cleGamme,
  fetchAll,
  type ArticleRow,
  type RecetteLigneRow,
  type ManqueRow,
  estMatierePremiereChimique,
  type SansFormuleRow,
  lignesPourExcel,
} from "./donnees";
import { ManqueSection, SansFormuleSection } from "./sections";

type SearchParams = Promise<{ sousFamille?: string | string[]; gamme?: string | string[] }>;

export default async function ManqueArticlesPage({ searchParams }: { searchParams: SearchParams }) {
  noStore();
  const params = await searchParams;
  const sousFamilleFilter = new Set(
    Array.isArray(params.sousFamille) ? params.sousFamille : params.sousFamille ? [params.sousFamille] : []
  );
  // Filtre Gamme : le besoin ne compte que les commandes des articles finis de ces gammes (le stock Depot E reste le meme) ; sans filtre, toutes
  const gammeFilter = new Set(
    (Array.isArray(params.gamme) ? params.gamme : params.gamme ? [params.gamme] : []).map((gamme) => cleGamme(gamme))
  );
  const gammeActive = gammeFilter.size > 0;

  // Meme calcul que les colonnes "articles de conditionnement" du Tableau de commande (lib/composants-conditionnement.ts) : toutes les
  // commandes non livrees (En cours, Stand, BL transforme), cartons A PRODUIRE = commande - stock produit fini ("comme la page Stock", les
  // articles du meme nom partagent leur stock) - programmes deja en cours (Qt en cours de Conditionnement : emballe pas encore en stock + reste
  // a conditionner / emballer), puis recette x cartons a produire / quantite de recette de base. Avant, cette page avait son propre calcul (stock
  // PF et programmes lus autrement, article par article) et ne montrait pas des manques que le Tableau de commande montrait.
  const { rows: articlesTous, error: articlesTousError } = await fetchAll<{
    id: number;
    nom_article: string | null;
    nature: string | null;
    gamme: string | null;
  }>("articles", "id, nom_article, nature, gamme");

  let cartonsParId = new Map<number, number>();
  // aProduire : cartons a produire apres TOUT le programme en cours (vrac / matieres premieres chimiques) ; aProduireConditionnement : cartons
  // dont les articles de conditionnement (flacon, capsule, etiquette...) restent a couvrir - un programme en cours ne fait pas disparaitre ce
  // besoin tant que l'article n'est pas consomme, seuls les cartons deja emballes sont deduits
  let aProduire: (articleId: number) => number = () => 0;
  let aProduireConditionnement: (articleId: number) => number = () => 0;
  let calculError: string | null = null;
  try {
    const calcul = await calculerCartonsAProduireGlobal(
      articlesTous.map((article) => ({ id: article.id, nom_article: article.nom_article, nature: article.nature }))
    );
    cartonsParId = calcul.cartonsParId;
    aProduire = calcul.aProduire;
    aProduireConditionnement = calcul.aProduireConditionnement;
  } catch (e) {
    calculError = e instanceof Error ? e.message : "Calcul des cartons a produire impossible.";
  }
  const quantiteParArticle = cartonsParId;
  // Gammes proposees : celles des articles commandes (une gamme ecrite de plusieurs facons n'est proposee qu'une fois)
  const gammeParArticle = new Map(articlesTous.map((article) => [article.id, cleGamme(article.gamme)]));
  const gammeOptions = [...new Set([...quantiteParArticle.keys()].map((id) => gammeParArticle.get(id) ?? "SANS GAMME"))].sort((a, b) =>
    a.localeCompare(b, "fr", { sensitivity: "base", numeric: true })
  );
  const articleDansLaGamme = (articleId: number) => !gammeActive || gammeFilter.has(gammeParArticle.get(articleId) ?? "SANS GAMME");
  const finishedArticleIds = [...quantiteParArticle.keys()].filter(articleDansLaGamme);

  const { rows: articlesFinisRaw, error: articlesFinisError } =
    finishedArticleIds.length > 0
      ? await fetchAll<ArticleRow>(
          "articles",
          "id, nom_article, nature, quantite_recette_base, vrac_article_id, vrac_quantite_recette, contenance, piece_par_carton",
          (q) => q.in("id", finishedArticleIds)
        )
      : { rows: [] as ArticleRow[], error: null };

  const vracArticleIds = [...new Set(articlesFinisRaw.map((a) => a.vrac_article_id).filter((id): id is number => !!id))];
  const { rows: articlesVracRaw, error: articlesVracError } =
    vracArticleIds.length > 0
      ? await fetchAll<ArticleRow>(
          "articles",
          "id, nom_article, nature, quantite_recette_base, vrac_article_id, vrac_quantite_recette, contenance, piece_par_carton",
          (q) => q.in("id", vracArticleIds)
        )
      : { rows: [] as ArticleRow[], error: null };

  const articleById = new Map([...articlesFinisRaw, ...articlesVracRaw].map((a) => [a.id, a]));
  const recetteArticleIds = [...new Set([...finishedArticleIds, ...vracArticleIds])];
  const { rows: recettes, error: recettesError } =
    recetteArticleIds.length > 0
      ? await fetchAll<RecetteLigneRow>("recettes_pf", "article_pf_id, article_mp_id, quantite", (q) =>
          q.in("article_pf_id", recetteArticleIds)
        )
      : { rows: [] as RecetteLigneRow[], error: null };

  // Besoin en MP/Conditionnement = quantite de la recette x (cartons a produire / quantite_recette_base de l'article calibre). Comme le
  // Tableau de commande, un article dont la quantite de recette de base est absente n'est pas calcule : il est signale plus bas dans la liste
  // "Articles sans formule de conditionnement" (au lieu de compter la recette pour 1 carton).
  const besoinParMp = new Map<number, number>();
  // Gammes des articles finis qui ont besoin de chaque article (colonne Gamme de l'Excel) : un flacon peut servir a plusieurs gammes
  const gammesParMp = new Map<number, Set<string>>();
  const noterGamme = (mpId: number, articleId: number) => {
    const gammes = gammesParMp.get(mpId) ?? new Set<string>();
    gammes.add(gammeParArticle.get(articleId) ?? "SANS GAMME");
    gammesParMp.set(mpId, gammes);
  };
  // Besoin des articles de conditionnement avant la deduction des TI (voir plus bas)
  const besoinConditionnementParMp = new Map<number, number>();
  for (const articleId of finishedArticleIds) {
    const article = articleById.get(articleId);
    const totalCartonsNet = aProduire(articleId);
    const cartonsConditionnement = aProduireConditionnement(articleId);
    if (totalCartonsNet <= 0.000001 && cartonsConditionnement <= 0.000001) continue;
    if (!(Number(article?.quantite_recette_base ?? 0) > 0)) continue;

    // Articles de conditionnement (recette de l'article fini) : cartons dont le conditionnement reste a couvrir
    const ratioCarton = cartonsConditionnement / Number(article?.quantite_recette_base);
    if (cartonsConditionnement > 0.000001) {
      for (const r of recettes.filter((r) => r.article_pf_id === articleId && Number(r.quantite) > 0)) {
        besoinConditionnementParMp.set(r.article_mp_id, (besoinConditionnementParMp.get(r.article_mp_id) ?? 0) + r.quantite * ratioCarton);
        noterGamme(r.article_mp_id, articleId);
      }
    }

    // Vrac (matieres premieres chimiques de la recette de fabrication) : cartons a produire apres tout le programme en cours
    if (totalCartonsNet > 0.000001 && article?.vrac_article_id) {
      const vracArticle = articleById.get(article.vrac_article_id);
      // Meme repli "auto" que la page Recette Conditionnement : sans
      // vrac_quantite_recette saisi a la main, le vrac necessaire se
      // deduit de contenance x piece_par_carton x quantite_recette_base.
      const qtVracAuto =
        article.contenance && article.piece_par_carton
          ? (article.quantite_recette_base || 1) * article.piece_par_carton * article.contenance
          : null;
      const qtVracParBase = article.vrac_quantite_recette ?? qtVracAuto ?? 0;
      const vracParCarton = qtVracParBase / (article.quantite_recette_base || 1);
      const vracNecessaireTotal = vracParCarton * totalCartonsNet;
      const ratioVrac = vracNecessaireTotal / (vracArticle?.quantite_recette_base || 1);
      for (const r of recettes.filter((r) => r.article_pf_id === article.vrac_article_id)) {
        besoinParMp.set(r.article_mp_id, (besoinParMp.get(r.article_mp_id) ?? 0) + r.quantite * ratioVrac);
        noterGamme(r.article_mp_id, articleId);
      }
    }
  }

  // TI deja faits (Depot E vers Depot B) pour les programmes en cours : ce qui est deja sorti pour un programme et pas encore consomme est deduit
  // du besoin des articles de conditionnement (flacon, capsule...), jamais plus que le besoin (voir lib/ti-programmes.ts). Un souci de lecture ne
  // bloque pas la page : le besoin est alors montre sans cette deduction (le manque ne peut qu'etre surestime, jamais cache).
  let tiParMp = new Map<number, DeductionTiMp>();
  let tiIndisponible = false;
  try {
    // avec un filtre Gamme : seuls les programmes des articles de ces gammes comptent pour la deduction
    tiParMp = await calculerDeductionTiProgrammes(gammeActive ? { articleIds: new Set(finishedArticleIds) } : undefined);
  } catch {
    tiIndisponible = true;
  }
  for (const [mpId, besoinBrut] of besoinConditionnementParMp) {
    const net = besoinBrut - Math.min(tiParMp.get(mpId)?.deduction ?? 0, besoinBrut);
    besoinParMp.set(mpId, (besoinParMp.get(mpId) ?? 0) + net);
  }

  const mpIds = [...besoinParMp.keys()];
  const [stockRows, { rows: sousFamilleRows, error: sousFamilleError }] = await Promise.all([
    mpIds.length > 0 ? fetchStockActuelMpDepotE() : Promise.resolve([] as StockActuelMpRow[]),
    mpIds.length > 0
      ? fetchAll<{ id: number; sous_famille: string | null }>("articles_matiere_premiere", "id, sous_famille", (q) =>
          q.in("id", mpIds)
        )
      : Promise.resolve({ rows: [] as { id: number; sous_famille: string | null }[], error: null }),
  ]);
  const stockById = new Map(stockRows.map((s) => [s.article_id, s]));
  const sousFamilleById = new Map(sousFamilleRows.map((s) => [s.id, s.sous_famille]));

  const manqueMpToutes: ManqueRow[] = [];
  const manqueConditionnementToutes: ManqueRow[] = [];
  // Rang de chaque article de conditionnement : d'abord tous les PLASTIQUES, puis les COSMETIQUES, puis les autres (voir rangTypeConditionnement)
  const rangConditionnement = new Map<number, number>();
  for (const mpId of mpIds) {
    const stockInfo = stockById.get(mpId);
    const besoin = besoinParMp.get(mpId) ?? 0;
    const stock = stockInfo?.stock_actuel ?? 0;
    const manqueBrut = besoin - stock;
    if (manqueBrut <= 0.001) continue;

    const estChimique = estMatierePremiereChimique(stockInfo?.categorie ?? null);
    // Article de conditionnement = piece entiere, jamais une fraction -
    // meme regle que autoCreateTransferOrdersAction (categorieSousGroupe).
    const row: ManqueRow = {
      id: mpId,
      nom: stockInfo?.nom_article ?? `Article #${mpId}`,
      sousFamille: sousFamilleById.get(mpId)?.trim() || "-",
      unite: stockInfo?.unite ?? "-",
      besoin: round(besoin),
      stock: round(stock),
      manque: estChimique ? round(manqueBrut) : Math.ceil(manqueBrut),
      commandes: [],
      commandeTotal: 0,
      imports: [],
      importTotal: 0,
      gammes: [...(gammesParMp.get(mpId) ?? [])].sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base", numeric: true })),
    };
    (estChimique ? manqueMpToutes : manqueConditionnementToutes).push(row);
    if (!estChimique) rangConditionnement.set(mpId, rangTypeConditionnement(typeConditionnement(stockInfo?.categorie)));
  }

  // Commandes (BC) en cours et imports en transit des articles en manque : quantite, date du BC et date de reception prevue des imports. Un souci
  // de lecture ne bloque pas la page : on le signale seulement (les colonnes restent vides).
  let arrivagesIndisponibles = false;
  let arrivages: Arrivages = { commandesParMp: new Map(), importsParMp: new Map() };
  try {
    arrivages = await lireArrivagesMp([...manqueMpToutes, ...manqueConditionnementToutes].map((row) => row.id));
  } catch {
    arrivagesIndisponibles = true;
  }
  for (const row of [...manqueMpToutes, ...manqueConditionnementToutes]) {
    row.commandes = [...(arrivages.commandesParMp.get(row.id) ?? [])].sort((a, b) => b.quantite - a.quantite);
    row.imports = [...(arrivages.importsParMp.get(row.id) ?? [])].sort((a, b) => b.quantite - a.quantite);
    row.commandeTotal = row.commandes.reduce((somme, commande) => somme + commande.quantite, 0);
    row.importTotal = row.imports.reduce((somme, transit) => somme + transit.quantite, 0);
  }

  manqueMpToutes.sort((a, b) => a.nom.localeCompare(b.nom, "fr", { sensitivity: "base" }));
  manqueConditionnementToutes.sort(
    (a, b) =>
      (rangConditionnement.get(a.id) ?? 2) - (rangConditionnement.get(b.id) ?? 2) ||
      a.nom.localeCompare(b.nom, "fr", { sensitivity: "base" })
  );

  // Articles finis sans formule de conditionnement (Recette Conditionnement : aucune ligne avec une quantite > 0), ou avec une formule mais sans
  // quantite de recette de base (non calcules, voir plus haut). Ceux qui ont des commandes en cours d'abord : leur besoin en sleeve, capsule...
  // n'est pas dans les manques ci-dessus.
  const { rows: toutesRecettes, error: toutesRecettesError } = await fetchAll<{ article_pf_id: number; quantite: number | null }>(
    "recettes_pf",
    "id, article_pf_id, quantite"
  );
  const avecFormule = new Set(toutesRecettes.filter((r) => Number(r.quantite ?? 0) > 0).map((r) => r.article_pf_id));
  const sansFormule: SansFormuleRow[] = [];
  for (const article of articlesTous) {
    if (article.nature === "vrac") continue;
    // avec un filtre Gamme : seulement les articles de ces gammes
    if (!articleDansLaGamme(article.id)) continue;
    const commande = quantiteParArticle.get(article.id) ?? 0;
    let motif: string | null = null;
    if (!avecFormule.has(article.id)) motif = "Pas de formule de conditionnement";
    else if (commande > 0 && !(Number(articleById.get(article.id)?.quantite_recette_base ?? 0) > 0)) {
      motif = "Formule sans quantite de recette de base";
    }
    if (!motif) continue;
    sansFormule.push({
      id: article.id,
      nom: article.nom_article ?? `Article #${article.id}`,
      gamme: article.gamme?.trim() || "-",
      commande: round(commande, 2),
      aProduire: round(aProduireConditionnement(article.id), 2),
      motif,
    });
  }
  sansFormule.sort(
    (a, b) => b.commande - a.commande || a.nom.localeCompare(b.nom, "fr", { sensitivity: "base", numeric: true })
  );
  const sansFormuleAvecCommande = sansFormule.filter((row) => row.commande > 0);
  const sansFormuleSansCommande = sansFormule.filter((row) => row.commande <= 0);

  // Options du filtre "Sous famille" - uniquement les valeurs qui
  // apparaissent reellement parmi les manques trouves (pas tout le
  // catalogue), meme principe que buildOptions() ailleurs dans l'app.
  const sousFamilleOptions = [
    ...new Set([...manqueMpToutes, ...manqueConditionnementToutes].map((r) => r.sousFamille)),
  ].sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }));

  const manqueMp =
    sousFamilleFilter.size > 0 ? manqueMpToutes.filter((r) => sousFamilleFilter.has(r.sousFamille)) : manqueMpToutes;
  const manqueConditionnement =
    sousFamilleFilter.size > 0
      ? manqueConditionnementToutes.filter((r) => sousFamilleFilter.has(r.sousFamille))
      : manqueConditionnementToutes;

  const errorMessage =
    articlesTousError?.message ||
    calculError ||
    articlesFinisError?.message ||
    articlesVracError?.message ||
    recettesError?.message ||
    toutesRecettesError?.message ||
    sousFamilleError?.message ||
    null;

  const aucunManqueDuTout = !errorMessage && manqueMpToutes.length === 0 && manqueConditionnementToutes.length === 0;
  const aucunManqueApresFiltre =
    !errorMessage && !aucunManqueDuTout && manqueMp.length === 0 && manqueConditionnement.length === 0;
  const dateDuJour = new Date().toISOString().slice(0, 10);
  // Filtres Gamme / Sous famille rappeles dans l'Excel (vide = aucun filtre) : l'export contient exactement les lignes affichees
  const filtresTexte = [
    gammeActive ? `Gamme : ${[...gammeFilter].join(", ")} (besoin des commandes de ces gammes seulement)` : "",
    sousFamilleFilter.size > 0 ? `Sous famille : ${[...sousFamilleFilter].join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(" - ");
  // UN SEUL fichier Excel pour la page : les deux tableaux (matiere premiere puis conditionnement) l'un sous l'autre, voir lib/classeur-manque-articles.ts
  const sectionsExcel: SectionManque[] = [
    { titre: "Manque - Matiere Premiere", lignes: lignesPourExcel(manqueMp) },
    { titre: "Manque - Conditionnement", lignes: lignesPourExcel(manqueConditionnement) },
  ];
  const excelDisponible = !errorMessage && manqueMp.length + manqueConditionnement.length > 0;

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#edf8ff_0%,#f8fcff_48%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">ERP Rodis</p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">Manque Articles</h1>
              <p className="mt-2 text-sm text-slate-600">
                Meme calcul que le Tableau de commande : toutes les commandes en cours, BL transforme ou stand, cartons encore a produire passes
                dans les recettes de fabrication et de conditionnement, compares au stock actuel Depot E. Pour les articles de conditionnement
                (flacon, capsule, etiquette...), un programme en cours ne fait pas disparaitre le besoin : seuls le stock produit fini, les
                cartons deja emballes et les TI deja faits de Depot E vers Depot B pour les programmes en cours (retrouves par le numero MB du
                programme, dans la remarque du TO) sont deduits de la demande. Seuls les articles en manque sont affiches, avec les commandes (BC) et les imports
                en cours (quantite, date du BC, date de reception prevue). Avec un filtre Gamme, le besoin ne compte que les commandes des
                articles de ces gammes (le stock Depot E reste le meme). L&apos;icone Excel exporte les deux tableaux dans un seul fichier. Les
                articles sans formule de conditionnement sont listes en bas de page.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/production/rapport" label="Retour rapport" />
              <RefreshButton />
              {excelDisponible ? (
                <ExportManqueButton
                  donnees={{ titre: "Manque Articles", filtres: filtresTexte, sections: sectionsExcel }}
                  nomFichier={`manque-articles-${dateDuJour}.xlsx`}
                />
              ) : null}
            </div>
          </div>
        </section>

        {sousFamilleOptions.length > 0 || gammeOptions.length > 0 ? (
          <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <form className="grid gap-3">
              {gammeOptions.length > 0 ? (
                <>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Gamme</p>
                  <div className="flex flex-wrap gap-3">
                    {gammeOptions.map((option) => (
                      <label
                        key={option}
                        className="flex items-center gap-2 rounded-2xl border border-slate-200 px-4 py-2 text-sm text-slate-700"
                      >
                        <input type="checkbox" name="gamme" value={option} defaultChecked={gammeFilter.has(option)} />
                        {option}
                      </label>
                    ))}
                  </div>
                </>
              ) : null}
              {sousFamilleOptions.length > 0 ? (
                <>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Sous famille</p>
                  <div className="flex flex-wrap gap-3">
                    {sousFamilleOptions.map((option) => (
                      <label
                        key={option}
                        className="flex items-center gap-2 rounded-2xl border border-slate-200 px-4 py-2 text-sm text-slate-700"
                      >
                        <input
                          type="checkbox"
                          name="sousFamille"
                          value={option}
                          defaultChecked={sousFamilleFilter.has(option)}
                        />
                        {option}
                      </label>
                    ))}
                  </div>
                </>
              ) : null}
              <div className="flex items-center gap-3">
                <button
                  type="submit"
                  className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white"
                >
                  Filtrer
                </button>
                {sousFamilleFilter.size > 0 || gammeActive ? (
                  <Link
                    href="/production/rapport/manque-articles"
                    className="rounded-2xl border border-slate-200 px-5 py-3 text-center text-sm font-semibold text-slate-700"
                  >
                    Effacer
                  </Link>
                ) : null}
              </div>
            </form>
          </section>
        ) : null}

        {errorMessage ? (
          <div className="rounded-[1.75rem] border border-red-200 bg-red-50 px-6 py-4 text-sm font-medium text-red-700">
            {errorMessage}
          </div>
        ) : aucunManqueDuTout ? (
          <div className="rounded-[1.75rem] border border-emerald-200 bg-emerald-50 px-6 py-4 text-sm font-semibold text-emerald-800">
            Aucun manque - le stock Depot E couvre tout le besoin des commandes en cours.
          </div>
        ) : aucunManqueApresFiltre ? (
          <div className="rounded-[1.75rem] border border-amber-200 bg-amber-50 px-6 py-4 text-sm font-semibold text-amber-800">
            Aucun manque pour les filtres selectionnes.
          </div>
        ) : (
          <>
            {arrivagesIndisponibles ? (
              <div className="rounded-[1.75rem] border border-amber-200 bg-amber-50 px-6 py-4 text-sm font-medium text-amber-800">
                Les commandes (BC) et les imports en cours n&apos;ont pas pu etre lus : les colonnes BC / Import sont vides. Recharge la page.
              </div>
            ) : null}
            {tiIndisponible ? (
              <div className="rounded-[1.75rem] border border-amber-200 bg-amber-50 px-6 py-4 text-sm font-medium text-amber-800">
                Les TI deja faits pour les programmes n&apos;ont pas pu etre lus : le besoin est montre sans les deduire (le manque peut etre trop
                grand). Recharge la page.
              </div>
            ) : null}
            <ManqueSection title="Manque - Matiere Premiere" rows={manqueMp} />
            <ManqueSection title="Manque - Conditionnement" rows={manqueConditionnement} />
          </>
        )}

        {!errorMessage ? (
          <SansFormuleSection
            avecCommande={sansFormuleAvecCommande}
            sansCommande={sansFormuleSansCommande}
            fichier={`articles-sans-formule-conditionnement-${dateDuJour}.xlsx`}
          />
        ) : null}
      </div>
    </main>
  );
}
