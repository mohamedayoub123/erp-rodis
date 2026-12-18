import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { calculerCartonsAProduireGlobal } from "@/lib/composants-conditionnement";
import { pdsDesArticles } from "@/lib/programme-en-cours-par-pd";
import { LienParType } from "../lien-par-type";
import { TableauStockRestant, type LigneStockRestant } from "./tableau-stock-restant";
import { formaterNombre } from "@/lib/formats";
import { arrondi2 } from "@/lib/arrondi";
import { lireArticles } from "./lectures";
import { TOUS, cleType, libelleType, COULEURS_TYPE } from "../types-article";
import { gammesDesArticles, libelleGamme } from "../gammes-article";

// STOCK RESTANT par TYPE de produit fini (champ "Type" de la fiche article : hydratant, clarifiant, gel douche, pommade...) OU par GAMME (les familles du
// Tableau de commandes : White Secret, Precious Perfect, Elixir... voir gammes-article.ts) : on choisit le type ou la gamme, la page
// donne tous les articles qui sont commandes avec DEUX colonnes seulement - le Stock (stock PF) et le Stock restant = ce qui restera en stock
// apres les commandes ET apres les programmes en cours (stock + programme en cours - commande, negatif = il manquera). Meme calcul et memes articles que la
// page Commandes par type (lib/composants-conditionnement.ts), SAUF les commandes Stand qui ne comptent pas (rien n'est fabrique pour elles, comme dans la
// planification automatique) : commandes non livrees En cours et BL transforme, stock PF comme la page
// Stock (les articles du meme nom partagent leur stock), programme en cours = emballe pas encore en stock + reste a conditionner / emballer (cartons entiers).
// Le filtre "Programme en cours : PD" (app/tableau-commandes/filtre-pd.tsx) choisit les PD dont le programme en cours compte : seuls les PD qui
// contiennent des articles du type choisi sont proposes (lib/programme-en-cours-par-pd.ts).

type SearchParams = Promise<{ type?: string; gamme?: string }>;

type DetailArticle = { cle: string; nom: string; commande: number };

export default async function StockRestantParTypePage({ searchParams }: { searchParams: SearchParams }) {
  noStore();
  const params = await searchParams;
  // Une gamme choisie l'emporte : on regarde le stock par type OU par gamme, jamais les deux a la fois
  const gammeChoisie = String(params.gamme || "").trim();
  const typeChoisi = gammeChoisie ? "" : String(params.type || "").trim();

  const { rows: articlesTous, error: articlesErreur } = await lireArticles();
  const articlesFinis = articlesTous.filter((article) => article.nature !== "vrac");
  const articleParId = new Map(articlesFinis.map((article) => [article.id, article]));
  const exemplesDeType = new Map<string, string>();
  for (const article of articlesFinis) {
    const type = (article.type_article ?? "").trim();
    if (type && !exemplesDeType.has(type.toLowerCase())) exemplesDeType.set(type.toLowerCase(), type);
  }

  const gammeParId = gammesDesArticles(articlesFinis);

  // Les articles du type ou de la gamme choisis (ou tous les types) : seul le stock de ceux-la est lu
  const idsDuType = new Set(
    articlesFinis
      .filter((article) =>
        gammeChoisie
          ? gammeParId.get(article.id) === gammeChoisie
          : typeChoisi === TOUS || (typeChoisi !== "" && cleType(article.type_article) === typeChoisi)
      )
      .map((article) => article.id)
  );

  let calcul: Awaited<ReturnType<typeof calculerCartonsAProduireGlobal>> | null = null;
  let calculErreur: string | null = null;
  try {
    calcul = await calculerCartonsAProduireGlobal(
      articlesTous.map((article) => ({ id: article.id, nom_article: article.nom_article, nature: article.nature })),
      { articleIds: idsDuType, parPd: true, sansStand: true }
    );
  } catch (e) {
    calculErreur = e instanceof Error ? e.message : "Calcul impossible.";
  }
  const erreur = articlesErreur || calculErreur;

  // Resume par type et par gamme : articles commandes et cartons commandes (commandes non livrees, sans les Stand)
  const resumeParType = new Map<string, { articles: Set<number>; cartons: number }>();
  const resumeParGamme = new Map<string, { articles: Set<number>; cartons: number }>();
  // Detail du type choisi, une ligne par NOM d'article (les articles du meme nom partagent stock et programmes)
  const detailParCle = new Map<string, DetailArticle>();
  for (const ligne of calcul?.lignes ?? []) {
    const article = ligne.article_id ? articleParId.get(ligne.article_id) : undefined;
    const cartons = Number(ligne.quantite_demandee ?? 0);
    if (!article || !(cartons > 0)) continue;
    const type = cleType(article.type_article);

    const resume = resumeParType.get(type) ?? { articles: new Set<number>(), cartons: 0 };
    resume.articles.add(article.id);
    resume.cartons += cartons;
    resumeParType.set(type, resume);

    const gamme = gammeParId.get(article.id) ?? "";
    const resumeGamme = resumeParGamme.get(gamme) ?? { articles: new Set<number>(), cartons: 0 };
    resumeGamme.articles.add(article.id);
    resumeGamme.cartons += cartons;
    resumeParGamme.set(gamme, resumeGamme);

    if (!idsDuType.has(article.id)) continue;
    const cle = calcul?.cleParId.get(article.id) ?? String(article.id);
    const detail = detailParCle.get(cle) ?? { cle, nom: article.nom_article ?? `Article #${article.id}`, commande: 0 };
    detail.commande += cartons;
    detailParCle.set(cle, detail);
  }

  const types = [...resumeParType.entries()].sort((a, b) => b[1].cartons - a[1].cartons);
  const gammes = [...resumeParGamme.entries()].sort((a, b) => b[1].cartons - a[1].cartons);
  const lignes: LigneStockRestant[] = [...detailParCle.values()]
    .map((detail) => {
      const stock = calcul?.stockPfParNom.get(detail.cle) ?? 0;
      // Programme en cours en cartons ENTIERS (comme Commandes par type)
      const enCours = Math.round(calcul?.qtEnCoursParNom.get(detail.cle) ?? 0);
      const commande = arrondi2(detail.commande);
      return {
        cle: detail.cle,
        nom: detail.nom,
        stock,
        enCours,
        // le meme programme en cours, reparti entre les PD (filtre "Programme en cours : PD")
        enCoursParPd: calcul?.enCoursParPd.get(detail.cle) ?? {},
        commande,
        apres: arrondi2(stock + enCours - commande),
      };
    })
    .filter((ligne) => ligne.commande > 0)
    .sort((a, b) => a.nom.localeCompare(b.nom, "fr", { sensitivity: "base", numeric: true }));
  // Les PD proposes dans le filtre : ceux qui contiennent des articles du type choisi (commandes ou non) avec du programme en cours
  const pdsDuType = pdsDesArticles(
    [...idsDuType].map((id) => calcul?.cleParId.get(id) ?? ""),
    calcul?.enCoursParPd ?? new Map()
  );
  const titreType = gammeChoisie
    ? `Gamme ${libelleGamme(gammeChoisie)}`
    : typeChoisi === TOUS
      ? "Tous les types"
      : libelleType(typeChoisi, exemplesDeType);
  const choix = gammeChoisie || typeChoisi;
  const dateDuJour = new Date().toISOString().slice(0, 10);
  const nomFichierChoix = gammeChoisie
    ? `stock-restant-par-gamme-${gammeChoisie.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "")}-${dateDuJour}.xlsx`
    : `stock-restant-par-type-${typeChoisi === TOUS ? "tous" : typeChoisi.replace(/[^a-z0-9]+/gi, "-")}-${dateDuJour}.xlsx`;

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#f4efe5_0%,#fbf8f2_45%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-blue-700">Gestion Stock PF</p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">Stock restant par type ou par gamme de produit fini</h1>
              <p className="mt-2 max-w-3xl text-sm text-slate-600">
                Choisis un type ou une gamme : tous les articles qui sont commandes (commandes non livrees : en cours, BL transforme ; les commandes Stand ne
                comptent pas), avec seulement le stock et le stock restant apres les commandes ET apres les programmes en cours (stock + programme en
                cours - commande). Meme calcul que la planification automatique. Le filtre &quot;Programme en cours&quot; permet de choisir les PD dont le programme en cours compte (seulement les PD
                qui contiennent des articles du type ou de la gamme choisis).
              </p>
            </div>
            <div className="flex items-center gap-3">
              <LienParType />
              <BackButton href="/tableau-commandes" label="Retour tableau" />
              <RefreshButton />
            </div>
          </div>
        </section>

        {erreur ? (
          <div className="rounded-[1.75rem] border border-red-200 bg-red-50 px-6 py-4 text-sm font-medium text-red-700">{erreur}</div>
        ) : null}

        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Type de produit fini</p>
          <div className="flex flex-wrap gap-3">
            {types.map(([cle, resume], index) => {
              const couleur = COULEURS_TYPE[index % COULEURS_TYPE.length];
              const actif = !gammeChoisie && typeChoisi === cle;
              return (
                <Link
                  key={cle}
                  href={`/tableau-commandes/stock-restant?type=${encodeURIComponent(cle)}`}
                  className={`rounded-2xl border px-4 py-2 text-sm font-bold shadow-sm transition ${actif ? couleur.actif : couleur.inactif}`}
                >
                  {libelleType(cle, exemplesDeType)}
                  <span className={`ml-2 text-xs font-medium ${actif ? "text-white/80" : "opacity-70"}`}>
                    {resume.articles.size} articles - {formaterNombre(resume.cartons)} cartons
                  </span>
                </Link>
              );
            })}
            <Link
              href={`/tableau-commandes/stock-restant?type=${TOUS}`}
              className={`rounded-2xl border px-4 py-2 text-sm font-bold shadow-sm transition ${
                !gammeChoisie && typeChoisi === TOUS ? "border-slate-900 bg-slate-900 text-white" : "border-dashed border-slate-400 bg-white text-slate-700 hover:border-slate-700"
              }`}
            >
              Tous les types
            </Link>
          </div>
          {types.length === 0 && !erreur ? <p className="mt-3 text-sm text-slate-500">Aucune commande en cours.</p> : null}

          {gammes.length > 0 ? (
            <>
              <p className="mb-3 mt-6 text-xs font-semibold uppercase tracking-wide text-slate-500">Gamme</p>
              <div className="flex flex-wrap gap-3">
                {gammes.map(([cle, resume], index) => {
                  const couleur = COULEURS_TYPE[index % COULEURS_TYPE.length];
                  const actif = gammeChoisie === cle;
                  return (
                    <Link
                      key={cle}
                      href={`/tableau-commandes/stock-restant?gamme=${encodeURIComponent(cle)}`}
                      className={`rounded-2xl border px-4 py-2 text-sm font-bold shadow-sm transition ${actif ? couleur.actif : couleur.inactif}`}
                    >
                      {libelleGamme(cle)}
                      <span className={`ml-2 text-xs font-medium ${actif ? "text-white/80" : "opacity-70"}`}>
                        {resume.articles.size} articles - {formaterNombre(resume.cartons)} cartons
                      </span>
                    </Link>
                  );
                })}
              </div>
            </>
          ) : null}
        </section>

        {choix && !erreur ? (
          <TableauStockRestant
            key={choix}
            titre={titreType}
            intitule={gammeChoisie ? "Stock restant par gamme de produit fini" : "Stock restant par type de produit fini"}
            lignes={lignes}
            pds={pdsDuType}
            nomFichier={nomFichierChoix}
          />
        ) : null}
      </div>
    </main>
  );
}
