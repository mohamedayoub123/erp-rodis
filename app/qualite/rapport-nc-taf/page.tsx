import { redirect } from "next/navigation";
import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { canViewPageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { TestLaboLineChart } from "../rapport/test-labo-line-chart";
import { moisLabel } from "@/lib/mois";
import {
  fetchAllRows,
  type NcRow,
  type TafRow,
  type Compte,
  nouveauCompte,
  parseAnnee,
  parsePeriode,
  parseProcessus,
  periodeRank,
  moisKeyFromDate,
  moisRange,
  pct,
  pctLabel,
} from "./donnees";

export default async function RapportNcTafPage() {
  noStore();
  const currentUser = await getCurrentStockUser();
  if (!(await canViewPageUser(currentUser, "qualiteRapportNcTaf"))) {
    redirect("/qualite");
  }

  const [ncRows, tafRows] = await Promise.all([
    fetchAllRows<NcRow>(
      "qualite_nc_confidentiel",
      "audit, numero, processus_concerne, statut_correction, statut_ac, created_at, date_realisation_correction, date_realisation_ac"
    ),
    fetchAllRows<TafRow>(
      "qualite_taf_confidentiel",
      "audit, numero, processus_concerne, statut, created_at, date_realisation"
    ),
  ]);

  // --- Croise Annee x Audit ---
  type AnneeAuditRow = Compte & { annee: string; periode: string };
  const parAnneeAudit = new Map<string, AnneeAuditRow>();
  function getOrCreateAnneeAudit(annee: string, periode: string): AnneeAuditRow {
    const key = `${annee}::${periode}`;
    const current = parAnneeAudit.get(key);
    if (current) return current;
    const created: AnneeAuditRow = { annee, periode, ...nouveauCompte() };
    parAnneeAudit.set(key, created);
    return created;
  }

  // --- Par processus concerne ---
  type ProcessusRow = Compte & { processus: string };
  const parProcessus = new Map<string, ProcessusRow>();
  function getOrCreateProcessus(processus: string): ProcessusRow {
    const current = parProcessus.get(processus);
    if (current) return current;
    const created: ProcessusRow = { processus, ...nouveauCompte() };
    parProcessus.set(processus, created);
    return created;
  }

  for (const row of ncRows) {
    const annee = parseAnnee(row.numero);
    const periode = parsePeriode(row.audit, row.numero);
    const processus = parseProcessus(row.processus_concerne);
    const correctionRealisee = row.statut_correction === "REALISEE";
    const acRealisee = row.statut_ac === "REALISEE";

    const anneeAudit = getOrCreateAnneeAudit(annee, periode);
    anneeAudit.nbNc += 1;
    if (correctionRealisee) anneeAudit.ncCorrectionRealisees += 1;
    if (acRealisee) anneeAudit.ncAcRealisees += 1;

    const proc = getOrCreateProcessus(processus);
    proc.nbNc += 1;
    if (correctionRealisee) proc.ncCorrectionRealisees += 1;
    if (acRealisee) proc.ncAcRealisees += 1;
  }

  for (const row of tafRows) {
    const annee = parseAnnee(row.numero);
    const periode = parsePeriode(row.audit, row.numero);
    const processus = parseProcessus(row.processus_concerne);
    const estRealisee = row.statut === "CLOTUREE";

    const anneeAudit = getOrCreateAnneeAudit(annee, periode);
    anneeAudit.nbTaf += 1;
    if (estRealisee) anneeAudit.tafRealisees += 1;

    const proc = getOrCreateProcessus(processus);
    proc.nbTaf += 1;
    if (estRealisee) proc.tafRealisees += 1;
  }

  const croiseRows = [...parAnneeAudit.values()].sort((a, b) => {
    if (a.annee !== b.annee) return b.annee.localeCompare(a.annee);
    return periodeRank(a.periode) - periodeRank(b.periode);
  });

  // Sous-totaux par annee, dans l'ordre d'affichage (juste apres les lignes
  // de cette annee).
  const anneesOrder = [...new Set(croiseRows.map((r) => r.annee))];
  const totalParAnnee = new Map<string, AnneeAuditRow>();
  for (const row of croiseRows) {
    const current = totalParAnnee.get(row.annee) ?? { annee: row.annee, periode: "Total", ...nouveauCompte() };
    current.nbNc += row.nbNc;
    current.ncCorrectionRealisees += row.ncCorrectionRealisees;
    current.ncAcRealisees += row.ncAcRealisees;
    current.nbTaf += row.nbTaf;
    current.tafRealisees += row.tafRealisees;
    totalParAnnee.set(row.annee, current);
  }

  const displayRows: (AnneeAuditRow & { isSubtotal?: boolean })[] = [];
  for (const annee of anneesOrder) {
    for (const row of croiseRows.filter((r) => r.annee === annee)) {
      displayRows.push(row);
    }
    const subtotal = totalParAnnee.get(annee);
    if (subtotal) displayRows.push({ ...subtotal, isSubtotal: true });
  }

  // Les processus les plus concernes (NC+TAF) en tete - pas alphabetique,
  // pour faire remonter directement ce qui merite le plus d'attention.
  const processusRows = [...parProcessus.values()].sort(
    (a, b) => b.nbNc + b.nbTaf - (a.nbNc + a.nbTaf)
  );

  const grandTotal = croiseRows.reduce(
    (acc, r) => ({
      nbNc: acc.nbNc + r.nbNc,
      ncCorrectionRealisees: acc.ncCorrectionRealisees + r.ncCorrectionRealisees,
      ncAcRealisees: acc.ncAcRealisees + r.ncAcRealisees,
      nbTaf: acc.nbTaf + r.nbTaf,
      tafRealisees: acc.tafRealisees + r.tafRealisees,
    }),
    nouveauCompte()
  );

  // Evolution dans le temps du % realise - CUMULE (pas juste le % des
  // items crees ce mois-la) : "a fin de ce mois, quelle part de TOUT ce qui
  // a ete ouvert depuis le debut a deja ete cloturee" - demande explicite
  // ("comment on evalue le % de realisation" dans le temps). Un % par
  // cohorte du mois de creation serait trompeur ici (un NC recent n'a
  // souvent pas encore eu le temps d'etre cloture, meme si tout se passe
  // normalement) - le cumule montre la vraie tendance de rattrapage.
  //
  // Fiable seulement si les dates de realisation sont remplies sur les
  // anciennes lignes deja realisees - voir scripts/sql/
  // add_date_realisation_nc_taf.sql et add_date_realisation_correction_ac_nc.sql
  // (backfill sur updated_at, la seule estimation disponible pour le passe).
  const ncCreationMonths = ncRows.map((r) => moisKeyFromDate(r.created_at));
  const ncCorrectionRealisationMonths = ncRows.map((r) => moisKeyFromDate(r.date_realisation_correction));
  const ncAcRealisationMonths = ncRows.map((r) => moisKeyFromDate(r.date_realisation_ac));
  const tafCreationMonths = tafRows.map((r) => moisKeyFromDate(r.created_at));
  const tafRealisationMonths = tafRows.map((r) => moisKeyFromDate(r.date_realisation));

  const currentMonthKey = new Date().toISOString().slice(0, 7);
  const toutesLesMoisCreation = [...ncCreationMonths, ...tafCreationMonths].filter(
    (m): m is string => m !== null
  );
  const premierMois =
    toutesLesMoisCreation.length > 0 ? [...toutesLesMoisCreation].sort()[0] : currentMonthKey;
  const monthKeys = moisRange(premierMois, currentMonthKey);

  function pctCumuleParMois(creationMonths: (string | null)[], realisationMonths: (string | null)[]) {
    return monthKeys.map((mk) => {
      const cumulNb = creationMonths.filter((m) => m !== null && m <= mk).length;
      const cumulRealise = realisationMonths.filter((m) => m !== null && m <= mk).length;
      return pct(cumulRealise, cumulNb) ?? 0;
    });
  }

  const evolutionSeries = [
    {
      key: "pct_nc_correction",
      label: "% NC Correction realisee (cumule)",
      color: "#7c3aed",
      values: pctCumuleParMois(ncCreationMonths, ncCorrectionRealisationMonths),
    },
    {
      key: "pct_nc_ac",
      label: "% NC AC realisee (cumule)",
      color: "#c026d3",
      values: pctCumuleParMois(ncCreationMonths, ncAcRealisationMonths),
    },
    {
      key: "pct_taf",
      label: "% TAF realise (cumule)",
      color: "#0284c7",
      values: pctCumuleParMois(tafCreationMonths, tafRealisationMonths),
    },
  ];
  const monthLabels = monthKeys.map(moisLabel);

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#f5f0ff_0%,#faf8ff_50%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-violet-700">ERP Rodis</p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">Rapport NC &amp; TAF</h1>
              <p className="mt-2 text-sm text-slate-600">
                Nombre de NC et de TAF par audit (A1 a A4) et par annee, et par processus concerne -
                Correction et AC compte separement pour les NC, jamais un seul chiffre global.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/qualite" label="Retour qualite" />
              <RefreshButton />
            </div>
          </div>
        </section>

        <section className="grid gap-3 sm:grid-cols-4 xl:grid-cols-8">
          <div className="rounded-2xl bg-violet-50 px-4 py-3 text-sm">
            NC :<span className="ml-2 font-bold text-violet-900">{grandTotal.nbNc}</span>
          </div>
          <div className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm">
            NC Correction realisees :
            <span className="ml-2 font-bold text-emerald-900">{grandTotal.ncCorrectionRealisees}</span>
          </div>
          <div className="rounded-2xl bg-amber-50 px-4 py-3 text-sm">
            % NC Correction :
            <span className="ml-2 font-bold text-amber-900">
              {pctLabel(grandTotal.ncCorrectionRealisees, grandTotal.nbNc)}
            </span>
          </div>
          <div className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm">
            NC AC realisees :<span className="ml-2 font-bold text-emerald-900">{grandTotal.ncAcRealisees}</span>
          </div>
          <div className="rounded-2xl bg-amber-50 px-4 py-3 text-sm">
            % NC AC :
            <span className="ml-2 font-bold text-amber-900">
              {pctLabel(grandTotal.ncAcRealisees, grandTotal.nbNc)}
            </span>
          </div>
          <div className="rounded-2xl bg-sky-50 px-4 py-3 text-sm">
            TAF :<span className="ml-2 font-bold text-sky-900">{grandTotal.nbTaf}</span>
          </div>
          <div className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm">
            TAF realisees :<span className="ml-2 font-bold text-emerald-900">{grandTotal.tafRealisees}</span>
          </div>
          <div className="rounded-2xl bg-amber-50 px-4 py-3 text-sm">
            % TAF realise :
            <span className="ml-2 font-bold text-amber-900">
              {pctLabel(grandTotal.tafRealisees, grandTotal.nbTaf)}
            </span>
          </div>
        </section>

        <section className="rounded-[1.75rem] border border-black/5 bg-white p-6 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <TestLaboLineChart
            months={monthLabels}
            series={evolutionSeries}
            title="Evolution du % realise dans le temps"
            unit="%"
          />
        </section>

        <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="border-b border-slate-100 px-6 py-4">
            <h2 className="text-lg font-bold text-slate-900">Par annee et par audit</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-semibold">Annee</th>
                  <th className="px-4 py-3 font-semibold">Audit</th>
                  <th className="px-4 py-3 font-semibold">Nb NC</th>
                  <th className="px-4 py-3 font-semibold">Correction realisee</th>
                  <th className="px-4 py-3 font-semibold">% Correction</th>
                  <th className="px-4 py-3 font-semibold">AC realisee</th>
                  <th className="px-4 py-3 font-semibold">% AC</th>
                  <th className="px-4 py-3 font-semibold">Nb TAF</th>
                  <th className="px-4 py-3 font-semibold">TAF realisees</th>
                  <th className="px-4 py-3 font-semibold">% TAF</th>
                  <th className="px-4 py-3 font-semibold">Total (NC+TAF)</th>
                </tr>
              </thead>
              <tbody>
                {displayRows.map((row) => (
                  <tr
                    key={`${row.annee}-${row.periode}`}
                    className={`border-t border-slate-100 ${row.isSubtotal ? "bg-slate-50 font-semibold" : ""}`}
                  >
                    <td className="px-4 py-3 text-slate-900">{row.isSubtotal ? row.annee : ""}</td>
                    <td className="px-4 py-3 text-slate-700">{row.periode}</td>
                    <td className="px-4 py-3 text-slate-700">{row.nbNc}</td>
                    <td className="px-4 py-3 text-emerald-700">{row.ncCorrectionRealisees}</td>
                    <td className="px-4 py-3 text-slate-700">{pctLabel(row.ncCorrectionRealisees, row.nbNc)}</td>
                    <td className="px-4 py-3 text-emerald-700">{row.ncAcRealisees}</td>
                    <td className="px-4 py-3 text-slate-700">{pctLabel(row.ncAcRealisees, row.nbNc)}</td>
                    <td className="px-4 py-3 text-slate-700">{row.nbTaf}</td>
                    <td className="px-4 py-3 text-emerald-700">{row.tafRealisees}</td>
                    <td className="px-4 py-3 text-slate-700">{pctLabel(row.tafRealisees, row.nbTaf)}</td>
                    <td className="px-4 py-3 font-medium text-slate-900">{row.nbNc + row.nbTaf}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="border-b border-slate-100 px-6 py-4">
            <h2 className="text-lg font-bold text-slate-900">Par processus concerne</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-semibold">Processus concerne</th>
                  <th className="px-4 py-3 font-semibold">Nb NC</th>
                  <th className="px-4 py-3 font-semibold">Correction realisee</th>
                  <th className="px-4 py-3 font-semibold">% Correction</th>
                  <th className="px-4 py-3 font-semibold">AC realisee</th>
                  <th className="px-4 py-3 font-semibold">% AC</th>
                  <th className="px-4 py-3 font-semibold">Nb TAF</th>
                  <th className="px-4 py-3 font-semibold">TAF realisees</th>
                  <th className="px-4 py-3 font-semibold">% TAF</th>
                  <th className="px-4 py-3 font-semibold">Total (NC+TAF)</th>
                </tr>
              </thead>
              <tbody>
                {processusRows.map((row) => (
                  <tr key={row.processus} className="border-t border-slate-100">
                    <td className="px-4 py-3 font-medium text-slate-900">{row.processus}</td>
                    <td className="px-4 py-3 text-slate-700">{row.nbNc}</td>
                    <td className="px-4 py-3 text-emerald-700">{row.ncCorrectionRealisees}</td>
                    <td className="px-4 py-3 text-slate-700">{pctLabel(row.ncCorrectionRealisees, row.nbNc)}</td>
                    <td className="px-4 py-3 text-emerald-700">{row.ncAcRealisees}</td>
                    <td className="px-4 py-3 text-slate-700">{pctLabel(row.ncAcRealisees, row.nbNc)}</td>
                    <td className="px-4 py-3 text-slate-700">{row.nbTaf}</td>
                    <td className="px-4 py-3 text-emerald-700">{row.tafRealisees}</td>
                    <td className="px-4 py-3 text-slate-700">{pctLabel(row.tafRealisees, row.nbTaf)}</td>
                    <td className="px-4 py-3 font-medium text-slate-900">{row.nbNc + row.nbTaf}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </main>
  );
}
