import { canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { formatDate } from "@/lib/format-date";
import { PaiementsFournisseur } from "../paiements-fournisseur";
import { formaterFcfa } from "@/lib/formats";
import {
  lireAcheteParLot,
  lireFournisseur,
  lireNomsDesArticlesMp,
  lirePaiementsDuFournisseur,
  lireReceptionsDuFournisseur,
} from "../lectures";
import { regrouperParDossier } from "../dossiers";

export default async function FournisseurDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const fournisseurId = Number(id);

  const fournisseur = await lireFournisseur(fournisseurId);

  if (!fournisseur) {
    return (
      <main className="min-h-screen bg-[linear-gradient(180deg,#f4efe5_0%,#fbf8f2_45%,#ffffff_100%)] px-6 py-8 text-slate-900 lg:px-10">
        <div className="mx-auto w-full space-y-6">
          <section className="rounded-[2rem] border border-black/5 bg-white p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
            <p className="text-sm font-medium text-slate-600">Fournisseur introuvable.</p>
            <div className="mt-4">
              <BackButton href="/fournisseurs" label="Retour aux fournisseurs" />
            </div>
          </section>
        </div>
      </main>
    );
  }

  const currentStockUser = await getCurrentStockUser();
  const canEditFournisseurs = await canWritePageUser(currentStockUser, "fournisseurs");

  const lots = await lireReceptionsDuFournisseur(fournisseur.nom_fournisseur);
  const acheteByLotId = await lireAcheteParLot();
  const articleIds = [...new Set(lots.map((lot) => lot.article_id).filter((v): v is number => Boolean(v)))];
  const articleNameById = await lireNomsDesArticlesMp(articleIds);

  const dossiers = regrouperParDossier(lots, articleNameById, acheteByLotId);
  const totalAchete = lots.reduce((sum, lot) => sum + (acheteByLotId.get(lot.id) ?? 0), 0);

  // Les paiements sont suivis au niveau du fournisseur uniquement (pas rattaches a un dossier) : un seul
  // resume paye / reste pour tout le fournisseur, avec le meme composant que la liste des fournisseurs.
  const paiements = await lirePaiementsDuFournisseur(fournisseur.id);

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#f4efe5_0%,#fbf8f2_45%,#ffffff_100%)] px-6 py-8 text-slate-900 lg:px-10">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[2rem] border border-black/5 bg-white p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.18em] text-amber-700">
                ERP Rodis
              </p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">
                {fournisseur.nom_fournisseur}
              </h1>
              <p className="mt-2 text-sm text-slate-600">Pays : {fournisseur.pays || "-"}</p>
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/fournisseurs" label="Retour aux fournisseurs" />
              <RefreshButton />
            </div>
          </div>
        </section>

        <section className="rounded-[2rem] border border-black/5 bg-white p-6 shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
          <h2 className="text-xl font-bold text-slate-900">Paiements</h2>
          <p className="mt-1 text-sm text-slate-500">
            Paiements faits a ce fournisseur (Banque ou Caisse), tous dossiers confondus.
          </p>

          <PaiementsFournisseur
            fournisseurId={fournisseur.id}
            paiements={paiements}
            montantAchete={totalAchete}
            canEdit={canEditFournisseurs}
          />
        </section>

        <section className="overflow-hidden rounded-[2rem] border border-black/5 bg-white shadow-[0_18px_50px_rgba(15,23,42,0.08)]">
          <div className="border-b border-slate-100 px-6 py-5">
            <h2 className="text-xl font-bold text-slate-900">Dossiers import de ce fournisseur</h2>
          </div>

          {dossiers.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">Aucune reception enregistree pour ce fournisseur.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-6 py-4 font-semibold">Dossier</th>
                    <th className="px-6 py-4 font-semibold">Date</th>
                    <th className="px-6 py-4 font-semibold">Article(s)</th>
                    <th className="px-6 py-4 font-semibold">Montant</th>
                  </tr>
                </thead>
                <tbody>
                  {dossiers.map((dossier) => (
                    <tr key={dossier.key} className="border-t border-slate-100 align-top">
                      <td className="px-6 py-4 font-medium text-slate-900">{dossier.label}</td>
                      <td className="px-6 py-4 text-slate-600">{formatDate(dossier.date)}</td>
                      <td className="px-6 py-4 text-slate-600">{dossier.articles || "-"}</td>
                      <td className="px-6 py-4 font-semibold text-slate-900">
                        {dossier.montant > 0 ? formaterFcfa(dossier.montant) : "-"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p className="border-t border-slate-100 px-6 py-4 text-xs text-slate-500">
            Les paiements sont suivis par fournisseur, pas par dossier.
          </p>
        </section>
      </div>
    </main>
  );
}
