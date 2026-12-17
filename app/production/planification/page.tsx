import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { canViewPageUser, canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { calculerProposition, NOMBRE_DE_JOURS } from "./donnees";
import { Proposition } from "./proposition";
import { ListeACompleter } from "./a-completer";
import { prochainJourDeTravail, type NonPlanifie, type RaisonNonPlanifie } from "@/lib/planification-calcul";
import { jourChoisiValide, libelleMois, lireQuantites, moisValide } from "@/lib/pdp-calcul";
import { capaciteDuMois, dernierJourDuMois } from "@/lib/capacite-mois";
import { bornesDateSaisie } from "@/lib/date-saisie";
import { AvisCapacite } from "@/app/production/pdp/avis-capacite";

// La proposition lit commandes, stocks, recettes et programmes : quelques secondes
export const maxDuration = 60;

const RAISONS: { cle: RaisonNonPlanifie; titre: string }[] = [
  { cle: "composants", titre: "Articles de conditionnement manquants" },
  { cle: "recette", titre: "Pas de recette de conditionnement" },
  { cle: "chaine", titre: "Aucune chaine ou aucune cadence" },
  { cle: "fiche", titre: "Fiche article incomplete" },
  { cle: "delai", titre: "Les chaines sont pleines" },
];

function NonPlanifies({ titre, produits, ouvert }: { titre: string; produits: NonPlanifie[]; ouvert: boolean }) {
  return (
    <details open={ouvert} className="overflow-hidden rounded-[1.75rem] border border-red-200 bg-white">
      <summary className="cursor-pointer px-5 py-4 text-sm font-bold text-red-800">
        {titre} ({produits.length})
      </summary>
      <div className="overflow-x-auto border-t border-red-100">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="px-4 py-3 font-semibold">Produit</th>
              <th className="px-4 py-3 font-semibold">Cartons non programmes</th>
              <th className="px-4 py-3 font-semibold">Pour</th>
              <th className="px-4 py-3 font-semibold">Ce qui manque</th>
            </tr>
          </thead>
          <tbody>
            {produits.map((produit) => (
              <tr key={`${produit.articleId}-${produit.motif}-${produit.raison}`} className="border-t border-slate-100 align-top">
                <td className="px-4 py-2 font-semibold text-slate-900">{produit.nom}</td>
                <td className="px-4 py-2 text-slate-700">{produit.cartons.toLocaleString("fr-FR")}</td>
                <td className="px-4 py-2 text-slate-600">{produit.motif === "commande" ? "Commande" : "Stock"}</td>
                <td className="px-4 py-2 text-slate-600">
                  {produit.details.map((detail) => (
                    <p key={detail}>{detail}</p>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export default async function PlanificationPage({
  searchParams,
}: {
  searchParams: Promise<{ calculer?: string; debut?: string; pdp?: string; mois?: string }>;
}) {
  noStore();
  const params = await searchParams;
  const utilisateur = await getCurrentStockUser();
  const peutVoir = await canViewPageUser(utilisateur, "planificationAuto");
  const peutCreer =
    (await canWritePageUser(utilisateur, "planificationAuto")) && (await canWritePageUser(utilisateur, "programeParLigne"));
  const peutModifierArticles = await canWritePageUser(utilisateur, "articlesProduitFini");

  const minimum = prochainJourDeTravail();
  // Venue du PDP : les quantites choisies remplacent le calcul des commandes et du stock, et le programme commence le jour choisi dans le PDP
  // (jamais tout seul demain : sans jour valable dans le mois, rien n'est calcule tant qu'il n'est pas choisi)
  const voulus = params.pdp !== undefined ? lireQuantites(params.pdp) : undefined;
  const moisPdp = voulus && moisValide(params.mois) ? params.mois : null;
  const jourChoisi = moisPdp
    ? jourChoisiValide(params.debut, `${moisPdp}-01` > minimum ? `${moisPdp}-01` : minimum, dernierJourDuMois(moisPdp))
    : jourChoisiValide(params.debut, minimum);
  const debut = jourChoisi ?? (voulus ? "" : minimum);

  let proposition: Awaited<ReturnType<typeof calculerProposition>> | null = null;
  let erreur: string | null = null;
  if (peutVoir && params.calculer === "1" && debut) {
    try {
      proposition = await calculerProposition(debut, voulus, moisPdp ? dernierJourDuMois(moisPdp) : undefined);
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
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">Planification automatique</h1>
              <p className="mt-2 max-w-3xl text-sm text-slate-600">
                D&apos;abord les manques des commandes (la plus ancienne en premier, sans les commandes Stand), sur toutes les chaines libres ; le stock passe
                ensuite : un produit dont le reste apres toutes les livraisons arrive au Min remonte au Max, et on continue jusqu&apos;au Max tant que des
                programmes sont en cours. Une commande prend toutes les chaines qui savent la faire le meme jour (une 2eme journee seulement si elles ne suffisent pas) ; le
                stock se melange : chaque jour les produits prennent une chaine chacun a tour de role (le plus en manque d&apos;abord), puis les chaines restees
                libres, pour arriver ensemble vers leur Max. Vrac par 50 kg ; en automatique, une chaine qui fait sa journee entiere prepare des preparations pleines (le vrac monte au batch entier, comme
                le programme par ligne) et fait les cartons en plus en heures supplementaires (une heure au maximum par chaine et par jour). Journees de 8 h par chaine, du lundi au vendredi. S&apos;il manque des articles de conditionnement, on
                programme au moins ce que ceux qui sont en stock permettent ; le reste attend (liste en bas) et est propose de nouveau, avec une
                notification, quand des articles rentrent. Sur chaque ligne, « Changer l&apos;article » ouvre la meme liste que le programme par ligne
                (les produits que la chaine accepte) : les quantites se remplissent toutes seules avec ce qu&apos;il reste de la journee de la chaine,
                et tu peux ensuite les changer comme tu veux.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <BackButton href="/production" label="Retour production" />
              <RefreshButton />
            </div>
          </div>
          {peutVoir ? (
            <form method="get" className="mt-4 flex flex-wrap items-end gap-3">
              <input type="hidden" name="calculer" value="1" />
              {voulus ? <input type="hidden" name="pdp" value={params.pdp} /> : null}
              {moisPdp ? <input type="hidden" name="mois" value={moisPdp} /> : null}
              <label className="grid gap-1 text-xs font-semibold text-slate-500">
                Premier jour
                <input
                  type="date"
                  name="debut"
                  min={minimum}
                  max={moisPdp ? dernierJourDuMois(moisPdp) : bornesDateSaisie().max}
                  required={Boolean(voulus)}
                  defaultValue={debut}
                  className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900"
                />
              </label>
              <button type="submit" className="rounded-2xl bg-sky-700 px-6 py-3 text-sm font-semibold text-white">
                Calculer la proposition
              </button>
              <span className="text-xs text-slate-500">Rien n&apos;est enregistre par ce calcul.</span>
            </form>
          ) : (
            <p className="mt-4 text-sm font-semibold text-red-700">Cette page n&apos;est pas ouverte pour ce compte.</p>
          )}
        </section>

        {voulus ? (
          <p className="rounded-2xl border border-sky-200 bg-sky-50 px-5 py-4 text-sm text-sky-900">
            Programme venu du PDP{moisPdp ? ` (${libelleMois(moisPdp)})` : ""} : {voulus.size} produit(s),{" "}
            {[...voulus.values()].reduce((somme, q) => somme + q.cartons, 0).toLocaleString("fr-FR")} cartons. La planification utilise ces quantites a
            la place de son propre calcul.{" "}
            <Link href="/production/planification" className="font-semibold underline">
              Revenir au calcul normal
            </Link>
          </p>
        ) : null}

        {erreur ? <p className="rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-800">{erreur}</p> : null}

        {voulus && !debut && params.calculer === "1" ? (
          <p className="rounded-2xl border border-amber-300 bg-amber-50 px-5 py-4 text-sm font-semibold text-amber-900">
            Choisis le premier jour des PL{moisPdp ? ` (dans ${libelleMois(moisPdp)})` : ""}, puis clique sur &quot;Calculer la proposition&quot; : rien ne commence tout seul demain.
          </p>
        ) : null}

        {proposition ? (
          <>
            <p className="text-sm font-semibold text-slate-700">
              {proposition.nombreProduits} produit(s) a produire : {proposition.lignes.length} ligne(s) proposees sur{" "}
              {new Set(proposition.lignes.map((l) => l.date)).size} journee(s), {proposition.nonPlanifies.length} non programme(s).
            </p>
            {moisPdp ? <AvisCapacite mois={libelleMois(moisPdp)} capacite={capaciteDuMois(proposition.nonPlanifies)} /> : null}
            {proposition.aCompleter.length > 0 ? (
              <ListeACompleter produits={proposition.aCompleter} peutModifier={peutModifierArticles} />
            ) : null}
            {proposition.lignes.length > 0 ? (
              <Proposition
                key={proposition.lignes.map((l) => `${l.cle}:${l.cartons}`).join("|")}
                lignes={proposition.lignes}
                fabrications={proposition.fabrications}
                peutCreer={peutCreer}
                articles={proposition.articlesChoix}
                chaines={proposition.chaines}
              />
            ) : (
              <p className="text-sm text-slate-500">Rien a programmer sur les {NOMBRE_DE_JOURS} prochaines journees.</p>
            )}
            {RAISONS.map(({ cle, titre }) => {
              const produits = proposition.nonPlanifies.filter((p) => p.raison === cle);
              return produits.length > 0 ? <NonPlanifies key={cle} titre={titre} produits={produits} ouvert={cle === "composants"} /> : null;
            })}
          </>
        ) : null}
      </div>
    </main>
  );
}
