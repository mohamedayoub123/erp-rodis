import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { canViewPageUser, canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { articleContenanceFromName, articleTypeRank, familyRank } from "@/lib/gamme-families";
import { depasseSeuil, ecartGrammes, resumerPoids, SEUIL_ECART_GRAMMES } from "@/lib/ecart-contenance";
import { lireArticlesFinis, lirePoidsParArticle, type ArticleListe } from "./donnees";
import { ListeArticles, type LigneListe, type Vue } from "./liste-articles";

type SearchParams = Promise<{ vue?: string }>;

// Meme ordre que la page Articles Produit Fini : famille, type, contenance du nom (la plus grande d'abord), nom
function comparerArticles(a: ArticleListe, b: ArticleListe) {
  return (
    familyRank(a.gamme) - familyRank(b.gamme) ||
    articleTypeRank(a.nom_article) - articleTypeRank(b.nom_article) ||
    articleContenanceFromName(b.nom_article) - articleContenanceFromName(a.nom_article) ||
    String(a.nom_article ?? "").localeCompare(String(b.nom_article ?? ""), "fr", { sensitivity: "base" })
  );
}

// "huile" et "Huile", "PLASTIQUE" et "Plastique" sont le meme type
const ecrireType = (type: string | null) => {
  const texte = (type ?? "").trim().toLowerCase();
  return texte.charAt(0).toUpperCase() + texte.slice(1);
};

const versLigne = (article: ArticleListe): LigneListe => ({
  id: article.id,
  nom: article.nom_article,
  type: ecrireType(article.type_article),
  marque: article.marque ?? "",
  gamme: article.gamme ?? "",
  contenance: Number(article.contenance) > 0 ? Number(article.contenance) : null,
});

export default async function ListeArticlesPfPage({ searchParams }: { searchParams: SearchParams }) {
  noStore();
  const params = await searchParams;
  const vue: Vue = params.vue === "sans" || params.vue === "ecarts" ? params.vue : "tous";
  const utilisateur = await getCurrentStockUser();

  // Controle cote serveur AVANT de lire les donnees (la barriere d'acces de la mise en page ne doit pas etre la seule protection)
  if (!(await canViewPageUser(utilisateur, "listeArticlesPf"))) {
    return (
      <main className="px-6 py-10 lg:px-10">
        <section className="mx-auto max-w-3xl rounded-[2rem] border border-red-200 bg-white p-8 text-center">
          <p className="text-sm font-semibold uppercase tracking-[0.18em] text-red-700">Accès non autorisé</p>
          <h1 className="mt-3 text-3xl font-black tracking-tight text-slate-950">Cette page n&apos;est pas visible</h1>
        </section>
      </main>
    );
  }

  const [peutModifier, articles, poids] = await Promise.all([
    canWritePageUser(utilisateur, "listeArticlesPf"),
    lireArticlesFinis(),
    vue === "ecarts" ? lirePoidsParArticle() : null,
  ]);

  const tous = [...articles].sort(comparerArticles).map(versLigne);
  const sans = tous.filter((ligne) => ligne.contenance === null);

  let lignes = vue === "sans" ? sans : tous;
  if (poids) {
    lignes = tous
      .flatMap((ligne) => {
        const resume = ligne.contenance === null ? null : resumerPoids(poids.get(ligne.id) ?? [], ligne.contenance * 1000);
        if (!resume || ligne.contenance === null) return [];
        const ecart = ecartGrammes(ligne.contenance, resume.moyenne);
        return depasseSeuil(ecart) ? [{ ...ligne, ecart: { ...resume, ecart } }] : [];
      })
      // Le plus grand ecart d'abord
      .sort((a, b) => Math.abs(b.ecart.ecart) - Math.abs(a.ecart.ecart));
  }

  const boutons: { vue: Vue; texte: string }[] = [
    { vue: "tous", texte: `Tous les articles (${tous.length})` },
    { vue: "sans", texte: `Sans contenance (${sans.length})` },
    { vue: "ecarts", texte: poids ? `Écart de contenance (${lignes.length})` : "Écart de contenance" },
  ];

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#eef5f0_0%,#f8fbf8_50%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-emerald-700">ERP Rodis</p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">Liste des articles</h1>
              <p className="mt-2 text-sm text-slate-600">
                Articles produit fini avec leur contenance (les articles vrac n&apos;en ont pas, ils ne sont pas ici).
              </p>
            </div>
            <div className="flex items-center gap-3">
              <BackButton href="/gestion-stock-pf" label="Retour gestion stock PF" />
              <RefreshButton />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-3">
            {boutons.map((bouton) => (
              <Link
                key={bouton.vue}
                href={bouton.vue === "tous" ? "/gestion-stock-pf/liste" : `/gestion-stock-pf/liste?vue=${bouton.vue}`}
                aria-current={vue === bouton.vue ? "page" : undefined}
                className={`rounded-full px-5 py-2 text-sm font-semibold transition ${
                  vue === bouton.vue ? "bg-slate-900 text-white" : "bg-white text-slate-900 ring-1 ring-slate-200 hover:bg-slate-50"
                }`}
              >
                {bouton.texte}
              </Link>
            ))}
          </div>

          {vue === "ecarts" ? (
            <p className="mt-3 text-sm text-slate-600">
              Produits dont la moyenne des poids saisis au Conditionnement (entrée simple et entrée par ligne) diffère de plus de{" "}
              {SEUIL_ECART_GRAMMES} g de la contenance écrite. En rouge : moins que la contenance. Une saisie très différente des
              autres est une erreur de frappe : elle est montrée sur la ligne, pas comptée.
            </p>
          ) : null}
        </section>

        {/* key : la recherche et "Voir tout" repartent de zero en changeant de bouton */}
        <ListeArticles key={vue} lignes={lignes} vue={vue} peutModifier={peutModifier} />
      </div>
    </main>
  );
}
