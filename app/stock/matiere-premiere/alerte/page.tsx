import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { ExportAlerteButton } from "@/app/_components/export-alerte-button";
import { COULEURS_EXCEL, type DonneesAlerte } from "@/lib/stock-alert-excel-donnees";
import { SearchableFilterInput } from "@/app/_components/searchable-filter-input";
import { MultiSelectFilter } from "@/app/_components/multi-select-filter";
import { lireListeParam } from "@/lib/filtre-multiple";
import { formatDate } from "@/lib/format-date";
import { joursEnMoisEtJours } from "@/lib/duree-jours";
import { encodeDossierId } from "../commande/dossier-id";
import { VoirToutBanner } from "@/app/_components/voir-tout-banner";
import { formaterNombre } from "@/lib/formats";
import { dossierKey } from "@/lib/dossier-import-mp";
import {
  type CouleurAlerte,
} from "./donnees";
import { preparerAlertes } from "./preparer";

// fondExcel / texteExcel : les memes couleurs (yellow-200, green-200, orange-200) dans le fichier Excel
const COULEURS_ALERTE: Record<
  CouleurAlerte,
  { cellule: string; puce: string; libelle: string; export: string; fondExcel: string; texteExcel: string }
> = {
  jaune: {
    cellule: "bg-yellow-200",
    puce: "bg-yellow-200 text-yellow-900",
    libelle: "Commande (BC) sans import",
    export: "Jaune - BC sans import",
    fondExcel: COULEURS_EXCEL.jauneLigne,
    texteExcel: COULEURS_EXCEL.jauneTexte,
  },
  vert: {
    cellule: "bg-green-200",
    puce: "bg-green-200 text-green-900",
    libelle: "Import en cours",
    export: "Vert - import en cours",
    fondExcel: COULEURS_EXCEL.vertLigne,
    texteExcel: COULEURS_EXCEL.vertTexte,
  },
  orange: {
    cellule: "bg-orange-200",
    puce: "bg-orange-200 text-orange-900",
    libelle: "Ni commande (BC) ni import",
    export: "Orange - ni BC ni import",
    fondExcel: COULEURS_EXCEL.orangeLigne,
    texteExcel: COULEURS_EXCEL.orangeTexte,
  },
};

// categorie / sous_famille : plusieurs valeurs possibles (?categorie=A&categorie=B) - voir MultiSelectFilter.
type SearchParams = Promise<{
  q?: string;
  categorie?: string | string[];
  sous_famille?: string | string[];
  hide_low_threshold?: string;
  tout?: string;
}>;

export default async function StockAlerteMpPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  noStore();
  const params = await searchParams;
  const q = (params.q || "").trim();
  const categoriesChoisies = lireListeParam(params.categorie);
  const sousFamillesChoisies = lireListeParam(params.sous_famille);
  const qLower = q.toLowerCase();
  const hideLowThreshold = (params.hide_low_threshold || "").trim() === "1";

  const {
    error,
    alertes,
    alertesAffichees,
    hrefVoirTout,
    articleOptions,
    categorieOptions,
    sousFamilleOptions,
  } = await preparerAlertes({ qLower, categoriesChoisies, sousFamillesChoisies, hideLowThreshold, params, q });

  // Excel : memes couleurs que l'ecran (ligne jaune / verte / orange, stock en rouge, consommations en bleu, entrees en vert, BC et dossiers
  // d'import en bleu souligne), un BC / un import par ligne de la cellule, texte a la ligne, tout en haut a gauche - voir lib/classeur-stock-alert.ts
  const aujourdhuiExcel = new Date().toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" }).replace(/\//g, "-");
  const filtresExcel = [
    q ? `Article : ${q}` : "",
    categoriesChoisies.length ? `Categorie : ${categoriesChoisies.join(", ")}` : "",
    sousFamillesChoisies.length ? `Sous famille : ${sousFamillesChoisies.join(", ")}` : "",
    hideLowThreshold ? "Stock alert a 1 ou moins cache" : "",
  ]
    .filter(Boolean)
    .join(" - ");
  const gris = { texte: COULEURS_EXCEL.gris };
  const bleu = { texte: COULEURS_EXCEL.bleuConsommation, gras: true };
  const vertEntree = { texte: COULEURS_EXCEL.vert, gras: true };
  const donneesExcel: DonneesAlerte = {
    titre: "Stock Alert MP",
    sousTitre: `${alertes.length} article(s) en alerte (Depot E moins TO, stock egal ou inferieur au stock min) - au ${aujourdhuiExcel}. Jaune : une commande (BC) sans import. Vert et orange : seulement quand le stock est egal ou inferieur a la consommation des 3 derniers mois.`,
    filtres: filtresExcel,
    legende: (Object.keys(COULEURS_ALERTE) as CouleurAlerte[]).map((cle) => ({
      libelle: `${COULEURS_ALERTE[cle].export.split(" - ")[0]} : ${COULEURS_ALERTE[cle].libelle}`,
      fond: COULEURS_ALERTE[cle].fondExcel,
      texte: COULEURS_ALERTE[cle].texteExcel,
    })),
    // Le style est donne PAR COLONNE : la page n'envoie qu'une valeur par cellule (1100 articles ou plus)
    colonnes: [
      { titre: "Categorie", largeur: 18, style: gris },
      { titre: "Sous famille", largeur: 20, style: gris },
      { titre: "Article", largeur: 44, style: { texte: COULEURS_EXCEL.texte, gras: true } },
      // la pastille rouge du stock
      { titre: "Stock Depot E (moins TO)", largeur: 17, style: { fond: COULEURS_EXCEL.rougeFond, texte: COULEURS_EXCEL.rougeFort, gras: true } },
      // le stock suffit pour combien de temps (stock x 365 / consommation 12 mois), a cote du stock, ecrit en mois et jours (40 j = 1 mois et 10 j)
      { titre: "Couverture de stock", largeur: 20, style: { texte: COULEURS_EXCEL.texte, gras: true } },
      { titre: "Stock Depot E (avant TO)", largeur: 17, style: gris },
      { titre: "TO deduits", largeur: 12, style: gris },
      { titre: "Unite", largeur: 10, style: gris },
      { titre: "Consommation dernier mois", largeur: 16, style: bleu },
      { titre: "Consommation dernier 3 mois", largeur: 16, style: bleu },
      { titre: "Consommation dernier 6 mois", largeur: 16, style: bleu },
      { titre: "Consommation dernier 12 mois", largeur: 16, style: bleu },
      { titre: "Total entree (12 mois)", largeur: 15, style: vertEntree },
      { titre: "Total entree (3 mois)", largeur: 15, style: vertEntree },
      { titre: "Stock alert", largeur: 12, style: gris },
      { titre: "Commande (BC)", largeur: 74 },
      { titre: "Import", largeur: 62 },
      { titre: "Average consommation 12 mois", largeur: 17, style: gris },
      { titre: "Utilisation produit", largeur: 30, style: gris },
      { titre: "Couleur alerte", largeur: 26, style: { texte: COULEURS_EXCEL.texte } },
    ],
    lignes: alertes.map((alerte) => ({
      cellules: [
        alerte.categorie || "-",
        alerte.sous_famille || "-",
        // seule la case Article porte la couleur d'alerte (comme a l'ecran)
        alerte.couleur ? { valeur: alerte.nom_article, style: { fond: COULEURS_ALERTE[alerte.couleur].fondExcel } } : alerte.nom_article,
        alerte.stock_actuel,
        joursEnMoisEtJours(alerte.jours_stock),
        alerte.stock_depot_e,
        alerte.to_deduits,
        alerte.unite || "-",
        alerte.consommation_1_mois,
        alerte.consommation_3_mois,
        alerte.consommation_6_mois,
        alerte.consommation_12_mois,
        alerte.entree_12_mois,
        alerte.entree_3_mois,
        alerte.min_stock,
        {
          details: alerte.bcRefs.map((ref) => ({
            code: ref.code,
            reste: ` - Date BC: ${ref.date ? formatDate(ref.date) : "-"} - Qte commandee: ${ref.quantite} - 4D: ${ref.nDoss4d || "-"} / ERP: ${ref.nDossErp || "-"}`,
          })),
        },
        {
          details: alerte.importRefs.map((ref) => ({
            code: `4D: ${ref.nDoss4d || "-"} / ERP: ${ref.nDossErp || "-"}`,
            reste: ` - Qte importee: ${ref.qteImportee} - Arrivee prevue: ${ref.datePrevueReception ? formatDate(ref.datePrevueReception) : "-"}`,
          })),
        },
        Math.round((alerte.consommation_12_mois / 12) * 100) / 100,
        alerte.utilisation_produit || "-",
        alerte.couleur ? COULEURS_ALERTE[alerte.couleur].export : "-",
      ],
    })),
  };

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#fff7ed_0%,#fffaf3_48%,#ffffff_100%)] px-6 py-8 text-slate-900 lg:px-10">
      <div className="mx-auto w-full space-y-6">
        <div className="flex flex-col gap-4 rounded-[2rem] border border-black/5 bg-white/85 p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)] backdrop-blur sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.18em] text-amber-700">
              ERP Rodis
            </p>
            <h1 className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">
              Stock Alert MP
            </h1>
            <p className="mt-2 text-sm leading-6 text-slate-600 sm:text-base">
              Articles dont le stock du Depot E (seulement, les autres depots ne comptent pas), moins ce que les
              Transfer Orders (TO) vont encore en sortir, est egal ou inferieur au stock min defini sur l&apos;article.
              Un article sans aucune consommation sur les 12 derniers mois n&apos;est pas affiche.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <BackButton href="/stock/matiere-premiere/rapport" label="Retour rapport" />
            <ExportAlerteButton donnees={donneesExcel} nomFichier={`stock-alert-mp-${new Date().toISOString().slice(0, 10)}.xlsx`} />
            <RefreshButton />
          </div>
        </div>

        <section className="rounded-[2rem] border border-black/5 bg-white p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
          <form className="grid gap-3 sm:grid-cols-5">
            <SearchableFilterInput
              name="q"
              defaultValue={q}
              options={articleOptions}
              placeholder="Rechercher un article..."
            />
            <MultiSelectFilter
              name="categorie"
              placeholder="Categorie..."
              options={categorieOptions}
              selected={categoriesChoisies}
            />
            <MultiSelectFilter
              name="sous_famille"
              placeholder="Sous famille..."
              options={sousFamilleOptions}
              selected={sousFamillesChoisies}
            />
            <label className="flex items-center gap-2 rounded-2xl border border-slate-200 px-4 py-3 text-sm text-slate-700">
              <input
                type="checkbox"
                name="hide_low_threshold"
                value="1"
                defaultChecked={hideLowThreshold}
                className="h-4 w-4"
              />
              Cacher Stock alert a 1 ou moins
            </label>
            <button
              type="submit"
              className="rounded-2xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white transition hover:bg-slate-800"
            >
              Filtrer
            </button>
          </form>
        </section>

        <section className="overflow-hidden rounded-[2rem] border border-black/5 bg-white shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-6 py-3 text-xs">
            <span className="font-semibold text-slate-600">
              La case Article est en jaune des qu&apos;il y a une commande (BC) sans import ; vert et orange s&apos;allument seulement quand le
              stock (Depot E moins TO) est egal ou inferieur a la consommation des 3 derniers mois :
            </span>
            {(Object.keys(COULEURS_ALERTE) as CouleurAlerte[]).map((cle) => (
              <span key={cle} className={`rounded-full px-3 py-1 font-semibold ${COULEURS_ALERTE[cle].puce}`}>
                {COULEURS_ALERTE[cle].libelle}
              </span>
            ))}
            <span className="font-semibold text-slate-500">
              Classement : BASE, MP cosmetique, colorant cosmetique, article de conditionnement cosmetique, flacons verre, MP plastique, colorant
              plastique, puis les autres ; dans chaque sous-famille : orange, jaune, vert, puis blanc.
            </span>
          </div>
          {error ? (
            <div className="px-6 py-8">
              <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                {error.message}
              </p>
            </div>
          ) : alertes.length === 0 ? (
            <div className="px-6 py-8 text-sm text-slate-500">
              Aucune alerte pour le moment : aucun article n&apos;est a ou sous son stock min.
            </div>
          ) : (
            <div className="max-h-[75vh] overflow-auto">
              <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
                <thead className="bg-slate-50 text-slate-950">
                  <tr>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Categorie</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Sous famille</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Article</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">
                      Stock Depot E
                      <span className="block text-xs font-normal text-slate-400">moins les TO</span>
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">
                      Couverture de stock
                      <span className="block text-xs font-normal text-slate-400">selon conso 12 mois</span>
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Unite</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Consommation dernier mois</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Consommation dernier 3 mois</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Consommation dernier 6 mois</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Consommation dernier 12 mois</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Total entree (12 mois)</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Total entree (3 mois)</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Stock alert</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Commande (BC)</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Import</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Average consommation 12 mois</th>
                    <th className="sticky top-0 z-10 bg-slate-50 px-6 py-4 font-semibold">Utilisation produit</th>
                  </tr>
                </thead>
                <tbody>
                  {alertesAffichees.map((alerte) => (
                    <tr key={alerte.article_id} data-couleur={alerte.couleur ?? undefined} className="border-t border-slate-100">
                      <td className="px-6 py-4 text-slate-600">{alerte.categorie || "-"}</td>
                      <td className="px-6 py-4 text-slate-600">{alerte.sous_famille || "-"}</td>
                      <td
                        title={alerte.couleur ? COULEURS_ALERTE[alerte.couleur].libelle : undefined}
                        className={`px-6 py-4 font-medium text-slate-900 ${alerte.couleur ? COULEURS_ALERTE[alerte.couleur].cellule : ""}`}
                      >
                        {alerte.nom_article}
                      </td>
                      <td className="px-6 py-4">
                        <span className="rounded-full bg-red-100 px-3 py-1 text-xs font-semibold text-red-800">
                          {formaterNombre(alerte.stock_actuel)}
                        </span>
                        {alerte.to_deduits > 0 ? (
                          // Ce qui a ete retire du stock du Depot E : les TO qui en partent et ne l'ont pas encore sorti
                          <details className="mt-1">
                            <summary className="cursor-pointer whitespace-nowrap text-xs font-semibold text-sky-700">
                              Depot E {formaterNombre(alerte.stock_depot_e)} - TO {formaterNombre(alerte.to_deduits)}
                            </summary>
                            <ul className="mt-1 space-y-1 text-xs text-slate-700">
                              {alerte.tos.map((to) => (
                                <li key={to.code}>
                                  <Link href={to.href} className="font-semibold text-sky-700 hover:underline">
                                    {to.code}
                                  </Link>{" "}
                                  : {formaterNombre(to.quantite)} <span className="text-slate-500">{to.detail}</span>
                                </li>
                              ))}
                            </ul>
                          </details>
                        ) : null}
                      </td>
                      <td
                        title={`${
                          alerte.jours_stock === null ? "" : `${formaterNombre(Math.round(alerte.jours_stock))} jours - `
                        }Stock (Depot E moins TO) x 365 / consommation des 12 derniers mois (1 mois = 30 jours)`}
                        className="whitespace-nowrap px-6 py-4 font-semibold text-slate-900"
                      >
                        {joursEnMoisEtJours(alerte.jours_stock)}
                      </td>
                      <td className="px-6 py-4 text-slate-600">{alerte.unite || "-"}</td>
                      <td className="px-6 py-4 font-semibold text-sky-700">
                        {formaterNombre(alerte.consommation_1_mois)}
                      </td>
                      <td className="px-6 py-4 font-semibold text-sky-700">
                        {formaterNombre(alerte.consommation_3_mois)}
                      </td>
                      <td className="px-6 py-4 font-semibold text-sky-700">
                        {formaterNombre(alerte.consommation_6_mois)}
                      </td>
                      <td className="px-6 py-4 font-semibold text-sky-700">
                        {formaterNombre(alerte.consommation_12_mois)}
                      </td>
                      <td className="px-6 py-4 font-semibold text-emerald-700">
                        {formaterNombre(alerte.entree_12_mois)}
                      </td>
                      <td className="px-6 py-4 font-semibold text-emerald-700">
                        {formaterNombre(alerte.entree_3_mois)}
                      </td>
                      <td className="px-6 py-4 text-slate-600">{formaterNombre(alerte.min_stock)}</td>
                      <td className="px-6 py-4 text-slate-600">
                        {alerte.bcRefs.length === 0 ? (
                          "-"
                        ) : (
                          <ul className="space-y-1">
                            {alerte.bcRefs.map((ref, index) => (
                              <li key={`${ref.code}-${index}`} className="text-xs">
                                <Link
                                  href={`/stock/matiere-premiere/bc/${ref.code}`}
                                  className="font-semibold text-sky-700 underline"
                                >
                                  {ref.code}
                                </Link>{" "}
                                - <span className="whitespace-nowrap font-semibold">Date BC: {ref.date ? formatDate(ref.date) : "-"}</span> - Qte
                                commandee: {formaterNombre(ref.quantite)} - 4D: {ref.nDoss4d || "-"} / ERP: {ref.nDossErp || "-"}
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td className="px-6 py-4 text-slate-600">
                        {alerte.importRefs.length === 0 ? (
                          "-"
                        ) : (
                          <ul className="space-y-1">
                            {alerte.importRefs.map((ref, index) => (
                              <li
                                key={`${dossierKey(ref.nDoss4d, ref.nDossErp)}-${index}`}
                                className="text-xs"
                              >
                                <Link
                                  href={`/stock/matiere-premiere/commande/${encodeDossierId(
                                    ref.nDoss4d,
                                    ref.nDossErp
                                  )}`}
                                  className="font-semibold text-sky-700 underline"
                                >
                                  4D: {ref.nDoss4d || "-"} / ERP: {ref.nDossErp || "-"}
                                </Link>{" "}
                                - Qte importee: {formaterNombre(ref.qteImportee)} - Arrivee prevue:{" "}
                                {ref.datePrevueReception ? formatDate(ref.datePrevueReception) : "-"}
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td className="px-6 py-4 text-slate-600">
                        {formaterNombre(alerte.consommation_12_mois / 12)} / mois
                      </td>
                      <td className="px-6 py-4 text-slate-600">{alerte.utilisation_produit || "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <VoirToutBanner affiches={alertesAffichees.length} total={alertes.length} href={hrefVoirTout} />
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
