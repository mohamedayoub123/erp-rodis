import { supabaseServer } from "@/lib/supabase-server";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { getMonthKey, formatMoisLong } from "@/lib/dates";
import { extractTransitionDate } from "@/lib/commandes";
import { formaterNombre } from "@/lib/formats";

type CommandeRow = {
  id: number;
  numero_proforma: string | null;
  client: string | null;
  statut: string | null;
  commentaire: string | null;
  created_at: string | null;
  fifo_resultats: { quantite_chargee: number | null }[] | null;
};

type MonthStat = {
  monthKey: string;
  cree: number;
  livree: number;
  livreeMoisPrecedent: number;
  // cartons charges sur les commandes livrees ce mois
  qtLivree: number;
};

async function fetchAllCommandesForStatistiqueLivraison() {
  const rows: CommandeRow[] = [];
  let from = 0;
  const pageSize = 1000;

  // PostgREST plafonne chaque requete a ~1000 lignes quel que soit le
  // nombre demande - sans cette boucle, les commandes au-dela de la
  // 1000e (triees par date de creation) etaient invisibles dans les stats.
  while (true) {
    const { data, error } = await supabaseServer
      .from("commandes")
      .select("id, numero_proforma, client, statut, commentaire, created_at, fifo_resultats(quantite_chargee)")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) return { data: rows, error };

    const chunk = (data as unknown as CommandeRow[] | null) ?? [];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return { data: rows, error: null };
}

export default async function StatistiqueLivraisonPage() {
  const { data, error } = await fetchAllCommandesForStatistiqueLivraison();

  const commandes = (data as CommandeRow[] | null) ?? [];

  const statsByMonth = new Map<string, MonthStat>();

  function getMonthStat(monthKey: string) {
    const current = statsByMonth.get(monthKey) ?? {
      monthKey,
      cree: 0,
      livree: 0,
      livreeMoisPrecedent: 0,
      qtLivree: 0,
    };
    statsByMonth.set(monthKey, current);
    return current;
  }

  for (const commande of commandes) {
    const createdMonth = getMonthKey(commande.created_at);
    if (createdMonth) {
      getMonthStat(createdMonth).cree += 1;
    }

    const statut = String(commande.statut || "").toUpperCase();
    if (statut !== "LIVREE") continue;

    const livreeDate = extractTransitionDate(commande.commentaire, "ENCOURS_LIVREE");
    const livreeMonth = getMonthKey(livreeDate);
    if (!livreeMonth) continue;

    const monthStat = getMonthStat(livreeMonth);
    monthStat.livree += 1;
    monthStat.qtLivree += (commande.fifo_resultats ?? []).reduce((somme, ligne) => somme + Number(ligne.quantite_chargee ?? 0), 0);

    if (createdMonth && createdMonth !== livreeMonth) {
      monthStat.livreeMoisPrecedent += 1;
    }
  }

  const months = [...statsByMonth.values()].sort((a, b) => b.monthKey.localeCompare(a.monthKey));
  const total = months.reduce(
    (somme, month) => ({ cree: somme.cree + month.cree, livree: somme.livree + month.livree, qtLivree: somme.qtLivree + month.qtLivree }),
    { cree: 0, livree: 0, qtLivree: 0 }
  );

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#f5f9ff_0%,#fbfdff_50%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-6 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-emerald-700">
                ERP Rodis
              </p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">
                Statistique livraison
              </h1>
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/statistique" label="Retour" />
              <RefreshButton />
            </div>
          </div>
        </section>

        <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          {error ? (
            <div className="p-6">
              <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                {error.message}
              </p>
            </div>
          ) : months.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">Aucune commande trouvee.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Mois</th>
                    <th className="px-4 py-3 font-semibold">Commandes ecrites</th>
                    <th className="px-4 py-3 font-semibold">Commandes livrees</th>
                    <th className="px-4 py-3 text-right font-semibold">Qt livree</th>
                    <th className="px-4 py-3 font-semibold">Livrees / ecrites</th>
                    <th className="px-4 py-3 font-semibold">Dont commandes d&apos;un mois precedent</th>
                  </tr>
                </thead>
                <tbody>
                  {months.map((month) => {
                    const ratio =
                      month.cree > 0 ? Math.round((month.livree / month.cree) * 100) : null;

                    return (
                      <tr key={month.monthKey} className="border-t border-slate-100">
                        <td className="px-4 py-3 font-semibold capitalize text-slate-900">
                          {formatMoisLong(month.monthKey)}
                        </td>
                        <td className="px-4 py-3 text-slate-900">{month.cree}</td>
                        <td className="px-4 py-3 font-semibold text-emerald-700">{month.livree}</td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums text-emerald-700">{formaterNombre(month.qtLivree)}</td>
                        <td className="px-4 py-3 text-slate-600">
                          {ratio === null ? "-" : `${ratio}%`}
                        </td>
                        <td className="px-4 py-3 text-amber-700">
                          {month.livreeMoisPrecedent > 0 ? month.livreeMoisPrecedent : "-"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold text-slate-900">
                    <td className="px-4 py-3">Total</td>
                    <td className="px-4 py-3">{total.cree}</td>
                    <td className="px-4 py-3 text-emerald-700">{total.livree}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-emerald-700">{formaterNombre(total.qtLivree)}</td>
                    <td className="px-4 py-3 text-slate-600">{total.cree > 0 ? `${Math.round((total.livree / total.cree) * 100)}%` : "-"}</td>
                    <td className="px-4 py-3" />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
