import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { lireRapportCompositionVrac } from "@/lib/composition-vrac-donnees";
import { CompositionTable } from "./composition-table";

// Rapport Eau / Base / MP par type : pour chaque type de produit (lait hydratant, lait clarifiant, serum, huile...), on saisit le % d'eau
// et le % de base ; le reste est la MP. Le rapport applique ces pourcentages au vrac saisi dans la Fabrication sur la periode choisie.

type SearchParams = Promise<{ date_debut?: string; date_fin?: string }>;

function jourValide(valeur: string | undefined): string | null {
  const texte = (valeur ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(texte) && !Number.isNaN(Date.parse(texte)) ? texte : null;
}

function formaterJour(jour: string): string {
  const [annee, mois, jourDuMois] = jour.split("-");
  return `${jourDuMois}/${mois}/${annee}`;
}

export default async function RapportEauBaseMpPage({ searchParams }: { searchParams: SearchParams }) {
  noStore();
  const params = await searchParams;
  const aujourdhui = new Date().toISOString().slice(0, 10);
  const annee = Number(aujourdhui.slice(0, 4));
  const mois = Number(aujourdhui.slice(5, 7));
  const jourUtc = (a: number, m: number, j: number) => new Date(Date.UTC(a, m - 1, j)).toISOString().slice(0, 10);

  const dateDebut = jourValide(params.date_debut) ?? jourUtc(annee, mois, 1);
  const dateFin = jourValide(params.date_fin) ?? aujourdhui;

  const raccourcis = [
    { libelle: "Ce mois", debut: jourUtc(annee, mois, 1), fin: aujourdhui },
    { libelle: "Mois dernier", debut: jourUtc(annee, mois - 1, 1), fin: jourUtc(annee, mois, 0) },
    { libelle: "Cette annee", debut: jourUtc(annee, 1, 1), fin: aujourdhui },
  ];

  const currentUser = await getCurrentStockUser();
  const [rapport, droitModifier] = await Promise.all([
    lireRapportCompositionVrac(dateDebut, dateFin),
    canWritePageUser(currentUser, "productionRapportCompositionVrac"),
  ]);

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#edf8ff_0%,#f8fcff_48%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">ERP Rodis</p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">Eau / Base / MP par type</h1>
              <p className="mt-2 text-sm text-slate-600">
                Vrac saisi dans la Fabrication du {formaterJour(dateDebut)} au {formaterJour(dateFin)}, reparti par type de produit avec tes
                pourcentages.
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Le % eau de chaque type sert aussi au calcul de l&apos;eau et du cout d&apos;un litre (module Cout, Eau).
              </p>
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/production/rapport" label="Retour rapports" />
              <RefreshButton />
            </div>
          </div>
        </section>

        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <form key={`${dateDebut}-${dateFin}`} className="flex flex-wrap items-end gap-4">
            <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Du
              <input
                type="date"
                name="date_debut"
                defaultValue={dateDebut}
                className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-normal normal-case text-slate-900 outline-none"
              />
            </label>
            <label className="grid gap-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Au
              <input
                type="date"
                name="date_fin"
                defaultValue={dateFin}
                className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-normal normal-case text-slate-900 outline-none"
              />
            </label>
            <button type="submit" className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white">
              Filtrer
            </button>
            {raccourcis.map((r) => (
              <Link
                key={r.libelle}
                href={`/production/rapport/eau-base-mp?date_debut=${r.debut}&date_fin=${r.fin}`}
                className={`rounded-2xl border px-5 py-3 text-sm font-semibold ${
                  r.debut === dateDebut && r.fin === dateFin ? "border-sky-300 bg-sky-50 text-sky-800" : "border-slate-200 text-slate-700"
                }`}
              >
                {r.libelle}
              </Link>
            ))}
          </form>
        </section>

        {rapport.erreurPourcentages ? (
          <div className="rounded-[1.75rem] border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-800">
            Les pourcentages enregistres n&apos;ont pas pu etre lus ({rapport.erreurPourcentages}). Recharge la page avant de les modifier.
          </div>
        ) : null}

        <CompositionTable
          lignes={rapport.lignes}
          peutModifier={droitModifier && !rapport.erreurPourcentages}
          nomFichier={`eau-base-mp-${dateDebut}-au-${dateFin}.xlsx`}
        />
      </div>
    </main>
  );
}
