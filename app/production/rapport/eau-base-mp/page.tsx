import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { BoutonExportPdf } from "@/app/_components/bouton-export-pdf";
import { RefreshButton } from "@/app/_components/refresh-button";
import { canViewPageUser, canVoirPrixUser, canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { lireRapportCompositionVrac, lireReglages } from "@/lib/composition-vrac-donnees";
import { poidsPrixDesReglages, type PoidsPrix } from "@/lib/conditionnement-poids-prix";
import { lireConditionnementUtilise } from "@/lib/conditionnement-utilise";
import { DEBUT_HISTORIQUE, FIN_HISTORIQUE, SANS_HISTORIQUE, lireHistoriqueProduction } from "@/lib/historique-production";
import { lireCartonsLivres } from "@/lib/livraisons-periode";
import { formaterEntier } from "@/lib/formats";
import { CompositionTable } from "./composition-table";
import { SectionConditionnementUtilise } from "./conditionnement-utilise";
import { lirePrixEau } from "./prix-eau";
import { lireChargesPeriode } from "./charges";
import { ResumeCouts } from "./resume-couts";
import { RapportPdf } from "./rapport-pdf";
import { DetailCharges } from "./detail-charges";
import { BoutonExcelRapport } from "./bouton-excel";
import {
  SANS_COUT_MP,
  coutMpDesTypes,
  prix100DesReglages,
  prixBaseMpDesReglages,
  totauxConditionnement,
  totauxVrac,
  type Prix100Kg,
  type PrixBaseMp,
} from "@/lib/resume-couts";

// En haut : un resume (totaux seulement) avec les prix - eau de la fiche cout eau, base et MP tapes sur la page, conditionnement,
// puis energie, salaires et depenses de "Charges mensuelles" (avec le droit de cette page seulement).
// Rapport Eau / Base / MP par type : pour chaque type de produit (lait hydratant, lait clarifiant, serum, huile...), on saisit le % d'eau
// et le % de base ; le reste est la MP. Le rapport applique ces pourcentages au vrac saisi dans la Fabrication sur la periode choisie.
// En dessous : les articles de conditionnement utilises (cartons fabriques sur la periode x Recette Conditionnement), un total par type,
// avec des cases a saisir comme les pourcentages : poids d'une piece et prix du kg de matiere (plastique), prix d'une piece (le reste).
// Du 1er janvier au 31 aout 2026, le vrac et les cartons viennent du fichier Excel de suivi de production (en aout, il remplace l'ERP).

type SearchParams = Promise<{ date_debut?: string; date_fin?: string; mode?: string }>;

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
  // Production (par defaut) : vrac et cartons fabriques. Livraison : cartons livres aux clients x pieces par carton x contenance.
  const livraison = params.mode === "livraison";
  const lienMode = (debut: string, fin: string, mode: "production" | "livraison") =>
    `/production/rapport/eau-base-mp?date_debut=${debut}&date_fin=${fin}${mode === "livraison" ? "&mode=livraison" : ""}`;

  const raccourcis = [
    { libelle: "Ce mois", debut: jourUtc(annee, mois, 1), fin: aujourdhui },
    { libelle: "Mois dernier", debut: jourUtc(annee, mois - 1, 1), fin: jourUtc(annee, mois, 0) },
    { libelle: "Cette annee", debut: jourUtc(annee, 1, 1), fin: aujourdhui },
  ];

  const currentUser = await getCurrentStockUser();
  // L'historique Excel (janvier a aout) ne concerne que la production ; les livraisons sont lues telles qu'elles sont dans le stock
  const lectureHistorique = livraison ? Promise.resolve(SANS_HISTORIQUE) : lireHistoriqueProduction(dateDebut, dateFin);
  const lectureRapport = livraison
    ? lireCartonsLivres(dateDebut, dateFin).then((cartons) => lireRapportCompositionVrac(dateDebut, dateFin, SANS_HISTORIQUE, cartons))
    : lectureHistorique.then((h) => lireRapportCompositionVrac(dateDebut, dateFin, h));
  const lectureVoirPrix = canVoirPrixUser(currentUser);
  const [historique, rapport, droitModifier, conditionnement, voirPrix, reglages, prixEau, charges] = await Promise.all([
    lectureHistorique,
    lectureRapport,
    canWritePageUser(currentUser, "productionRapportCompositionVrac"),
    // Une panne de cette partie n'empeche pas d'afficher le vrac
    lectureRapport
      .then((r) =>
        r.livraison
          ? lireConditionnementUtilise(dateDebut, dateFin, SANS_HISTORIQUE, r.livraison.livres)
          : lectureHistorique.then((h) => lireConditionnementUtilise(dateDebut, dateFin, h))
      )
      .then(
        (donnees) => ({ donnees, erreur: null as string | null }),
        (e: Error) => ({ donnees: null, erreur: e.message })
      ),
    lectureVoirPrix,
    lireReglages().then(
      (r) => ({
        poidsPrix: poidsPrixDesReglages(r.donnees),
        prixBaseMp: prixBaseMpDesReglages(r.donnees),
        prix100: prix100DesReglages(r.donnees),
        erreur: null as string | null,
      }),
      (e: Error) => ({
        poidsPrix: { poids: {}, prixKg: {}, prix: {} } as PoidsPrix,
        prixBaseMp: { base: null, mp: null } as PrixBaseMp,
        prix100: {} as Prix100Kg,
        erreur: e.message,
      })
    ),
    lectureVoirPrix.then((voir) => (voir ? lirePrixEau(dateDebut, dateFin) : null)),
    // Les charges contiennent les salaires : il faut aussi le droit de voir la page "Charges Usine"
    Promise.all([lectureVoirPrix, canViewPageUser(currentUser, "chargesHub")]).then(([voir, voirCharges]) =>
      voir && voirCharges ? lireChargesPeriode(dateDebut, dateFin) : null
    ),
  ]);

  // Sans le droit "voir les prix", les prix enregistres ne sont pas envoyes au navigateur
  const poidsPrix: PoidsPrix = voirPrix ? reglages.poidsPrix : { poids: reglages.poidsPrix.poids, prixKg: {}, prix: {} };
  const toutDansExcel = dateDebut >= DEBUT_HISTORIQUE && dateFin <= FIN_HISTORIQUE;
  const donneesConditionnement = conditionnement.donnees;
  const totauxDuVrac = totauxVrac(rapport.lignes);
  const familles = donneesConditionnement ? totauxConditionnement(donneesConditionnement.lignes, poidsPrix) : null;
  const cartonsSansFormule = donneesConditionnement?.sansFormule.reduce((somme, p) => somme + p.cartons, 0) ?? 0;
  const prixBaseMp: PrixBaseMp = voirPrix ? reglages.prixBaseMp : { base: null, mp: null };
  const prix100: Prix100Kg = voirPrix ? reglages.prix100 : {};
  // La MP se chiffre type par type : Prix 100 kg du tableau, divise par le % de MP, fois les kg de MP
  const coutMp = voirPrix ? coutMpDesTypes(rapport.lignes, prix100) : SANS_COUT_MP;
  const sourceVrac = livraison
    ? "cartons livrés x pièces x contenance"
    : !historique.remplaceErp
    ? "saisi dans la Fabrication"
    : toutDansExcel
      ? "fichier Excel Suivi Production"
      : "fichier Excel (jusqu'à fin août) et Fabrication";

  // Les memes chiffres pour le PDF et pour l'Excel
  const periode = `Du ${formaterJour(dateDebut)} au ${formaterJour(dateFin)}`;
  const suffixeFichier = livraison ? " - livraisons" : "";
  const donneesResume = {
    vrac: totauxDuVrac,
    prixLitre: prixEau?.prixLitre ?? null,
    prixBase: prixBaseMp.base,
    coutMp,
    conditionnement: familles,
    cartonsSansFormule,
    charges,
    voirPrix,
  };

  return (
    <>
    {/* A l'impression (bouton PDF), l'ecran est cache : seul le rapport mis en page sort (RapportPdf, plus bas) */}
    <main className="no-print min-h-screen bg-[linear-gradient(180deg,#edf8ff_0%,#f8fcff_48%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">ERP Rodis</p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">Eau / Base / MP par type</h1>
              <p className="mt-2 text-sm text-slate-600">
                Vrac {livraison ? "livre " : historique.remplaceErp ? "" : "saisi dans la Fabrication "}du {formaterJour(dateDebut)} au {formaterJour(dateFin)},
                reparti par type de produit avec tes pourcentages.
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Le % eau de chaque type sert aussi au calcul de l&apos;eau et du cout d&apos;un litre (module Cout, Eau).
              </p>
              <a href="#conditionnement" className="mt-2 inline-block text-sm font-semibold text-sky-700 underline">
                Voir les articles de conditionnement utilisés (flacons, pots, capsules, sleeves, cartons...)
              </a>
              {charges ? (
                <a href="#detail-charges" className="mt-1 block text-sm font-semibold text-sky-700 underline">
                  Voir le détail de l&apos;énergie et des salaires
                </a>
              ) : null}
            </div>

            <div className="flex flex-col gap-2 sm:items-end">
              <div className="flex flex-wrap items-center gap-3">
                <BoutonExportPdf
                  nomFichier={`Cout de production${suffixeFichier} - ${dateDebut} au ${dateFin}`}
                  label="Télécharger en PDF"
                  miseEnPage={{ bloc: ".rapport-pdf", page: ".rp-page" }}
                />
                <BoutonExcelRapport
                  nomFichier={`Cout de production${suffixeFichier} - ${dateDebut} au ${dateFin}`}
                  rapport={{
                    periode: livraison ? `Livraisons - ${periode}` : periode,
                    donnees: donneesResume,
                    types: rapport.lignes.map(({ cle, libelle, kg, pourcentages }) => ({ libelle, kg, pourcentages, prix100: prix100[cle] ?? null })),
                    conditionnement: donneesConditionnement?.lignes ?? null,
                    poidsPrix,
                  }}
                />
                <BackButton href="/production/rapport" label="Retour rapports" />
                <RefreshButton />
              </div>
              <p className="max-w-md text-xs text-slate-500 sm:text-right">
                PDF en A4 vertical, ou Excel avec un onglet par tableau. Les deux reprennent les chiffres enregistrés.
              </p>
            </div>
          </div>
        </section>

        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="mb-4 flex flex-wrap items-center gap-3" role="group" aria-label="Vrac calculé à partir de">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Vrac calculé à partir de</span>
            {([["production", "Production"], ["livraison", "Livraison"]] as const).map(([mode, libelle]) => (
              <Link
                key={mode}
                href={lienMode(dateDebut, dateFin, mode)}
                aria-current={(mode === "livraison") === livraison ? "page" : undefined}
                className={`rounded-2xl border px-6 py-3 text-sm font-bold ${
                  (mode === "livraison") === livraison ? "border-slate-950 bg-slate-950 text-white" : "border-slate-200 text-slate-700"
                }`}
              >
                {libelle}
              </Link>
            ))}
            <span className="text-xs text-slate-500">
              {livraison ? "cartons livrés x pièces par carton x contenance" : "vrac saisi dans la Fabrication"}
            </span>
          </div>
          <form key={`${dateDebut}-${dateFin}-${livraison}`} className="flex flex-wrap items-end gap-4">
            {livraison ? <input type="hidden" name="mode" value="livraison" /> : null}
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
                href={lienMode(r.debut, r.fin, livraison ? "livraison" : "production")}
                className={`rounded-2xl border px-5 py-3 text-sm font-semibold ${
                  r.debut === dateDebut && r.fin === dateFin ? "border-sky-300 bg-sky-50 text-sky-800" : "border-slate-200 text-slate-700"
                }`}
              >
                {r.libelle}
              </Link>
            ))}
          </form>
        </section>

        {historique.erreur ? (
          <div className="rounded-[1.75rem] border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-800">
            Les mois de janvier a aout 2026 (fichier Excel) n&apos;ont pas pu etre lus ({historique.erreur}) : les totaux ci-dessous ne
            contiennent pas janvier a juillet, et aout est celui de l&apos;ERP. Recharge la page.
          </div>
        ) : historique.remplaceErp ? (
          <div className="rounded-[1.75rem] border border-sky-200 bg-sky-50 px-5 py-4 text-sm text-sky-900">
            <span className="font-semibold">
              Du {formaterJour(DEBUT_HISTORIQUE)} au {formaterJour(FIN_HISTORIQUE)} : chiffres du fichier Excel « Suivi Production ».
            </span>{" "}
            Vrac = colonne QUANTITÉ VRAC, comptee une seule fois par code, a la date de son premier remplissage. Cartons = colonne
            PRODUCTION. En aout, le fichier Excel remplace les saisies de l&apos;ERP (dans ce rapport seulement, l&apos;ERP n&apos;est pas
            modifie). A partir du 1er septembre : l&apos;ERP.
          </div>
        ) : null}

        {rapport.erreurPourcentages ? (
          <div className="rounded-[1.75rem] border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-800">
            Les pourcentages enregistres n&apos;ont pas pu etre lus ({rapport.erreurPourcentages}). Recharge la page avant de les modifier.
          </div>
        ) : null}

        {rapport.livraison ? (
          <div className="rounded-[1.75rem] border border-sky-200 bg-sky-50 px-5 py-4 text-sm text-sky-900">
            <span className="font-semibold">
              Livraison : {formaterEntier(rapport.livraison.cartons)} cartons livrés du {formaterJour(dateDebut)} au {formaterJour(dateFin)}.
            </span>{" "}
            Vrac de chaque produit = cartons livrés x pièces par carton (douzaines x 12) x contenance de la fiche article. Les livraisons sont
            les sorties du stock avec un client (commandes, sorties manuelles et ancien historique Excel), comme dans « Livraison par client ». La
            Fabrication n&apos;est pas lue ; les articles en plastique (seaux, couvercles...) ne sont pas comptés. Pourcentages et Prix 100 kg sont les mêmes que pour la Production.
          </div>
        ) : null}

        {rapport.livraison && rapport.livraison.sansPoids.length > 0 ? (
          <div className="rounded-[1.75rem] border border-orange-200 bg-orange-50 px-5 py-4 text-sm text-orange-900">
            <span className="font-semibold">
              {rapport.livraison.sansPoids.length} produit{rapport.livraison.sansPoids.length > 1 ? "s" : ""} livré{rapport.livraison.sansPoids.length > 1 ? "s" : ""} sans vrac calculé
              ({formaterEntier(rapport.livraison.sansPoids.reduce((somme, p) => somme + p.cartons, 0))} cartons)
            </span>{" "}
            : la contenance ou les pièces par carton sont vides sur la fiche article. {rapport.livraison.sansPoids.slice(0, 10).map((p) => `${p.nom} (${formaterEntier(p.cartons)})`).join(", ")}
            {rapport.livraison.sansPoids.length > 10 ? `, et ${rapport.livraison.sansPoids.length - 10} autres` : ""}.
          </div>
        ) : null}

        <ResumeCouts
          vrac={totauxDuVrac}
          eau={prixEau}
          prixEnregistres={prixBaseMp}
          coutMp={coutMp}
          conditionnement={familles}
          cartonsSansFormule={cartonsSansFormule}
          charges={charges}
          erreurPrix={reglages.erreur}
          voirPrix={voirPrix}
          peutModifier={droitModifier && !reglages.erreur}
          nomFichier={`resume-couts-${dateDebut}-au-${dateFin}.xlsx`}
        />

        <CompositionTable
          lignes={rapport.lignes}
          peutModifier={droitModifier && !rapport.erreurPourcentages}
          voirPrix={voirPrix}
          prix100={prix100}
          sourceVrac={sourceVrac}
          nomFichier={`eau-base-mp-${dateDebut}-au-${dateFin}.xlsx`}
        />

        <SectionConditionnementUtilise
          donnees={conditionnement.donnees}
          erreur={conditionnement.erreur}
          nomFichier={`conditionnement-utilise-${dateDebut}-au-${dateFin}.xlsx`}
          poidsPrix={poidsPrix}
          erreurPoidsPrix={reglages.erreur}
          voirPrix={voirPrix}
          peutModifier={droitModifier}
          livraison={livraison}
        />

        {charges ? <DetailCharges charges={charges} nomFichier={`energie-salaires-${dateDebut}-au-${dateFin}.xlsx`} /> : null}
      </div>
    </main>

    <RapportPdf
      periode={periode}
      editeLe={formaterJour(aujourdhui)}
      donnees={donneesResume}
      types={rapport.lignes}
      conditionnement={donneesConditionnement}
      poidsPrix={poidsPrix}
      prix100={prix100}
      sourceVrac={sourceVrac}
      livraison={livraison}
    />
    </>
  );
}
