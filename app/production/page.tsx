import Link from "next/link";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { getCurrentStockUser, getPageViewMap } from "@/lib/stock-auth";

const TILES = [
  {
    label: "Programme",
    href: "/production/programme",
    pageKey: "programme",
    icon: "\u{1F4C5}",
    description: "Article + machines Fabrication/Conditionnement/Emballage : qt carton et vrac calculees automatiquement selon la capacite machine.",
  },
  {
    label: "Planning Production",
    href: "/production/suivi",
    pageKey: "productionSuiviHub",
    icon: "\u{1F4CB}",
    description: "Suis l'avancement reel par ligne : vrac termine, cartons produits jour par jour.",
  },
  {
    label: "Suivi Production",
    href: "/production/suivi-production",
    pageKey: "productionSuiviProductionListe",
    icon: "\u{1F4CA}",
    description: "Rapports de poste : equipe, dechets, arrets, cadence, poids reel.",
  },
  {
    label: "Programme par ligne",
    href: "/programe-par-ligne",
    pageKey: "programeParLigne",
    icon: "\u{1F5D3}\u{FE0F}",
    description: "Planning du jour par zone/chaine : produit, qt carton, vrac a fabriquer, plateforme.",
  },
  {
    label: "PDP",
    href: "/production/pdp",
    pageKey: "productionPdp",
    icon: "🗓️",
    description: "Programme directeur de production : cartons a fabriquer chaque mois selon le stock Min / Max et les commandes planifiees.",
  },
  {
    label: "Planification auto",
    href: "/production/planification",
    pageKey: "planificationAuto",
    icon: "🤖",
    description: "L'ERP propose les programmes (PL) : manques des commandes d'abord, puis stock Min / Max, selon les chaines.",
  },
  {
    label: "Historique programme",
    href: "/historique-programme",
    pageKey: "historiqueProgramme",
    icon: "\u{1F4DC}",
    description: "Retrouve les programmes deja enregistres (MB1, MB2...).",
  },
  {
    label: "Ravitailleur par ligne",
    href: "/ravitailleur-par-ligne",
    pageKey: "ravitailleurParLigne",
    icon: "\u{1F9CD}",
    description: "Assigne la personne qui approvisionne chaque zone/chaine.",
  },
  {
    label: "Historique Programme Dispatcher",
    href: "/historique-programme-dispatcher",
    pageKey: "historiqueProgrammeDispatcher",
    icon: "\u{1F4D1}",
    description: "Retrouve les enregistrements pris depuis Programme Dispatcher (PD1, PD2...).",
  },
  {
    label: "Code par article",
    href: "/code-par-article",
    pageKey: "codeParArticle",
    icon: "\u{1F3F7}\u{FE0F}",
    description: "Code auto et code manuel de chaque article, modifiables directement ici.",
  },
  {
    label: "Historique Matiere Utilisee",
    href: "/historique-matiere-utilisee",
    pageKey: "historiqueMatiereUtilisee",
    icon: "\u{1F9EE}",
    description: "Par code : quelle matiere premiere, quelle quantite, quel lot et quel prix.",
  },
  {
    label: "Rapport",
    href: "/production/rapport",
    pageKey: "productionRapportHub",
    icon: "\u{1F4C4}",
    description: "Tous les rapports de production.",
  },
  {
    label: "Heures Sup Manuel",
    href: "/production/heures-sup-manuel",
    pageKey: "productionHeuresSupManuel",
    icon: "\u{1F551}",
    description: "Saisie manuelle d'heures sup hors suivi automatique (Sleevage, Impression, Recuperation...).",
  },
  {
    label: "Equipements",
    href: "/production/machines",
    pageKey: "machines",
    icon: "\u{2699}\u{FE0F}",
    description: "Liste des equipements de production : zone, type, capacite.",
  },
  {
    label: "Recette Fabrication",
    href: "/production/recette-fabrication",
    pageKey: "recetteFabrication",
    icon: "\u{1F9EA}",
    description: "Pour chaque produit vrac, la formule : quels articles MP et en quelle quantite.",
  },
  {
    label: "Recette Conditionnement",
    href: "/production/recette-conditionnement",
    pageKey: "recetteConditionnement",
    icon: "\u{1F4E6}",
    description: "Pour chaque produit fini, la formule : quels articles MP et en quelle quantite.",
  },
  {
    label: "Retours Conditionnement",
    href: "/production/retours-conditionnement",
    pageKey: "retoursConditionnement",
    icon: "\u{267B}\u{FE0F}",
    description: "Par PD : les articles de conditionnement restants une fois un article termine, avec retour possible en TO vers le depot general.",
  },
  {
    label: "Vrac a recuperer",
    href: "/production/vrac-a-recuperer",
    pageKey: "productionVracARecuperer",
    icon: "\u{1F6E2}\u{FE0F}",
    description: "Enregistre les articles vrac avec le code du vrac a recuperer : ils entrent dans le Depot B et deviennent utilisables en Fabrication.",
  },
  {
    label: "Besoin Conditionnement",
    href: "/production/besoin-conditionnement",
    pageKey: "productionBesoinConditionnement",
    icon: "📦",
    description: "Tape un ou plusieurs numeros de proforma : les articles de conditionnement necessaires (Recette Conditionnement), le stock, et les articles sans recette.",
  },
  {
    label: "Besoin Fabrication",
    href: "/production/besoin-fabrication",
    pageKey: "productionBesoinFabrication",
    icon: "🧪",
    description: "Tape un ou plusieurs numeros de proforma : le vrac a fabriquer et les matieres premieres necessaires (Recette Fabrication), le stock, les commandes et imports en cours.",
  },
  {
    label: "Stock Alert MP par commande",
    href: "/production/stock-alert-commandes",
    pageKey: "productionStockAlertCommandes",
    icon: "🚨",
    description: "Toutes les commandes ouvertes d'un coup : les matieres premieres dont le stock du Depot E ne suffit pas, avec les commandes (BC) et imports en cours.",
  },
  {
    label: "Noms Conditionnement",
    href: "/production/noms-conditionnement",
    pageKey: "productionNomsConditionnement",
    icon: "👤",
    description: "Liste des chefs de zone, chefs de ligne et ravitailleurs : on les choisit dans Entrer et Entrer par ligne.",
  },
] as const;

export default async function ProductionPage() {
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
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">
                Production
              </h1>
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/" label="Retour accueil" />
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
