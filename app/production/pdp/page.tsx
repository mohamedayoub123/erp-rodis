import { unstable_noStore as noStore } from "next/cache";
import { canViewPageUser, canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { SQL_MOIS_PLANIFIE } from "@/lib/mois-planifie-commande";
import { prochainJourDeTravail } from "@/lib/planification-calcul";
import { lirePdp, type DonneesPdp } from "./donnees";
import { TableauPdp } from "./tableau-pdp";

// Comme la planification : lit commandes, stocks et programmes, quelques secondes
export const maxDuration = 60;

export default async function PdpPage({ searchParams }: { searchParams: Promise<{ calculer?: string }> }) {
  noStore();
  const params = await searchParams;
  const utilisateur = await getCurrentStockUser();
  const peutVoir = await canViewPageUser(utilisateur, "productionPdp");
  const peutModifier = await canWritePageUser(utilisateur, "productionPdp");
  const peutPlanifier = await canViewPageUser(utilisateur, "planificationAuto");

  let donnees: DonneesPdp | null = null;
  let erreur: string | null = null;
  // Le calcul lit tout le stock, les commandes et les programmes (une vingtaine de secondes) : seulement au clic, comme la planification
  if (peutVoir && params.calculer === "1") {
    try {
      donnees = await lirePdp();
    } catch (e) {
      erreur = e instanceof Error ? e.message : "Calcul impossible.";
    }
  }

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#edf8ff_0%,#f8fcff_48%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">ERP Rodis</p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">PDP - Programme Directeur de Production</h1>
              <p className="mt-2 max-w-3xl text-sm text-slate-600">
                Les cartons a fabriquer chaque mois pour chaque produit. Debut du mois = stock + programmes en cours ; on retire les commandes planifiees ce
                mois-la (sans les commandes Stand) ; si le reste est au Min ou en dessous, on fabrique pour remonter au Max (Max - reste), sinon rien ; mais
                tant que des programmes sont en cours et que le Max n&apos;est pas atteint, on complete jusqu&apos;au Max (une fois au Max, on attend le Min). Un
                produit sans Max ne fabrique que le manque de ses commandes. La colonne &quot;A fabriquer&quot; est deja remplie avec cette proposition : modifie la
                quantite si tu veux autre chose, les mois suivants suivent. Choisis d&apos;abord le premier jour des PL (rien ne commence tout seul demain). &quot;Lancer&quot; sur une ligne lance ce produit seul ; &quot;Lancer le programme&quot; lance tout ce
                qui est affiche, dans la Planification automatique.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <BackButton href="/production" label="Retour production" />
              <RefreshButton />
            </div>
          </div>
          {peutVoir ? (
            <form method="get" className="mt-4 flex flex-wrap items-center gap-3">
              <input type="hidden" name="calculer" value="1" />
              <button type="submit" className="rounded-2xl bg-sky-700 px-6 py-3 text-sm font-semibold text-white">
                {donnees ? "Recalculer le PDP" : "Calculer le PDP"}
              </button>
              <span className="text-xs text-slate-500">Rien n&apos;est enregistre par ce calcul (sauf le mois choisi pour une commande).</span>
            </form>
          ) : (
            <p className="mt-4 text-sm font-semibold text-red-700">Cette page n&apos;est pas ouverte pour ce compte.</p>
          )}
        </section>

        {erreur ? <p className="rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-800">{erreur}</p> : null}

        {donnees ? (
          <TableauPdp
            mois={donnees.mois}
            produits={donnees.produits}
            commandes={donnees.commandes}
            moisDisponible={donnees.moisDisponible}
            peutModifier={peutModifier}
            peutPlanifier={peutPlanifier}
            fichierSql={SQL_MOIS_PLANIFIE}
            jourMinimum={prochainJourDeTravail()}
          />
        ) : null}
      </div>
    </main>
  );
}
