import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { redirect } from "next/navigation";
import { BackButton } from "@/app/_components/back-button";
import { ExportExcelButton } from "@/app/_components/export-excel-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { SearchableFilterInput } from "@/app/_components/searchable-filter-input";
import { supabaseServer } from "@/lib/supabase-server";
import { canViewPageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { lireToutesLesLignes } from "@/lib/lire-toutes-les-lignes";
import { matchesArticleSearch } from "@/lib/article-search";
import { lireVracsDonnesDesLignes } from "@/lib/cartons-par-code-vrac";
import { decouper } from "@/lib/decouper";
import { dateDuJour, formatDate } from "@/lib/format-date";
import { formaterNombre, formaterQuantite } from "@/lib/formats";
import { fetchAllVracEntries } from "../../suivi/data";
import { calculerCodesProduit, type ArticleProduit, type LigneProduit, type LotStock, type SaisieCartons } from "./calcul";

// Au-dela, la recherche est trop vague pour etre utile (et la page trop lourde)
const MAX_PRODUITS = 40;
const LIGNES_AFFICHEES = 150;

type SearchParams = Promise<{ produit?: string; du?: string; au?: string; tout?: string }>;

async function lireLignes(produits: ArticleProduit[], articlesDuVrac: ArticleProduit[]): Promise<LigneProduit[]> {
  const lignes: LigneProduit[] = [];
  for (const ids of decouper(articlesDuVrac.map((a) => a.id), 200)) {
    const lecture = await lireToutesLesLignes<LigneProduit>((from, to) =>
      supabaseServer
        .from("programme_lignes")
        .select("id, article_id, numero_lot, zone, chaine")
        .in("article_id", ids)
        .eq("exclu_rapports", false)
        .order("id", { ascending: true })
        .range(from, to)
    );
    if (lecture.error) throw new Error(lecture.error.message);
    lignes.push(...lecture.rows);
  }
  // Les lignes saisies sans article, au nom exact d'un produit cherche
  const idParNom = new Map(produits.map((a) => [a.nom_article, a.id]));
  const sansArticle = await lireToutesLesLignes<LigneProduit & { produit: string }>((from, to) =>
    supabaseServer
      .from("programme_lignes")
      .select("id, article_id, numero_lot, zone, chaine, produit")
      .is("article_id", null)
      .in("produit", [...idParNom.keys()])
      .eq("exclu_rapports", false)
      .order("id", { ascending: true })
      .range(from, to)
  );
  if (sansArticle.error) throw new Error(sansArticle.error.message);
  lignes.push(...sansArticle.rows.map((l) => ({ ...l, article_id: idParNom.get(l.produit) ?? null })));
  return lignes;
}

async function lireCartons(ligneIds: number[]): Promise<SaisieCartons[]> {
  const saisies: SaisieCartons[] = [];
  for (const ids of decouper(ligneIds, 200)) {
    const lecture = await lireToutesLesLignes<SaisieCartons>((from, to) =>
      supabaseServer
        .from("production_carton_entries")
        .select("id, programme_ligne_id, code, quantite, date_jour, zone, chaine")
        .in("programme_ligne_id", ids)
        .order("id", { ascending: true })
        .range(from, to)
    );
    if (lecture.error) throw new Error(lecture.error.message);
    saisies.push(...lecture.rows);
  }
  return saisies;
}

async function lireLots(articleIds: number[]): Promise<LotStock[]> {
  const lecture = await lireToutesLesLignes<LotStock>((from, to) =>
    supabaseServer
      .from("lots_stock")
      .select("article_id, numero_lot, date_fabrication, qte_entree, qte_sortie")
      .in("article_id", articleIds)
      .order("id", { ascending: true })
      .range(from, to)
  );
  if (lecture.error) throw new Error(lecture.error.message);
  return lecture.rows;
}

export default async function CodesParProduitPage({ searchParams }: { searchParams: SearchParams }) {
  noStore();
  const currentStockUser = await getCurrentStockUser();
  if (!(await canViewPageUser(currentStockUser, "productionRapportCodesProduit"))) {
    redirect("/production/rapport");
  }

  const params = await searchParams;
  const produit = (params.produit || "").trim();
  const du = /^\d{4}-\d{2}-\d{2}$/.test(params.du || "") ? String(params.du) : "";
  const au = /^\d{4}-\d{2}-\d{2}$/.test(params.au || "") ? String(params.au) : "";

  const lectureArticles = await lireToutesLesLignes<ArticleProduit>((from, to) =>
    supabaseServer.from("articles").select("id, nom_article, vrac_article_id").order("id", { ascending: true }).range(from, to)
  );
  // Les articles vrac ne sont pas des produits : leur stock est en kg, il se melangerait aux cartons
  const idsVrac = new Set(lectureArticles.rows.map((a) => a.vrac_article_id));
  const articles = lectureArticles.rows.filter((a) => a.nom_article && !idsVrac.has(a.id) && !/^\s*vrac\b/i.test(a.nom_article));

  // Le nom exact d'un produit ne sort que lui ; sinon tous les produits qui contiennent les mots tapes
  const exacts = articles.filter((a) => a.nom_article.trim().toLowerCase() === produit.toLowerCase());
  const trouves = !produit ? [] : exacts.length > 0 ? exacts : articles.filter((a) => matchesArticleSearch(a.nom_article, produit));
  const tropVague = trouves.length > MAX_PRODUITS;
  const produits = tropVague ? [] : trouves;

  let lignesCodes: ReturnType<typeof calculerCodesProduit> = [];
  let erreur = lectureArticles.error?.message ?? "";
  if (produits.length > 0) {
    try {
      const idsProduits = new Set(produits.map((a) => a.id));
      const vracs = new Set(produits.map((a) => a.vrac_article_id).filter(Boolean));
      const articlesDuVrac = [...produits, ...articles.filter((a) => a.vrac_article_id && vracs.has(a.vrac_article_id) && !idsProduits.has(a.id))];
      const lignes = await lireLignes(produits, articlesDuVrac);
      const idsLignesProduits = lignes.filter((l) => l.article_id !== null && idsProduits.has(l.article_id)).map((l) => l.id);
      const [vrac, cartons, lots, vracsDonnes] = await Promise.all([
        fetchAllVracEntries(lignes.map((l) => l.id)),
        lireCartons(idsLignesProduits),
        lireLots([...idsProduits]),
        lireVracsDonnesDesLignes(idsLignesProduits),
      ]);
      lignesCodes = calculerCodesProduit({ produits, articlesDuVrac, lignes, vrac, cartons, lots, vracsDonnes });
    } catch (e) {
      erreur = e instanceof Error ? e.message : "Lecture impossible.";
    }
  }

  // Le filtre et le tri portent sur la date de fabrication ; un code sans carton n'en a pas, sa date de vrac sert alors
  const datesDe = (row: (typeof lignesCodes)[number]) => (row.datesFabrication.length > 0 ? row.datesFabrication : row.dateVrac ? [row.dateVrac] : []);
  const rows = lignesCodes
    .filter((row) => (!du && !au) || datesDe(row).some((date) => (!du || date >= du) && (!au || date <= au)))
    .sort(
      (a, b) =>
        a.produit.localeCompare(b.produit, "fr", { sensitivity: "base" }) ||
        (datesDe(b)[0] ?? "").localeCompare(datesDe(a)[0] ?? "") ||
        b.code.localeCompare(a.code, "fr", { numeric: true })
    );
  const toutAfficher = params.tout === "1";
  const affichees = toutAfficher ? rows : rows.slice(0, LIGNES_AFFICHEES);
  const lienTout = `/production/rapport/codes-produit?${new URLSearchParams({ produit, du, au, tout: "1" }).toString()}`;

  // Le vrac d'un code commun a 2 contenances ne compte qu'une fois
  const totalVrac = [...new Map(rows.map((r) => [r.cleVrac, r.vracKg])).values()].reduce((s, kg) => s + kg, 0);
  const totalCartons = rows.reduce((s, r) => s + r.cartons, 0);
  const totalStock = rows.reduce((s, r) => s + r.stock, 0);
  const cartes = [
    { libelle: "Codes", valeur: formaterNombre(rows.length) },
    { libelle: "Vrac fabrique (kg)", valeur: formaterQuantite(totalVrac) },
    { libelle: "Cartons fabriques", valeur: formaterQuantite(totalCartons) },
    { libelle: "Reste en stock (cartons)", valeur: formaterQuantite(totalStock) },
  ];

  // Excel : tous les codes filtres (pas seulement ceux affiches), les quantites restent des nombres pour pouvoir les additionner
  const colonnesExport = [
    { key: "produit", label: "Produit" },
    { key: "code", label: "Code" },
    { key: "chaine", label: "Chaine" },
    { key: "dateVrac", label: "Date vrac" },
    { key: "dateFabrication", label: "Date fabrication" },
    { key: "vrac", label: "Vrac fabrique (kg)" },
    { key: "cartons", label: "Cartons fabriques" },
    { key: "stock", label: "Reste en stock (cartons)" },
  ];
  const arrondi = (valeur: number) => Math.round(valeur * 1000) / 1000;
  const lignesExport = [
    ...rows.map((row) => ({
      produit: row.produit,
      code: row.code === "-" ? "(sans code)" : row.code,
      chaine: row.chaines.join("\n"),
      dateVrac: row.dateVrac ? formatDate(row.dateVrac) : "",
      dateFabrication: row.datesFabrication.map((date) => formatDate(date)).join("\n"),
      vrac: row.vracKg || null,
      cartons: row.cartons || null,
      stock: row.stock || null,
    })),
    { produit: "TOTAL", code: `${rows.length} codes`, chaine: "", dateVrac: "", dateFabrication: "", vrac: arrondi(totalVrac), cartons: arrondi(totalCartons), stock: arrondi(totalStock) },
  ];
  const nomFichier = `codes-${produit.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "")}-${dateDuJour()}.xlsx`;
  const nombreOuVide = (valeur: number) => (valeur === 0 ? "-" : formaterQuantite(valeur));

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#edf8ff_0%,#f8fcff_48%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">ERP Rodis</p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">Codes par Produit</h1>
              <p className="mt-2 text-sm text-slate-600">
                Ecris un produit : tous ses codes avec la chaine, le vrac fabrique, les cartons fabriques et ce qui reste en stock.
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Date fabrication : celle du produit en stock (pas encore entre en stock : le jour des cartons), le filtre Du / Au porte sur elle.
                Les quantites sont celles du code entier ; le vrac est celui fabrique sous le code, toutes contenances confondues.
              </p>
            </div>
            <div className="flex items-center gap-3">
              {rows.length > 0 ? <ExportExcelButton rows={lignesExport} columns={colonnesExport} sheets={[{ name: "Codes", rows: lignesExport }]} filename={nomFichier} /> : null}
              <BackButton href="/production/rapport" label="Retour rapports" />
              <RefreshButton />
            </div>
          </div>
        </section>

        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <form className="grid gap-3 md:grid-cols-[2fr_1fr_1fr_auto_auto] md:items-end">
            <SearchableFilterInput
              name="produit"
              defaultValue={produit}
              options={articles.map((a) => ({ id: a.id, label: a.nom_article }))}
              placeholder="Produit"
            />
            <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Du
              <input type="date" name="du" defaultValue={du} className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-normal text-slate-900 outline-none" />
            </label>
            <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Au
              <input type="date" name="au" defaultValue={au} className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-normal text-slate-900 outline-none" />
            </label>
            <button type="submit" className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white">
              Chercher
            </button>
            <Link href="/production/rapport/codes-produit" className="rounded-2xl border border-slate-200 px-5 py-3 text-center text-sm font-semibold text-slate-700">
              Effacer
            </Link>
          </form>
        </section>

        {erreur ? (
          <p className="rounded-[1.75rem] border border-red-200 bg-red-50 px-6 py-4 text-sm font-semibold text-red-700">{erreur}</p>
        ) : null}

        {rows.length > 0 ? (
          <>
            <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {cartes.map((carte) => (
                <div key={carte.libelle} className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
                  <p className="text-xs font-semibold uppercase tracking-[0.12em] text-sky-700">{carte.libelle}</p>
                  <p className="mt-2 text-3xl font-black tabular-nums text-slate-900">{carte.valeur}</p>
                </div>
              ))}
            </section>

            <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
              <div className="max-h-[75vh] overflow-auto">
                <table className="min-w-full text-left text-sm">
                  <thead className="text-slate-700">
                    <tr>
                      {["Produit", "Code", "Chaine", "Date vrac", "Date fabrication", "Vrac fabrique (kg)", "Cartons fabriques", "Reste en stock (cartons)"].map((titre) => (
                        <th key={titre} className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">
                          {titre}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {affichees.map((row) => (
                      <tr key={row.cle} className="border-t border-slate-100">
                        <td className="px-4 py-3 text-slate-600">{row.produit}</td>
                        <td className="px-4 py-3 font-semibold text-slate-900">{row.code === "-" ? "(sans code)" : row.code}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                          {row.chaines.length === 0 ? "-" : row.chaines.map((chaine) => <div key={chaine}>{chaine}</div>)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDate(row.dateVrac)}</td>
                        <td className="whitespace-nowrap px-4 py-3 font-semibold text-slate-900">
                          {row.datesFabrication.length === 0 ? "-" : row.datesFabrication.map((date) => <div key={date}>{formatDate(date)}</div>)}
                        </td>
                        <td className="px-4 py-3 tabular-nums text-slate-600">{nombreOuVide(row.vracKg)}</td>
                        <td className="px-4 py-3 tabular-nums text-slate-600">{nombreOuVide(row.cartons)}</td>
                        <td className="px-4 py-3 font-semibold tabular-nums text-slate-900">{nombreOuVide(row.stock)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {affichees.length < rows.length ? (
                <p className="border-t border-slate-100 px-6 py-4 text-sm text-slate-500">
                  {affichees.length} codes affiches sur {rows.length} (les totaux comptent tout).{" "}
                  <Link href={lienTout} className="font-semibold text-sky-700 underline">
                    Voir tout
                  </Link>
                </p>
              ) : null}
            </section>
          </>
        ) : erreur ? null : (
          <p className="rounded-[1.75rem] border border-black/5 bg-white p-8 text-center text-sm text-slate-500 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            {!produit
              ? "Ecris le nom d'un produit puis clique sur Chercher."
              : tropVague
                ? `${trouves.length} produits correspondent : precise le nom.`
                : produits.length === 0
                  ? `Aucun produit "${produit}".`
                  : du || au
                    ? "Aucun code pour ce produit a ces dates."
                    : "Aucun code pour ce produit."}
          </p>
        )}
      </div>
    </main>
  );
}
