import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { supabaseServer } from "@/lib/supabase-server";
import { lireToutesLesLignes } from "@/lib/lire-toutes-les-lignes";
import { getCurrentStockUser, isAdminUser } from "@/lib/stock-auth";
import { ajouterJours, formaterDollars, jourDuTogo, resumerParJour, totalDesJours, type LigneUsage } from "@/lib/usage-ia-resume";
import { lireChargesVercel, vercelParJour, vercelParService } from "@/lib/usage-vercel";
import { formaterOctets, lireTailleBase } from "@/lib/usage-supabase";
import { AccesReserve } from "../acces-reserve";

// Combien coute l'ERP par jour, en dollars : une colonne pour les photos de Transfer Order, une pour les questions de l'Accueil (IA),
// une pour Vercel quand son jeton est branche. Les lignes de l'IA viennent de usage_ia (lib/usage-ia.ts).
// Reserve aux admins : ce sont des chiffres de facturation.

const PERIODES = [7, 30, 90];
const JOURS_LUS = 90;

type SearchParams = Promise<{ jours?: string }>;

const jourCourt = (jour: string) =>
  new Date(`${jour}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });

// "Table pas encore creee" : le script scripts/sql/add_usage_ia.sql n'a pas ete lance
const tableAbsente = (message: string) => /usage_ia/.test(message) && /(does not exist|schema cache|could not find)/i.test(message);

function Carte({
  titre,
  photos,
  questions,
  vercel,
  total,
}: {
  titre: string;
  photos: { nombre: number; dollars: number };
  questions: { nombre: number; dollars: number };
  vercel: number | null;
  total: number;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-xs font-bold uppercase tracking-[0.14em] text-slate-500">{titre}</p>
      <p className="mt-2 text-3xl font-black tracking-tight text-slate-900">{formaterDollars(total)}</p>
      <dl className="mt-3 space-y-1 text-sm">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-slate-600">Photos <span className="text-xs text-slate-400">({photos.nombre})</span></dt>
          <dd className="font-semibold text-sky-800">{formaterDollars(photos.dollars)}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-slate-600">Questions <span className="text-xs text-slate-400">({questions.nombre})</span></dt>
          <dd className="font-semibold text-violet-800">{formaterDollars(questions.dollars)}</dd>
        </div>
        {vercel !== null ? (
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-slate-600">Vercel</dt>
            <dd className="font-semibold text-slate-800">{formaterDollars(vercel)}</dd>
          </div>
        ) : null}
      </dl>
    </div>
  );
}

export default async function DepenseIaPage({ searchParams }: { searchParams: SearchParams }) {
  noStore();
  const params = await searchParams;
  const utilisateur = await getCurrentStockUser();
  if (!isAdminUser(utilisateur)) return <AccesReserve />;

  const demande = Number(params.jours);
  const jours = PERIODES.includes(demande) ? demande : 30;
  const aujourdhui = jourDuTogo(new Date());

  // Un jour de marge avant la premiere date : le decoupage par jour se fait ensuite (heure du Togo)
  const debut = `${ajouterJours(aujourdhui, -JOURS_LUS)}T00:00:00Z`;
  const [{ rows, error }, vercelLu, tailleBase] = await Promise.all([
    lireToutesLesLignes<LigneUsage>((from, to) =>
      supabaseServer.from("usage_ia").select("cree_le, fonction, cout_usd").gte("cree_le", debut).order("id", { ascending: true }).range(from, to)
    ),
    lireChargesVercel(ajouterJours(aujourdhui, -JOURS_LUS), aujourdhui),
    lireTailleBase(),
  ]);

  const manque = error ? tableAbsente(error.message) : false;
  const vercelBranche = vercelLu.etat === "ok";
  const tousLesJours = resumerParJour(rows, JOURS_LUS, aujourdhui, vercelLu.etat === "ok" ? vercelParJour(vercelLu.charges) : undefined);
  const lignesTableau = tousLesJours.slice(0, jours);
  const cartes = [
    { titre: "Aujourd'hui", ...totalDesJours(tousLesJours.slice(0, 1)) },
    { titre: "7 derniers jours", ...totalDesJours(tousLesJours.slice(0, 7)) },
    { titre: "30 derniers jours", ...totalDesJours(tousLesJours.slice(0, 30)) },
  ];
  const totalPeriode = totalDesJours(lignesTableau);
  const servicesVercel = vercelLu.etat === "ok" ? vercelParService(vercelLu.charges, lignesTableau.map((jour) => jour.jour)) : [];
  const premierJour = rows.length > 0 ? jourDuTogo(rows[0].cree_le) : null;

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#f2f7ff_0%,#fbfdff_50%,#ffffff_100%)] px-6 py-8 text-slate-900 lg:px-10">
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <section className="rounded-[2rem] border border-black/5 bg-white/85 p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)] backdrop-blur">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.18em] text-sky-700">Administration</p>
              <h1 className="mt-2 text-3xl font-black tracking-tight sm:text-4xl">Consommation par jour</h1>
              <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
                Combien coûtent la lecture des photos de Transfer Order et les questions posées sur l&apos;Accueil (IA), puis Vercel, en dollars, jour par jour (heure du Togo).
              </p>
            </div>
            <div className="flex items-center gap-3">
              <BackButton href="/admin" label="Retour Admin" />
              <RefreshButton />
            </div>
          </div>
        </section>

        {vercelLu.etat === "non_branche" ? (
          <section className="rounded-[1.75rem] border border-sky-200 bg-sky-50 px-6 py-5 text-sm text-sky-950">
            <p className="font-bold">Vercel n&apos;est pas encore branché.</p>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>Sur Vercel : Account Settings → Tokens → Create Token (choisis ton équipe, durée 1 an). Copie le jeton, tu ne le reverras plus.</li>
              <li>
                Sur le projet Vercel : Settings → Environment Variables → ajoute <span className="font-mono">CONSO_VERCEL_TOKEN</span> (le jeton, coche « Sensitive ») et{" "}
                <span className="font-mono">CONSO_VERCEL_EQUIPE</span> (l&apos;identifiant ou le « slug » de l&apos;équipe, dans Team Settings → General).
              </li>
              <li>Redéploie le projet (Deployments → les trois points → Redeploy), puis rouvre cette page.</li>
            </ol>
            <p className="mt-2 text-xs text-sky-800">Ne colle jamais le jeton dans une discussion : il se pose seulement dans ces variables.</p>
          </section>
        ) : vercelLu.etat === "erreur" ? (
          <section className="rounded-[1.75rem] border border-red-200 bg-red-50 px-6 py-4 text-sm font-medium text-red-700">{vercelLu.message}</section>
        ) : null}

        {manque ? (
          <section className="rounded-[1.75rem] border border-amber-200 bg-amber-50 px-6 py-5 text-sm text-amber-900">
            <p className="font-bold">Le comptage n&apos;est pas encore activé.</p>
            <p className="mt-1">
              Il manque une petite table dans la base : lance le script <span className="font-mono">scripts/sql/add_usage_ia.sql</span> dans Supabase (SQL Editor), une seule fois.
              Les photos et les questions continuent de marcher en attendant ; elles ne sont simplement pas comptées.
            </p>
          </section>
        ) : error ? (
          <section className="rounded-[1.75rem] border border-red-200 bg-red-50 px-6 py-4 text-sm font-medium text-red-700">{error.message}</section>
        ) : (
          <>
            <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {cartes.map((carte) => (
                <Carte key={carte.titre} {...carte} vercel={vercelBranche ? carte.vercel : null} />
              ))}
            </section>

            <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-6 py-4">
                <h2 className="text-lg font-black text-slate-900">Jour par jour</h2>
                <div className="flex gap-2">
                  {PERIODES.map((periode) => (
                    <Link
                      key={periode}
                      href={`/admin/depense-ia?jours=${periode}`}
                      className={`rounded-full border px-4 py-1.5 text-sm font-semibold ${
                        periode === jours ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-700"
                      }`}
                    >
                      {periode} jours
                    </Link>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-separate border-spacing-0 text-left text-sm">
                  <thead>
                    <tr className="bg-slate-800 text-white">
                      <th className="px-4 py-3 font-bold">Jour</th>
                      <th className="px-3 py-3 text-right font-bold">Photos</th>
                      <th className="bg-sky-700 px-3 py-3 text-right font-bold">Photos $</th>
                      <th className="px-3 py-3 text-right font-bold">Questions</th>
                      <th className="bg-violet-700 px-3 py-3 text-right font-bold">Questions $</th>
                      {vercelBranche ? <th className="bg-slate-600 px-3 py-3 text-right font-bold">Vercel $</th> : null}
                      <th className="bg-slate-900 px-4 py-3 text-right font-bold">Total $</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lignesTableau.map((jour, index) => {
                      const vide = jour.photos.nombre + jour.questions.nombre === 0;
                      const toutVide = vide && jour.vercel === 0;
                      return (
                        <tr key={jour.jour} className={jour.jour === aujourdhui ? "bg-amber-50" : index % 2 === 0 ? "bg-white" : "bg-slate-50"}>
                          <td className="border-b border-slate-200 px-4 py-2.5 font-semibold text-slate-900">
                            {jourCourt(jour.jour)}
                            {jour.jour === aujourdhui ? <span className="ml-2 rounded-full bg-amber-200 px-2 py-0.5 text-xs font-bold text-amber-900">aujourd&apos;hui</span> : null}
                          </td>
                          <td className="border-b border-slate-200 px-3 py-2.5 text-right text-slate-600">{vide ? "–" : jour.photos.nombre}</td>
                          <td className="border-b border-slate-200 bg-sky-50 px-3 py-2.5 text-right font-semibold text-sky-900">{vide ? "–" : formaterDollars(jour.photos.dollars)}</td>
                          <td className="border-b border-slate-200 px-3 py-2.5 text-right text-slate-600">{vide ? "–" : jour.questions.nombre}</td>
                          <td className="border-b border-slate-200 bg-violet-50 px-3 py-2.5 text-right font-semibold text-violet-900">{vide ? "–" : formaterDollars(jour.questions.dollars)}</td>
                          {vercelBranche ? (
                            <td className="border-b border-slate-200 bg-slate-100 px-3 py-2.5 text-right font-semibold text-slate-800">{jour.vercel === 0 ? "–" : formaterDollars(jour.vercel)}</td>
                          ) : null}
                          <td className="border-b border-slate-200 px-4 py-2.5 text-right font-black text-slate-900">{toutVide ? "–" : formaterDollars(jour.total)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="font-black">
                      <td className="bg-slate-800 px-4 py-3 text-white">Total {jours} jours</td>
                      <td className="bg-slate-200 px-3 py-3 text-right text-slate-900">{totalPeriode.photos.nombre}</td>
                      <td className="bg-sky-200 px-3 py-3 text-right text-sky-950">{formaterDollars(totalPeriode.photos.dollars)}</td>
                      <td className="bg-slate-200 px-3 py-3 text-right text-slate-900">{totalPeriode.questions.nombre}</td>
                      <td className="bg-violet-200 px-3 py-3 text-right text-violet-950">{formaterDollars(totalPeriode.questions.dollars)}</td>
                      {vercelBranche ? <td className="bg-slate-300 px-3 py-3 text-right text-slate-950">{formaterDollars(totalPeriode.vercel)}</td> : null}
                      <td className="bg-slate-900 px-4 py-3 text-right text-white">{formaterDollars(totalPeriode.total)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>

            {servicesVercel.length > 0 ? (
              <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
                <div className="border-b border-slate-100 px-6 py-4">
                  <h2 className="text-lg font-black text-slate-900">Vercel : ce qui coûte, sur {jours} jours</h2>
                </div>
                <table className="w-full text-left text-sm">
                  <tbody>
                    {servicesVercel.slice(0, 10).map((ligne, index) => (
                      <tr key={ligne.service} className={index % 2 === 0 ? "bg-white" : "bg-slate-50"}>
                        <td className="border-b border-slate-200 px-6 py-2.5 text-slate-800">{ligne.service}</td>
                        <td className="border-b border-slate-200 px-6 py-2.5 text-right font-semibold text-slate-900">{formaterDollars(ligne.dollars)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ) : null}

            <section className="rounded-[1.75rem] border border-black/5 bg-white px-6 py-4 text-sm text-slate-700 shadow-sm">
              <p>
                <span className="font-bold text-slate-900">Supabase</span>
                {tailleBase !== null ? <> : la base de données fait <span className="font-bold">{formaterOctets(tailleBase)}</span> aujourd&apos;hui.</> : "."}{" "}
                Ses dollars ne peuvent pas être lus par l&apos;ERP : regarde Supabase → Organization → Usage.
              </p>
            </section>

            <p className="px-2 text-xs leading-5 text-slate-500">
              {vercelBranche
                ? "Vercel : la consommation du jour (sans l'abonnement ni le crédit inclus), d'après sa facturation ; sa journée suit l'heure de Californie. "
                : ""}
              Montants IA estimés : jetons lus par l&apos;IA × tarif public du modèle (Opus 5.5 : 4 $ et 20 $ par million de jetons). La facture exacte est sur console.anthropic.com.
              {premierJour
                ? ` Les appels sont comptés depuis le ${jourCourt(premierJour)} ; avant, rien n'était enregistré.`
                : " Rien n'est encore compté : la première photo ou la première question apparaîtra ici."}
            </p>
          </>
        )}
      </div>
    </main>
  );
}
