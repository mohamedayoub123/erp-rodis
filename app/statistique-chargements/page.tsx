import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { extractTransitionDate, getBaseProforma } from "@/lib/commandes";
import { lireListeParam } from "@/lib/filtre-multiple";
import { formatDate } from "@/lib/format-date";
import { lireToutesLesLignes } from "@/lib/lire-toutes-les-lignes";
import { moisLabel } from "@/lib/mois";
import { supabaseServer } from "@/lib/supabase-server";

// Combien de camions, de TC 20 et de TC 40 sont partis : une commande = un camion ou un conteneur (un proforma de 5 camions = 5 commandes),
// comptee quand elle est "Livree", au mois de sa livraison.

type SearchParams = Promise<{
  // plusieurs mois possibles : ?mois=2026-09&mois=2026-10
  mois?: string | string[];
}>;

type CommandeLivree = {
  id: number;
  numero_proforma: string | null;
  client: string | null;
  mode_chargement: string | null;
  commentaire: string | null;
};

const TYPES = [
  { cle: "camion", libelle: "Camions", nom: "Camion", carte: "border-sky-200 bg-sky-50 text-sky-800" },
  { cle: "tc20", libelle: "TC 20", nom: "TC 20", carte: "border-emerald-200 bg-emerald-50 text-emerald-800" },
  { cle: "tc40", libelle: "TC 40", nom: "TC 40", carte: "border-fuchsia-200 bg-fuchsia-50 text-fuchsia-800" },
  // Mode de chargement "TC" ou "CONTINAIR" sans la taille, ou vide : affiche seulement s'il y en a
  { cle: "autre", libelle: "Autres", nom: "Autre", carte: "border-amber-200 bg-amber-50 text-amber-800" },
] as const;

type TypeChargement = (typeof TYPES)[number]["cle"];
type Compte = Record<TypeChargement, number> & { total: number };

function typeChargement(mode: string | null): TypeChargement {
  const valeur = (mode || "").toUpperCase().replace(/[\s_-]/g, "");
  if (valeur === "CAMION") return "camion";
  if (valeur === "TC20") return "tc20";
  if (valeur === "TC40") return "tc40";
  return "autre";
}

function compter(lignes: { type: TypeChargement }[]): Compte {
  const compte: Compte = { camion: 0, tc20: 0, tc40: 0, autre: 0, total: lignes.length };
  for (const ligne of lignes) compte[ligne.type] += 1;
  return compte;
}

export default async function StatistiqueChargementsPage({ searchParams }: { searchParams: SearchParams }) {
  noStore();
  const params = await searchParams;
  const moisChoisis = lireListeParam(params.mois).filter((cle) => /^\d{4}-\d{2}$/.test(cle));
  const moisChoisisSet = new Set(moisChoisis);

  const { rows, error } = await lireToutesLesLignes<CommandeLivree>((from, to) =>
    supabaseServer.from("commandes").select("id, numero_proforma, client, mode_chargement, commentaire").eq("statut", "LIVREE").order("id").range(from, to)
  );

  const livraisons = rows.map((commande) => ({
    ...commande,
    date: extractTransitionDate(commande.commentaire, "ENCOURS_LIVREE"),
    type: typeChargement(commande.mode_chargement),
  }));
  const datees = livraisons.filter((livraison) => /^\d{4}-\d{2}/.test(livraison.date));
  const sansDate = livraisons.length - datees.length;

  // Mois proposes : ceux ou quelque chose a ete livre, plus ceux deja coches (le plus recent d'abord)
  const moisOptions = [...new Set([...datees.map((livraison) => livraison.date.slice(0, 7)), ...moisChoisis])].sort().reverse();
  const choisies = moisChoisis.length > 0 ? datees.filter((livraison) => moisChoisisSet.has(livraison.date.slice(0, 7))) : datees;
  const total = compter(choisies);
  const types = TYPES.filter((type) => type.cle !== "autre" || total.autre > 0);
  const parMois = moisOptions
    .filter((mois) => moisChoisis.length === 0 || moisChoisisSet.has(mois))
    .map((mois) => ({ mois, ...compter(choisies.filter((livraison) => livraison.date.startsWith(mois))) }));
  // Le detail camion par camion, seulement pour les mois coches (sinon la liste serait trop longue)
  const detail = moisChoisis.length > 0 ? [...choisies].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id) : [];

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#f5f9ff_0%,#fbfdff_50%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-6 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">ERP Rodis</p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">Camions et conteneurs</h1>
              <p className="mt-2 text-sm text-slate-600">
                Camions, TC 20 et TC 40 livres, au mois de livraison. Compte les commandes au statut « Livree » : une commande = un camion ou un
                conteneur.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/statistique" label="Retour" />
              <RefreshButton />
            </div>
          </div>
        </section>

        {error ? (
          <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700">{error.message}</p>
        ) : (
          <>
            <section className="rounded-[1.75rem] border border-black/5 bg-white p-6 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
              <form className="space-y-4">
                <fieldset>
                  <legend className="mb-2 text-sm font-semibold text-slate-700">
                    Mois <span className="font-normal text-slate-500">(coche un ou plusieurs mois, puis Filtrer - rien de coche = tous les mois)</span>
                  </legend>
                  <div className="flex flex-wrap gap-2">
                    {moisOptions.map((cle) => (
                      <label
                        key={cle}
                        className="flex cursor-pointer items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-2 text-sm text-slate-700 has-[:checked]:border-sky-300 has-[:checked]:bg-sky-50 has-[:checked]:font-semibold has-[:checked]:text-sky-900"
                      >
                        {/* La cle remet la case sur le filtre de l'adresse (bouton "Effacer") */}
                        <input key={String(moisChoisisSet.has(cle))} type="checkbox" name="mois" value={cle} defaultChecked={moisChoisisSet.has(cle)} className="h-4 w-4" />
                        {moisLabel(cle)}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div className="flex gap-3">
                  <button type="submit" className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white transition hover:bg-slate-800">
                    Filtrer
                  </button>
                  {moisChoisis.length > 0 ? (
                    <Link href="/statistique-chargements" className="rounded-2xl border border-slate-200 px-5 py-3 text-sm font-semibold text-slate-700">
                      Effacer
                    </Link>
                  ) : null}
                </div>
              </form>
            </section>

            <section className={`grid grid-cols-2 gap-4 ${total.autre > 0 ? "sm:grid-cols-5" : "sm:grid-cols-4"}`}>
              {types.map((type) => (
                <div key={type.cle} className={`rounded-[1.5rem] border p-5 ${type.carte}`}>
                  <p className="text-sm font-semibold uppercase tracking-[0.12em]">{type.libelle}</p>
                  <p className="mt-2 text-4xl font-black tabular-nums">{total[type.cle]}</p>
                </div>
              ))}
              <div className="rounded-[1.5rem] border border-slate-300 bg-white p-5 text-slate-900">
                <p className="text-sm font-semibold uppercase tracking-[0.12em]">Total</p>
                <p className="mt-2 text-4xl font-black tabular-nums">{total.total}</p>
              </div>
            </section>

            {sansDate > 0 ? (
              <p className="rounded-2xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">
                {sansDate} commande(s) livree(s) sans date de livraison : elles ne sont pas comptees ici.
              </p>
            ) : null}

            <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
              {parMois.length === 0 ? (
                <div className="p-6 text-sm text-slate-500">Aucune livraison trouvee.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full text-left text-sm">
                    <thead className="bg-slate-50 text-slate-500">
                      <tr>
                        <th className="px-4 py-3 font-semibold">Mois</th>
                        {types.map((type) => (
                          <th key={type.cle} className="px-4 py-3 text-right font-semibold">
                            {type.libelle}
                          </th>
                        ))}
                        <th className="px-4 py-3 text-right font-semibold">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {parMois.map((ligne) => (
                        <tr key={ligne.mois} className="border-t border-slate-100">
                          <td className="px-4 py-3 font-semibold text-slate-900">{moisLabel(ligne.mois)}</td>
                          {types.map((type) => (
                            <td key={type.cle} className="px-4 py-3 text-right tabular-nums text-slate-900">
                              {ligne[type.cle]}
                            </td>
                          ))}
                          <td className="px-4 py-3 text-right font-bold tabular-nums text-slate-900">{ligne.total}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold text-slate-900">
                        <td className="px-4 py-3">Total</td>
                        {types.map((type) => (
                          <td key={type.cle} className="px-4 py-3 text-right tabular-nums">
                            {total[type.cle]}
                          </td>
                        ))}
                        <td className="px-4 py-3 text-right tabular-nums">{total.total}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </section>

            {detail.length > 0 ? (
              <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
                <h2 className="px-4 pb-2 pt-4 text-lg font-bold text-slate-900">Detail</h2>
                <div className="max-h-[70vh] overflow-auto">
                  <table className="min-w-full text-left text-sm">
                    <thead className="sticky top-0 bg-slate-50 text-slate-500">
                      <tr>
                        <th className="px-4 py-3 font-semibold">Date livraison</th>
                        <th className="px-4 py-3 font-semibold">N° proforma</th>
                        <th className="px-4 py-3 font-semibold">Client</th>
                        <th className="px-4 py-3 font-semibold">Type</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.map((livraison) => (
                        <tr key={livraison.id} className="border-t border-slate-100">
                          <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">{formatDate(livraison.date)}</td>
                          <td className="px-4 py-2.5 font-semibold text-slate-900">{getBaseProforma(livraison.numero_proforma || "") || "-"}</td>
                          <td className="px-4 py-2.5 text-slate-900">{livraison.client || "-"}</td>
                          <td className="px-4 py-2.5 text-slate-600">{TYPES.find((type) => type.cle === livraison.type)?.nom}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}
          </>
        )}
      </div>
    </main>
  );
}
