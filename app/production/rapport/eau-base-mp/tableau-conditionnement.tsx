"use client";

import { useState, useTransition } from "react";
import { ExportExcelButton } from "@/app/_components/export-excel-button";
import { lireValeurUnitaire, mesureDuType, type PoidsPrix } from "@/lib/conditionnement-poids-prix";
import type { ConditionnementUtilise } from "@/lib/conditionnement-utilise";
import { enregistrerPoidsPrixAction } from "./actions";

// Tableau des articles de conditionnement utilises : quantite par type, puis le poids (plastique) ou le prix (le reste) d'une piece,
// a remplir comme les pourcentages. Les totaux se recalculent pendant la frappe.

type Ligne = ConditionnementUtilise["lignes"][number];

function formater(valeur: number, decimales = 0): string {
  return valeur.toLocaleString("fr-FR", { maximumFractionDigits: decimales });
}

const texte = (valeur: number | undefined) => (valeur === undefined ? "" : String(valeur).replace(".", ","));
const arrondi = (valeur: number) => Math.round(valeur * 10) / 10;

const ENTETE = "px-4 py-3 font-semibold";
const CASE = "border-t border-slate-100 px-4 py-2";
const CASE_GROUPE = "border-t border-slate-200 px-4 py-2 text-right text-xs font-semibold tabular-nums";
const CASE_TOTAL = "border-t border-slate-300 bg-slate-100 px-4 py-3 text-right text-base tabular-nums";

export function TableauConditionnement({
  lignes,
  total,
  enregistres,
  voirPrix,
  peutModifier,
  nomFichier,
}: {
  lignes: Ligne[];
  total: number;
  enregistres: PoidsPrix;
  voirPrix: boolean;
  peutModifier: boolean;
  nomFichier: string;
}) {
  // Meme principe que les pourcentages : seules les cases tapees ici sont envoyees (jamais une vieille valeur d'un autre type
  // par-dessus celle d'un collegue)
  const [modifications, setModifications] = useState<Record<string, string>>({});
  const [envoyees, setEnvoyees] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ ok: boolean; message: string } | null>(null);
  const [enCours, demarrer] = useTransition();

  const calculees = lignes.map((ligne) => {
    const mesure = mesureDuType(ligne.cle);
    const saisie = modifications[ligne.cle] ?? texte(enregistres[mesure][ligne.cle]);
    const valeur = lireValeurUnitaire(saisie);
    const invalide = valeur !== null && Number.isNaN(valeur);
    const connue = valeur !== null && !invalide;
    return {
      ligne,
      mesure,
      saisie,
      invalide,
      valeur: connue ? valeur : null,
      // Poids en grammes par piece : total en kg
      kg: connue && mesure === "poids" ? (ligne.quantite * valeur) / 1000 : null,
      montant: connue && mesure === "prix" && voirPrix ? ligne.quantite * valeur : null,
    };
  });

  const somme = (liste: typeof calculees) => ({
    quantite: liste.reduce((t, c) => t + c.ligne.quantite, 0),
    kg: liste.some((c) => c.kg !== null) ? liste.reduce((t, c) => t + (c.kg ?? 0), 0) : null,
    montant: liste.some((c) => c.montant !== null) ? liste.reduce((t, c) => t + (c.montant ?? 0), 0) : null,
  });
  const totaux = somme(calculees);
  const groupes = [...new Set(lignes.map((l) => l.groupe))].map((groupe) => {
    const liste = calculees.filter((c) => c.ligne.groupe === groupe);
    return { groupe, liste, ...somme(liste) };
  });
  const sansValeur = (mesure: "poids" | "prix") =>
    calculees.filter((c) => c.mesure === mesure && c.valeur === null).reduce((t, c) => t + c.ligne.quantite, 0);
  const sansPoids = sansValeur("poids");
  const sansPrix = sansValeur("prix");

  const colonnesExport = [
    { label: "Groupe", key: "groupe" },
    { label: "Article de conditionnement", key: "type" },
    { label: "Quantite utilisee (pieces)", key: "quantite" },
    { label: "Poids d'une piece (g)", key: "poidsPiece" },
    { label: "Poids total (kg)", key: "poidsTotal" },
    ...(voirPrix
      ? [
          { label: "Prix d'une piece (FCFA)", key: "prixPiece" },
          { label: "Prix total (FCFA)", key: "prixTotal" },
        ]
      : []),
  ];
  const exportRows = [
    ...calculees.map((c) => ({
      groupe: c.ligne.groupe,
      type: c.ligne.libelle,
      quantite: Math.round(c.ligne.quantite),
      poidsPiece: c.mesure === "poids" ? (c.valeur ?? "") : "",
      poidsTotal: c.kg === null ? "" : arrondi(c.kg),
      prixPiece: c.mesure === "prix" && voirPrix ? (c.valeur ?? "") : "",
      prixTotal: c.montant === null ? "" : Math.round(c.montant),
    })),
    {
      groupe: "",
      type: "TOTAL",
      quantite: Math.round(total),
      poidsPiece: "",
      poidsTotal: totaux.kg === null ? "" : arrondi(totaux.kg),
      prixPiece: "",
      prixTotal: totaux.montant === null ? "" : Math.round(totaux.montant),
    },
  ];

  function enregistrer(evenement: React.FormEvent) {
    evenement.preventDefault();
    const aEnvoyer = lignes.filter((l) => modifications[l.cle] !== undefined && modifications[l.cle] !== envoyees[l.cle]);
    const envoi = aEnvoyer.map((l) => ({ cle: l.cle as string, libelle: l.libelle as string, valeur: modifications[l.cle] }));
    const photo = Object.fromEntries(aEnvoyer.map((l) => [l.cle, modifications[l.cle]]));
    demarrer(async () => {
      try {
        const resultat = await enregistrerPoidsPrixAction(envoi);
        setMessage(resultat);
        if (resultat.ok) setEnvoyees((actuelles) => ({ ...actuelles, ...photo }));
      } catch {
        setMessage({ ok: false, message: "Enregistrement impossible : verifie la connexion puis recommence." });
      }
    });
  }

  // Case a remplir d'une ligne (poids ou prix d'une piece)
  const champ = (c: (typeof calculees)[number]) => (
    <input
      type="text"
      inputMode="decimal"
      aria-label={`${c.mesure === "poids" ? "Poids" : "Prix"} d'une piece - ${c.ligne.libelle}`}
      value={c.saisie}
      readOnly={!peutModifier}
      onChange={(e) => {
        const valeur = e.target.value;
        setMessage(null);
        setModifications((actuelles) => ({ ...actuelles, [c.ligne.cle]: valeur }));
      }}
      className={`w-24 rounded-xl border px-3 py-1.5 text-right text-sm text-slate-900 outline-none ${
        c.invalide ? "border-red-400 bg-red-50" : "border-slate-200 focus:border-slate-500"
      } ${peutModifier ? "" : "bg-slate-50"}`}
    />
  );
  const vide = <span className="text-slate-300">—</span>;

  return (
    <form onSubmit={enregistrer}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
        <p className="text-sm text-slate-600">
          Total par type, en pièces. Remplis le poids d&apos;une pièce en grammes (plastique)
          {voirPrix ? " et le prix d'une pièce en FCFA (cosmétique et verre)" : ""}.
        </p>
        <div className="flex items-center gap-3">
          {message ? (
            <span role="status" className={`text-sm font-semibold ${message.ok ? "text-emerald-700" : "text-red-700"}`}>
              {message.message}
            </span>
          ) : null}
          <ExportExcelButton rows={exportRows} columns={colonnesExport} filename={nomFichier} />
          {peutModifier ? (
            <button type="submit" disabled={enCours} className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white disabled:opacity-60">
              {enCours ? "Enregistrement..." : voirPrix ? "Enregistrer les poids et les prix" : "Enregistrer les poids"}
            </button>
          ) : null}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
          <thead className="text-slate-950">
            <tr>
              <th className={`bg-slate-50 ${ENTETE}`}>Article de conditionnement</th>
              <th className={`bg-slate-50 text-right ${ENTETE}`}>Quantité utilisée</th>
              <th className={`bg-amber-50 text-right text-amber-900 ${ENTETE}`}>Poids d&apos;une pièce (g)</th>
              <th className={`bg-amber-50 text-right text-amber-900 ${ENTETE}`}>Poids total (kg)</th>
              {voirPrix ? (
                <>
                  <th className={`bg-emerald-50 text-right text-emerald-900 ${ENTETE}`}>Prix d&apos;une pièce (FCFA)</th>
                  <th className={`bg-emerald-50 text-right text-emerald-900 ${ENTETE}`}>Prix total (FCFA)</th>
                </>
              ) : null}
            </tr>
          </thead>
          {groupes.map((g) => (
            <tbody key={g.groupe}>
              <tr className="bg-sky-50 text-sky-900">
                <td className="border-t border-slate-200 px-4 py-2 text-xs font-semibold uppercase tracking-[0.12em]">{g.groupe}</td>
                <td className={CASE_GROUPE}>{formater(g.quantite)}</td>
                <td className={CASE_GROUPE} />
                <td className={CASE_GROUPE}>{g.kg === null ? "" : formater(g.kg, 1)}</td>
                {voirPrix ? (
                  <>
                    <td className={CASE_GROUPE} />
                    <td className={CASE_GROUPE}>{g.montant === null ? "" : formater(g.montant)}</td>
                  </>
                ) : null}
              </tr>
              {g.liste.map((c) => (
                <tr key={c.ligne.cle}>
                  <td className={`${CASE} font-semibold`}>
                    {c.ligne.libelle}
                    {c.invalide ? <p className="text-xs font-semibold text-red-700">nombre invalide</p> : null}
                  </td>
                  <td className={`${CASE} text-right text-base tabular-nums`}>{formater(c.ligne.quantite)}</td>
                  <td className={`${CASE} text-right`}>{c.mesure === "poids" ? champ(c) : vide}</td>
                  <td className={`${CASE} text-right text-base tabular-nums`}>{c.kg === null ? vide : formater(c.kg, 1)}</td>
                  {voirPrix ? (
                    <>
                      <td className={`${CASE} text-right`}>{c.mesure === "prix" ? champ(c) : vide}</td>
                      <td className={`${CASE} text-right text-base tabular-nums`}>{c.montant === null ? vide : formater(c.montant)}</td>
                    </>
                  ) : null}
                </tr>
              ))}
            </tbody>
          ))}
          <tfoot className="font-bold text-slate-950">
            <tr>
              <td className="border-t border-slate-300 bg-slate-100 px-4 py-3">TOTAL</td>
              <td className={CASE_TOTAL}>{formater(total)}</td>
              <td className={CASE_TOTAL} />
              <td className={CASE_TOTAL}>
                {totaux.kg === null ? "—" : `${formater(totaux.kg, 1)} kg`}
                {totaux.kg !== null && sansPoids > 0 ? (
                  <p className="text-xs font-semibold text-orange-700">sans {formater(sansPoids)} pièces (case vide)</p>
                ) : null}
              </td>
              {voirPrix ? (
                <>
                  <td className={CASE_TOTAL} />
                  <td className={CASE_TOTAL}>
                    {totaux.montant === null ? "—" : `${formater(totaux.montant)} FCFA`}
                    {totaux.montant !== null && sansPrix > 0 ? (
                      <p className="text-xs font-semibold text-orange-700">sans {formater(sansPrix)} pièces (case vide)</p>
                    ) : null}
                  </td>
                </>
              ) : null}
            </tr>
          </tfoot>
        </table>
      </div>
    </form>
  );
}
