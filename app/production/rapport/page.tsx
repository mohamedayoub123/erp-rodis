import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { getCurrentStockUser, getPageViewMap } from "@/lib/stock-auth";

const TILES = [
  {
    label: "Ecarts Production",
    href: "/production/rapport/ecarts",
    pageKey: "productionRapportEcarts",
    icon: "\u{1F4CA}",
    description: "Par code : vrac/carton demande vs fabrique, conditionnement vs emballage, statut.",
  },
  {
    label: "Temps d'Arret",
    href: "/production/rapport/temps-arret",
    pageKey: "productionRapportTempsArret",
    icon: "\u{23F1}\u{FE0F}",
    description: "Temps par cause d'arret, par chaine/zone/article, et temps de travail par code.",
  },
  {
    label: "Balance Matiere",
    href: "/production/rapport/balance-matiere",
    pageKey: "productionRapportBalanceMatiere",
    icon: "\u{2696}\u{FE0F}",
    description: "Par code : vrac fabrique vs carton fabrique converti en kg, et l'ecart matiere entre les deux.",
  },
  {
    label: "Rapport de Conditionnement",
    href: "/production/rapport/carton",
    pageKey: "productionRapportCarton",
    icon: "\u{1F4E6}",
    description: "Par code : carton commande vs carton reellement fabrique, avec KPI globaux.",
  },
  {
    label: "Capacite Equipements",
    href: "/production/rapport/machines-capacite",
    pageKey: "productionRapportMachinesCapacite",
    icon: "\u{2699}\u{FE0F}",
    description: "Combien d'equipements de l'usine tournent en ce moment, sur le total disponible.",
  },
  {
    label: "Carton Mensuel",
    href: "/production/rapport/carton-mensuel",
    pageKey: "productionRapportCartonMensuel",
    icon: "\u{1F4C6}",
    description: "Par mois : carton commande vs fabrique, et le % de programmes termines.",
  },
  {
    label: "Conditionnement Mensuel",
    href: "/production/rapport/conditionnement-mensuel",
    pageKey: "productionRapportConditionnementMensuel",
    icon: "🏭",
    description: "Par mois : machines demarrees, heures et jours travailles, total cartons et total kg produits.",
  },
  {
    label: "Carton par Gamme",
    href: "/production/rapport/carton-gamme",
    pageKey: "productionRapportCartonGamme",
    icon: "\u{1F9EE}",
    description: "Carton fabrique par gamme, avec detail mensuel/journalier en filtrant sur un article.",
  },
  {
    label: "Rapport Dechets",
    href: "/production/rapport/dechets",
    pageKey: "productionRapportDechets",
    icon: "\u{1F5D1}\u{FE0F}",
    description: "Par code : pieces fabriquees vs pieces jetees (dechet), et le % de dechet.",
  },
  {
    label: "Pertes de vrac",
    href: "/production/rapport/pertes-vrac",
    pageKey: "productionRapportPertesVrac",
    icon: "\u{1F4A7}",
    description:
      "Codes dont le reste de vrac est perdu 5 jours apres le Fin programme du Conditionnement : ceux qui perdent plus de 100 kg.",
  },
  {
    label: "Eau / Base / MP par type",
    href: "/production/rapport/eau-base-mp",
    pageKey: "productionRapportCompositionVrac",
    icon: "\u{1F9EA}",
    description:
      "Par type de produit (lait, creme, serum, huile...) : % eau et % base a remplir, puis kg d'eau, de base et de MP du vrac fabrique ; et le total des flacons, pots, capsules, sleeves, cartons... utilises.",
  },
  {
    label: "Cout Reel (piece/gramme)",
    href: "/production/rapport/cout-reel",
    pageKey: "productionRapportCoutReel",
    icon: "\u{1F4B0}",
    description:
      "Par article : cout reel (vrac/conditionnement, electricite machine, journaliers) sur une periode.",
  },
  {
    label: "Flux par Code",
    href: "/production/rapport/flux-code",
    pageKey: "productionRapportFluxCode",
    icon: "\u{1F50D}",
    description:
      "Tape un code : PL, PD, TO/TI qui ont livre la matiere, entree stock du produit fini, et livraison/proforma si deja sorti.",
  },
  {
    label: "Codes par Produit",
    href: "/production/rapport/codes-produit",
    pageKey: "productionRapportCodesProduit",
    icon: "\u{1F4CB}",
    description: "Ecris un produit : tous ses codes avec le vrac fabrique, les cartons fabriques et ce qui reste en stock.",
  },
  {
    label: "Heures Supplementaires",
    href: "/production/rapport/heures-sup",
    pageKey: "productionRapportHeuresSup",
    icon: "\u{23F0}",
    description:
      "Par fournee (Fabrication/Conditionnement/Emballage) : heures normales, heures sup (au-dela de 8h), jour sup (samedi).",
  },
  {
    label: "Manque Articles",
    href: "/production/rapport/manque-articles",
    pageKey: "productionRapportManqueArticles",
    icon: "\u{1F6A8}",
    description:
      "Commandes en cours/BL transforme/stand : besoin des recettes (fabrication+conditionnement) vs stock Depot E, seulement ce qui manque.",
  },
] as const;

export default async function RapportPage() {
  noStore();
  const currentUser = await getCurrentStockUser();
  const pageViewMap = await getPageViewMap(currentUser);
  const visibleTiles = TILES.filter((tile) => pageViewMap[tile.pageKey] ?? false);

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#edf8ff_0%,#f8fcff_48%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">
                ERP Rodis
              </p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">Rapport</h1>
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/production" label="Retour production" />
              <RefreshButton />
            </div>
          </div>
        </section>

        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visibleTiles.map((tile) => (
            <Link
              key={tile.href}
              href={tile.href}
              className="group flex flex-col gap-3 rounded-[1.75rem] border border-black/5 bg-white p-6 shadow-[0_18px_40px_rgba(15,23,42,0.06)] transition hover:-translate-y-1 hover:shadow-[0_22px_44px_rgba(15,23,42,0.12)]"
            >
              <span className="text-4xl" aria-hidden="true">
                {tile.icon}
              </span>
              <span className="text-lg font-bold text-slate-900">{tile.label}</span>
              <span className="text-sm text-slate-600">{tile.description}</span>
            </Link>
          ))}
        </section>
      </div>
    </main>
  );
}
