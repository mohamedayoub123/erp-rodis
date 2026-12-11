"use client";

import { useState, useTransition } from "react";
import { ExportExcelButton } from "@/app/_components/export-excel-button";
import { erreurPourcentages, lirePourcentage, repartir } from "@/lib/composition-vrac";
import { lireValeurUnitaire } from "@/lib/conditionnement-poids-prix";
import { prixMpDuType, type Prix100Kg } from "@/lib/resume-couts";
import type { LigneTypeVrac } from "@/lib/composition-vrac-donnees";
import { enregistrerPourcentagesVracAction } from "./actions";

function formaterKg(valeur: number): string {
  return valeur.toLocaleString("fr-FR", { maximumFractionDigits: 0 });
}

function formaterPct(valeur: number): string {
  return `${valeur.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} %`;
}

function formaterPrix(valeur: number): string {
  return valeur.toLocaleString("fr-FR", { maximumFractionDigits: 2 });
}

const COLONNES_EXPORT = [
  { label: "Type", key: "type" },
  { label: "Nb produits", key: "nbProduits" },
  { label: "Vrac (kg)", key: "vrac" },
  { label: "% eau", key: "eauPct" },
  { label: "% base", key: "basePct" },
  { label: "% MP", key: "mpPct" },
  { label: "Eau (kg)", key: "eauKg" },
  { label: "Base (kg)", key: "baseKg" },
  { label: "MP (kg)", key: "mpKg" },
];

// 2e feuille de l'Excel : les produits qui se cachent derriere "N produits" de chaque type (la colonne Cartons n'existe qu'en mode Livraison)
const COLONNES_PRODUITS = [
  { label: "Type", key: "type" },
  { label: "Produit", key: "produit" },
  { label: "Cartons", key: "cartons" },
  { label: "Vrac (kg)", key: "vrac" },
];

const arrondi = (valeur: number) => Math.round(valeur * 10) / 10;
const texte = (valeur: number | null) => (valeur === null ? "" : String(valeur).replace(".", ","));

type Saisie = { eau: string; base: string; prix: string };

export function CompositionTable({
  lignes,
  peutModifier,
  nomFichier,
  sourceVrac,
  voirPrix,
  prix100,
}: {
  lignes: LigneTypeVrac[];
  peutModifier: boolean;
  nomFichier: string;
  // Sans le droit "voir les prix", les colonnes de prix ne sont pas affichees (et prix100 est vide)
  voirPrix: boolean;
  // Prix 100 kg enregistre de chaque type (cle du type -> FCFA)
  prix100: Prix100Kg;
  // D'ou vient le vrac de la periode (ERP seul, ou aussi le fichier Excel des mois d'avant)
  sourceVrac: string;
}) {
  // Seulement les types tapes ici : les autres affichent toujours ce qui est enregistre. Un enregistrement n'envoie que les types
  // modifies depuis le dernier envoi (jamais une vieille valeur d'un autre type par-dessus celle d'un collegue).
  const [modifications, setModifications] = useState<Record<string, Saisie>>({});
  const [envoyees, setEnvoyees] = useState<Record<string, Saisie>>({});
  const [message, setMessage] = useState<{ ok: boolean; message: string } | null>(null);
  const [enCours, demarrer] = useTransition();

  const saisieDe = (ligne: LigneTypeVrac): Saisie =>
    modifications[ligne.cle] ?? { eau: texte(ligne.pourcentages.eau), base: texte(ligne.pourcentages.base), prix: texte(prix100[ligne.cle] ?? null) };

  // Chiffres recalcules a chaque frappe (avant meme d'enregistrer)
  const calculees = lignes.map((ligne) => {
    const saisie = saisieDe(ligne);
    const pourcentages = { eau: lirePourcentage(saisie.eau), base: lirePourcentage(saisie.base) };
    const repartition = repartir(ligne.kg, pourcentages);
    // Prix 100 kg -> prix d'1 kg de MP (Prix 100 kg / % MP) -> cout de la MP du type
    const prixLu = voirPrix ? lireValeurUnitaire(saisie.prix) : null;
    const prixInvalide = prixLu !== null && Number.isNaN(prixLu);
    const mp = prixMpDuType(repartition, prixInvalide ? null : prixLu);
    return { ligne, saisie, erreur: erreurPourcentages(pourcentages), repartition, prixInvalide, prixKgMp: mp.prixKg, coutMp: mp.cout };
  });

  const total = calculees.reduce(
    (somme, { ligne, repartition, coutMp }) => ({
      vrac: somme.vrac + ligne.kg,
      eau: somme.eau + (repartition?.eauKg ?? 0),
      base: somme.base + (repartition?.baseKg ?? 0),
      mp: somme.mp + (repartition?.mpKg ?? 0),
      sansPct: somme.sansPct + (repartition ? 0 : ligne.kg),
      coutMp: somme.coutMp + (coutMp ?? 0),
      // Type qui a de la MP a payer mais pas de prix : le total du cout est incomplet
      sansPrix: somme.sansPrix + (repartition && repartition.mpKg > 1e-9 && coutMp === null ? 1 : 0),
    }),
    { vrac: 0, eau: 0, base: 0, mp: 0, sansPct: 0, coutMp: 0, sansPrix: 0 }
  );
  const typesSansPct = calculees.filter((c) => c.ligne.kg > 0 && !c.repartition).map((c) => c.ligne.libelle);
  const partDuReparti = (kg: number) => (total.vrac - total.sansPct > 0 ? formaterPct((kg / (total.vrac - total.sansPct)) * 100) : "-");

  const colonnesExport = voirPrix
    ? [
        ...COLONNES_EXPORT,
        { label: "Prix 100 kg (FCFA)", key: "prix100" },
        { label: "Prix 1 kg de MP (FCFA)", key: "prixKgMp" },
        { label: "Cout MP (FCFA)", key: "coutMp" },
      ]
    : COLONNES_EXPORT;
  const exportRows = [
    ...calculees.map(({ ligne, saisie, repartition, prixKgMp, coutMp }) => ({
      type: ligne.libelle,
      nbProduits: ligne.produits.length,
      vrac: arrondi(ligne.kg),
      eauPct: repartition?.eauPct ?? "",
      basePct: repartition?.basePct ?? "",
      mpPct: repartition?.mpPct ?? "",
      eauKg: repartition ? arrondi(repartition.eauKg) : "",
      baseKg: repartition ? arrondi(repartition.baseKg) : "",
      mpKg: repartition ? arrondi(repartition.mpKg) : "",
      prix100: voirPrix ? (lireValeurUnitaire(saisie.prix) ?? "") : "",
      prixKgMp: prixKgMp === null ? "" : Math.round(prixKgMp * 100) / 100,
      coutMp: coutMp === null ? "" : Math.round(coutMp),
    })),
    {
      type: "TOTAL",
      nbProduits: calculees.reduce((somme, { ligne }) => somme + ligne.produits.length, 0),
      vrac: arrondi(total.vrac),
      eauPct: "",
      basePct: "",
      mpPct: "",
      eauKg: arrondi(total.eau),
      baseKg: arrondi(total.base),
      mpKg: arrondi(total.mp),
      prix100: "",
      prixKgMp: "",
      coutMp: voirPrix ? Math.round(total.coutMp) : "",
    },
  ];

  const avecCartons = calculees.some(({ ligne }) => ligne.produits.some((produit) => produit.cartons !== undefined));
  const feuillesExport = [
    { name: "Eau Base MP", rows: exportRows, columns: colonnesExport },
    {
      name: "Produits par type",
      columns: avecCartons ? COLONNES_PRODUITS : COLONNES_PRODUITS.filter((colonne) => colonne.key !== "cartons"),
      rows: calculees.flatMap(({ ligne }) =>
        ligne.produits.map((produit) => ({
          type: ligne.libelle,
          produit: produit.nom,
          cartons: produit.cartons === undefined ? "" : arrondi(produit.cartons),
          vrac: arrondi(produit.kg),
        }))
      ),
    },
  ];

  function modifier(ligne: LigneTypeVrac, champ: keyof Saisie, valeur: string) {
    const avant = saisieDe(ligne);
    setMessage(null);
    setModifications((actuelles) => ({ ...actuelles, [ligne.cle]: { ...(actuelles[ligne.cle] ?? avant), [champ]: valeur } }));
  }

  function enregistrer(evenement: React.FormEvent) {
    evenement.preventDefault();
    const aEnvoyer = lignes.filter((l) => modifications[l.cle] && modifications[l.cle] !== envoyees[l.cle]);
    // Le prix ne part que s'il a ete change (une lecture de prix ratee ne doit jamais effacer un prix enregistre)
    const envoi = aEnvoyer.map((l) => {
      const { eau, base, prix } = modifications[l.cle];
      const prixLu = lireValeurUnitaire(prix);
      const prixChange = voirPrix && prixLu !== (prix100[l.cle] ?? null);
      return { cle: l.cle, libelle: l.libelle, eau, base, ...(prixChange ? { prix } : {}) };
    });
    const photo = Object.fromEntries(aEnvoyer.map((l) => [l.cle, modifications[l.cle]]));
    demarrer(async () => {
      try {
        const resultat = await enregistrerPourcentagesVracAction(envoi);
        setMessage(resultat);
        if (resultat.ok) setEnvoyees((actuelles) => ({ ...actuelles, ...photo }));
      } catch {
        setMessage({ ok: false, message: "Enregistrement impossible : verifie la connexion puis recommence." });
      }
    });
  }

  const cartes = [
    { titre: "Vrac total", kg: total.vrac, detail: sourceVrac, style: "bg-white text-slate-900" },
    { titre: "Eau", kg: total.eau, detail: partDuReparti(total.eau), style: "bg-sky-50 text-sky-900" },
    { titre: "Base", kg: total.base, detail: partDuReparti(total.base), style: "bg-amber-50 text-amber-900" },
    { titre: "MP", kg: total.mp, detail: partDuReparti(total.mp), style: "bg-emerald-50 text-emerald-900" },
  ];

  return (
    <>
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cartes.map((carte) => (
          <div key={carte.titre} className={`rounded-[1.75rem] border border-black/5 p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)] ${carte.style}`}>
            <p className="text-xs font-semibold uppercase tracking-[0.12em] opacity-70">{carte.titre}</p>
            <p className="mt-2 text-3xl font-black">{formaterKg(carte.kg)} kg</p>
            <p className="mt-1 text-xs opacity-70">{carte.detail}</p>
          </div>
        ))}
      </section>

      {total.sansPct > 0 ? (
        <div className="rounded-[1.75rem] border border-orange-200 bg-orange-50 px-5 py-4 text-sm text-orange-900">
          <span className="font-semibold">{formaterKg(total.sansPct)} kg pas encore repartis</span> (ni dans l&apos;eau, ni dans la base, ni dans
          la MP) : remplis les pourcentages de {typesSansPct.join(", ")}.
        </div>
      ) : null}

      <form onSubmit={enregistrer} className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
          <p className="text-sm text-slate-600">
            % MP = 100 - % eau - % base. Les 2 cases vides : le type n&apos;est pas reparti. Une seule case remplie : l&apos;autre compte 0.
            {voirPrix ? (
              <>
                {" "}
                Prix 100 kg = ce que coûte la MP pour faire 100 kg de vrac de ce type (sans l&apos;eau ni la base) ; prix d&apos;1 kg de MP = Prix 100 kg ÷ % MP
                (80 000 ÷ 16 = 5 000 le kg) ; le total va dans le Résumé.
              </>
            ) : null}
          </p>
          <div className="flex items-center gap-3">
            {message ? (
              <span role="status" className={`text-sm font-semibold ${message.ok ? "text-emerald-700" : "text-red-700"}`}>
                {message.message}
              </span>
            ) : null}
            <ExportExcelButton rows={exportRows} columns={colonnesExport} sheets={feuillesExport} filename={nomFichier} />
            {peutModifier ? (
              <button type="submit" disabled={enCours} className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white disabled:opacity-60">
                {enCours ? "Enregistrement..." : voirPrix ? "Enregistrer les pourcentages et les prix" : "Enregistrer les pourcentages"}
              </button>
            ) : null}
          </div>
        </div>

        <div className="max-h-[75vh] overflow-auto">
          <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
            <thead className="text-slate-950">
              <tr>
                <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold">Type de produit</th>
                <th className="sticky top-0 z-10 bg-slate-50 px-4 py-3 text-right font-semibold">Vrac (kg)</th>
                <th className="sticky top-0 z-10 bg-sky-50 px-4 py-3 font-semibold text-sky-900">% eau</th>
                <th className="sticky top-0 z-10 bg-amber-50 px-4 py-3 font-semibold text-amber-900">% base</th>
                <th className="sticky top-0 z-10 bg-emerald-50 px-4 py-3 text-right font-semibold text-emerald-900">% MP</th>
                <th className="sticky top-0 z-10 bg-sky-50 px-4 py-3 text-right font-semibold text-sky-900">Eau (kg)</th>
                <th className="sticky top-0 z-10 bg-amber-50 px-4 py-3 text-right font-semibold text-amber-900">Base (kg)</th>
                <th className="sticky top-0 z-10 bg-emerald-50 px-4 py-3 text-right font-semibold text-emerald-900">MP (kg)</th>
                {voirPrix ? (
                  <>
                    <th className="sticky top-0 z-10 bg-indigo-50 px-4 py-3 font-semibold text-indigo-900">Prix 100 kg</th>
                    <th className="sticky top-0 z-10 bg-indigo-50 px-4 py-3 text-right font-semibold text-indigo-900">Prix 1 kg de MP</th>
                    <th className="sticky top-0 z-10 bg-indigo-50 px-4 py-3 text-right font-semibold text-indigo-900">Coût MP (FCFA)</th>
                  </>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {calculees.map(({ ligne, saisie, erreur, repartition, prixInvalide, prixKgMp, coutMp }) => (
                <tr key={ligne.cle} className={ligne.kg > 0 ? "" : "text-slate-400"}>
                  <td className="border-t border-slate-100 px-4 py-2">
                    <span className="font-semibold">{ligne.libelle}</span>
                    {ligne.produits.length > 0 ? (
                      <details className="text-xs text-slate-500">
                        <summary className="cursor-pointer">
                          {ligne.produits.length} produit{ligne.produits.length > 1 ? "s" : ""}
                        </summary>
                        <ul className="mt-1 max-h-48 space-y-0.5 overflow-auto pr-2">
                          {ligne.produits.map((produit) => (
                            <li key={produit.nom}>
                              {produit.nom} : {produit.cartons !== undefined ? `${formaterKg(produit.cartons)} cartons = ` : ""}
                              {formaterKg(produit.kg)} kg
                            </li>
                          ))}
                        </ul>
                      </details>
                    ) : null}
                    {erreur ? <p className="text-xs font-semibold text-red-700">{erreur}</p> : null}
                  </td>
                  <td className="border-t border-slate-100 px-4 py-2 text-right tabular-nums">{formaterKg(ligne.kg)}</td>
                  {(["eau", "base"] as const).map((champ) => (
                    <td key={champ} className="border-t border-slate-100 px-4 py-2">
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={`% ${champ} - ${ligne.libelle}`}
                        value={saisie[champ]}
                        readOnly={!peutModifier}
                        onChange={(e) => modifier(ligne, champ, e.target.value)}
                        className={`w-20 rounded-xl border px-3 py-1.5 text-right text-sm text-slate-900 outline-none ${
                          erreur ? "border-red-400 bg-red-50" : "border-slate-200 focus:border-slate-500"
                        } ${peutModifier ? "" : "bg-slate-50"}`}
                      />
                    </td>
                  ))}
                  <td className="border-t border-slate-100 bg-emerald-50/40 px-4 py-2 text-right font-semibold tabular-nums">
                    {repartition ? formaterPct(repartition.mpPct) : "-"}
                  </td>
                  <td className="border-t border-slate-100 px-4 py-2 text-right tabular-nums">{repartition ? formaterKg(repartition.eauKg) : "-"}</td>
                  <td className="border-t border-slate-100 px-4 py-2 text-right tabular-nums">{repartition ? formaterKg(repartition.baseKg) : "-"}</td>
                  <td className="border-t border-slate-100 px-4 py-2 text-right tabular-nums">{repartition ? formaterKg(repartition.mpKg) : "-"}</td>
                  {voirPrix ? (
                    <>
                      <td className="border-t border-slate-100 px-4 py-2">
                        <input
                          type="text"
                          inputMode="decimal"
                          aria-label={`Prix 100 kg - ${ligne.libelle}`}
                          value={saisie.prix}
                          readOnly={!peutModifier}
                          onChange={(e) => modifier(ligne, "prix", e.target.value)}
                          className={`w-28 rounded-xl border px-3 py-1.5 text-right text-sm text-slate-900 outline-none ${
                            prixInvalide ? "border-red-400 bg-red-50" : "border-slate-200 focus:border-slate-500"
                          } ${peutModifier ? "" : "bg-slate-50"}`}
                        />
                      </td>
                      <td className="border-t border-slate-100 bg-indigo-50/40 px-4 py-2 text-right tabular-nums">
                        {prixKgMp === null ? "-" : formaterPrix(prixKgMp)}
                      </td>
                      <td className="border-t border-slate-100 px-4 py-2 text-right font-semibold tabular-nums">
                        {coutMp === null || (coutMp === 0 && !(repartition && repartition.mpKg > 1e-9)) ? "-" : formaterKg(coutMp)}
                      </td>
                    </>
                  ) : null}
                </tr>
              ))}
            </tbody>
            <tfoot className="font-bold text-slate-950">
              <tr>
                <td className="sticky bottom-0 border-t border-slate-300 bg-slate-100 px-4 py-3">TOTAL</td>
                <td className="sticky bottom-0 border-t border-slate-300 bg-slate-100 px-4 py-3 text-right tabular-nums">{formaterKg(total.vrac)}</td>
                <td className="sticky bottom-0 border-t border-slate-300 bg-slate-100 px-4 py-3" colSpan={3} />
                <td className="sticky bottom-0 border-t border-slate-300 bg-slate-100 px-4 py-3 text-right tabular-nums">{formaterKg(total.eau)}</td>
                <td className="sticky bottom-0 border-t border-slate-300 bg-slate-100 px-4 py-3 text-right tabular-nums">{formaterKg(total.base)}</td>
                <td className="sticky bottom-0 border-t border-slate-300 bg-slate-100 px-4 py-3 text-right tabular-nums">{formaterKg(total.mp)}</td>
                {voirPrix ? (
                  <>
                    <td className="sticky bottom-0 border-t border-slate-300 bg-slate-100 px-4 py-3" colSpan={2} />
                    <td className="sticky bottom-0 border-t border-slate-300 bg-slate-100 px-4 py-3 text-right tabular-nums">
                      {formaterKg(total.coutMp)}
                      {total.sansPrix > 0 ? (
                        <p className="text-xs font-normal text-orange-700">
                          incomplet : {total.sansPrix} type{total.sansPrix > 1 ? "s" : ""} sans prix
                        </p>
                      ) : null}
                    </td>
                  </>
                ) : null}
              </tr>
            </tfoot>
          </table>
        </div>
      </form>
    </>
  );
}
