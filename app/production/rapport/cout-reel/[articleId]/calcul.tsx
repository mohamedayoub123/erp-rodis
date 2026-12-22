// Le calcul ecrit sous chaque montant de "Cout de revient reel", avec les nombres de l'article.

import type { CoutReelResult, PartJournaliers, PartMatiere } from "@/lib/cout-production-reel";
import { monthLabel } from "@/lib/mois";

const nombre = (n: number, decimales = 2) => n.toLocaleString("fr-FR", { maximumFractionDigits: decimales });
const fcfa = (n: number, decimales = 0) => `${nombre(n, decimales)} FCFA`;
const jour = (date: string) => date.split("-").reverse().join("/");

export function Calcul({ lignes }: { lignes: (string | null)[] }) {
  return (
    <div className="mt-1.5 space-y-0.5 text-xs leading-snug text-slate-500">
      {lignes
        .filter((l): l is string => !!l)
        .map((l) => (
          <p key={l}>{l}</p>
        ))}
    </div>
  );
}

function lignesMatiere(part: PartMatiere | null, total: number | null, unite: string): (string | null)[] {
  if (!part) return ["Pas de vrac lie a cet article sur sa fiche."];
  return [
    part.quantiteTracee > 0
      ? `${nombre(part.quantiteTracee, 0)} ${unite} avec sorties de matieres retrouvees : ${fcfa(part.coutTrace)}`
      : null,
    part.quantiteEstimee >= 0.5
      ? `${nombre(part.quantiteEstimee, 0)} ${unite} sans sortie retrouvee, estimes par la recette : ${
          part.coutEstime !== null ? fcfa(part.coutEstime) : "impossible (prix ou recette manquant)"
        }`
      : null,
    part.coutRecupere > 0 ? `Vrac recupere reutilise : ${fcfa(part.coutRecupere)}` : null,
    part.sansPrix || total === null || total === 0
      ? "Montant incomplet : des lots de matiere n'ont pas de prix (page « Prix des lots MP »)."
      : null,
  ];
}

function ligneJournaliers(poste: string, part: PartJournaliers): string | null {
  if (part.heures <= 0) return null;
  return `${poste} : ${nombre(part.heures, 0)} h de travail x ${fcfa(part.cout / part.heures)} en moyenne = ${fcfa(part.cout)}`;
}

export function lignesCalcul(result: CoutReelResult) {
  const d = result.detailCalcul;
  if (!d) return null;

  const fini = result.nature === "fini";
  const unite = fini ? "cartons" : "kg";
  const quantite = `${nombre(result.quantiteTotaleProduite, 0)} ${unite}`;
  const prixCarton = d.prixVenteCarton;
  const e = d.electricite;
  const j = d.journaliers;

  const moisAvecCartons = d.chargeGenerale.filter((m) => m.cartons > 0);
  const moisSansCharges = moisAvecCartons.filter((m) => m.cout === 0).length;

  return {
    quantite: [
      d.premierJour && d.dernierJour
        ? `${nombre(d.saisies, 0)} saisies ${fini ? "du conditionnement" : "de fabrication"}, du ${jour(d.premierJour)} au ${jour(d.dernierJour)}`
        : "Aucune saisie sur la periode.",
    ],
    vrac: lignesMatiere(d.vrac, result.coutVracReel, unite),
    conditionnement: lignesMatiere(d.conditionnement, result.coutConditionnementReel, unite),
    electricite: [
      `Courant des machines (kW x heures x prix du kWh) : ${fcfa(e.courant)}`,
      e.gazGasoil > 0 ? `Gaz et gasoil des machines : ${fcfa(e.gazGasoil)}` : null,
      e.partagee > 0 ? `Part des machines d'energie partagees (groupe, chaudiere...) : ${fcfa(e.partagee)}` : null,
      "Gaz : les litres achetes dans le mois (Charges Usine), partages selon les heures des machines.",
      "Plusieurs codes sur la meme machine aux memes heures se partagent le temps.",
      `Heures comptees : ${nombre(e.heuresFabrication, 0)} h en fabrication + ${nombre(e.heuresConditionnement, 0)} h en conditionnement`,
    ],
    journaliers: [
      "Nombre de journaliers x heures x prix de l'heure. Des codes faits en meme temps sur la meme machine se partagent les heures.",
      ligneJournaliers("Fabrication", j.fabrication),
      ligneJournaliers("Conditionnement", j.conditionnement),
      ligneJournaliers("Emballage", j.emballage),
    ],
    chargeGenerale: [
      "Chaque jour : (energie pas deja comptee sur les machines + embauche, cadres, depense usine) divise par les cartons de toute l'usine.",
      result.quantiteTotaleProduite > 0
        ? `En moyenne ${fcfa(result.coutChargeGenerale / result.quantiteTotaleProduite, 1)} par carton x ${quantite}`
        : null,
      moisSansCharges > 0 ? `${moisSansCharges} mois sans charges saisies : comptes 0.` : null,
    ],
    total: [
      [
        `vrac ${nombre(result.coutVracReel ?? 0, 0)}`,
        fini ? `conditionnement ${nombre(result.coutConditionnementReel ?? 0, 0)}` : null,
        `electricite ${nombre(result.coutElectricite, 0)}`,
        `journaliers ${nombre(result.coutJournaliers, 0)}`,
        fini ? `charge generale ${nombre(result.coutChargeGenerale, 0)}` : null,
      ]
        .filter(Boolean)
        .join(" + "),
    ],
    parCarton: [`Cout total ${fcfa(result.coutTotal)} divise par ${quantite}`],
    parPiece: [
      result.coutParCarton !== null && d.piecesParCarton
        ? `Cout par carton ${fcfa(result.coutParCarton, 2)} divise par ${d.piecesParCarton} pieces par carton`
        : "Nombre de pieces par carton non renseigne sur la fiche.",
    ],
    parGramme: [
      !fini
        ? `Cout total ${fcfa(result.coutTotal)} divise par (${quantite} x 1 000 g)`
        : result.coutParPiece !== null && d.grammesParPiece
          ? `Cout par piece ${fcfa(result.coutParPiece, 2)} divise par ${nombre(d.grammesParPiece)} g`
          : "Contenance ou pieces par carton non renseignees sur la fiche.",
    ],
    venteParGramme: [
      prixCarton && d.piecesParCarton && d.grammesParPiece
        ? `Prix du carton ${fcfa(prixCarton, 2)} divise par ${d.piecesParCarton} pieces puis par ${nombre(d.grammesParPiece)} g`
        : "Il faut le prix de vente, les pieces par carton et la contenance sur la fiche de l'article.",
    ],
    margeParGramme: [
      result.margeParGramme !== null && result.prixVenteParGramme !== null && result.coutParGramme !== null
        ? `Vente ${fcfa(result.prixVenteParGramme, 2)} moins cout ${fcfa(result.coutParGramme, 2)}`
        : "Il faut d'abord le prix de vente par gramme.",
    ],
    margeTotale: [
      prixCarton && result.margeTotale !== null
        ? `${fcfa(prixCarton, 2)} le carton x ${quantite}, moins le cout total ${fcfa(result.coutTotal)}`
        : "Il faut le prix de vente du carton sur la fiche de l'article.",
    ],
  };
}

// Les montants du mois contiennent les salaires : tableau reserve a ceux qui voient "Charges Usine".
export function ChargeGeneraleParMois({ result }: { result: CoutReelResult }) {
  const mois = result.detailCalcul?.chargeGenerale.filter((m) => m.cartons > 0) ?? [];
  if (mois.length === 0) return null;

  return (
    <details className="mt-5 rounded-2xl border border-slate-200">
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-slate-700">
        Charge generale : voir le calcul mois par mois
      </summary>
      <div className="overflow-x-auto border-t border-slate-200">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="px-4 py-2 font-semibold">Mois</th>
              <th className="px-4 py-2 font-semibold">Factures d&apos;energie</th>
              <th className="px-4 py-2 font-semibold">Deja sur les machines</th>
              <th className="px-4 py-2 font-semibold">Embauche, cadres, usine</th>
              <th className="px-4 py-2 font-semibold">Jours travailles</th>
              <th className="px-4 py-2 font-semibold">Charge par jour</th>
              <th className="px-4 py-2 font-semibold">Cartons de l&apos;article</th>
              <th className="px-4 py-2 font-semibold">Sa part</th>
            </tr>
          </thead>
          <tbody>
            {mois.map((m) => (
              <tr key={m.mois} className="border-t border-slate-100 text-slate-600">
                <td className="px-4 py-2 font-medium text-slate-900">{monthLabel(m.mois)}</td>
                <td className="px-4 py-2">{fcfa(m.factureEnergie)}</td>
                <td className="px-4 py-2">{fcfa(m.dejaAuxMachines)}</td>
                <td className="px-4 py-2">{fcfa(m.chargesFixes)}</td>
                <td className="px-4 py-2">{m.joursTravail}</td>
                <td className="px-4 py-2">{fcfa(m.parJour)}</td>
                <td className="px-4 py-2">{nombre(m.cartons, 0)}</td>
                <td className="px-4 py-2 font-semibold text-slate-900">{fcfa(m.cout)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="px-4 py-3 text-xs text-slate-500">
          Charge par jour = (factures d&apos;energie moins la part deja sur les machines, jamais sous zero, plus embauche,
          cadres et usine) divise par les jours travailles. Cette charge du jour est ensuite partagee entre tous les
          cartons fabriques ce jour-la : l&apos;article paie pour les siens.
        </p>
      </div>
    </details>
  );
}
