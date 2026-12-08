"use client";

import { useState, useTransition } from "react";
import { ExportExcelButton } from "@/app/_components/export-excel-button";
import { estPlastique, lireValeurUnitaire, mesuresDuType, type Mesure, type PoidsPrix } from "@/lib/conditionnement-poids-prix";
import type { ConditionnementUtilise } from "@/lib/conditionnement-utilise";
import { enregistrerPoidsPrixAction } from "./actions";

// Articles de conditionnement utilises : un tableau pour le plastique et un pour le cosmetique, quantite par type et des cases a remplir
// comme les pourcentages. Plastique : poids d'une piece et prix du kg de matiere (cout = poids total x prix du kg). Cosmetique :
// prix d'une piece.
// Les totaux se recalculent pendant la frappe.

type Ligne = ConditionnementUtilise["lignes"][number];

function formater(valeur: number, decimales = 0): string {
  return valeur.toLocaleString("fr-FR", { maximumFractionDigits: decimales });
}

const texte = (valeur: number | undefined) => (valeur === undefined ? "" : String(valeur).replace(".", ","));
const arrondi = (valeur: number) => Math.round(valeur * 10) / 10;

const ENTETE = "px-4 py-3 text-right font-semibold";
const CASE = "border-t border-slate-100 px-4 py-2";
const CASE_CHIFFRE = "border-t border-slate-100 px-4 py-2 text-right text-base tabular-nums";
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

  // Une case = un type et une mesure
  const cleCase = (cle: string, mesure: Mesure) => `${cle}|${mesure}`;

  const calculees = lignes.map((ligne) => {
    const cases = Object.fromEntries(
      mesuresDuType(ligne.cle).map((mesure) => {
        const saisie = modifications[cleCase(ligne.cle, mesure)] ?? texte(enregistres[mesure][ligne.cle]);
        const lue = lireValeurUnitaire(saisie);
        const invalide = lue !== null && Number.isNaN(lue);
        return [mesure, { saisie, invalide, valeur: invalide ? null : lue }];
      })
    ) as Partial<Record<Mesure, { saisie: string; invalide: boolean; valeur: number | null }>>;
    const poids = cases.poids?.valeur ?? null;
    const prixKg = voirPrix ? (cases.prixKg?.valeur ?? null) : null;
    const prix = voirPrix ? (cases.prix?.valeur ?? null) : null;
    // Poids en grammes par piece : total en kg
    const kg = poids === null ? null : (ligne.quantite * poids) / 1000;
    return {
      ligne,
      plastique: estPlastique(ligne.cle),
      cases,
      invalide: Object.values(cases).some((c) => c.invalide),
      kg,
      matiere: kg === null || prixKg === null ? null : kg * prixKg,
      montant: prix === null ? null : ligne.quantite * prix,
    };
  });

  type Calculee = (typeof calculees)[number];
  const additionner = (liste: Calculee[], champ: "kg" | "matiere" | "montant") =>
    liste.some((c) => c[champ] !== null) ? liste.reduce((somme, c) => somme + (c[champ] ?? 0), 0) : null;
  const somme = (liste: Calculee[]) => ({
    quantite: liste.reduce((t, c) => t + c.ligne.quantite, 0),
    // Pieces absentes d'un total parce qu'une case est vide
    sansKg: liste.filter((c) => c.kg === null).reduce((t, c) => t + c.ligne.quantite, 0),
    sansMatiere: liste.filter((c) => c.matiere === null).reduce((t, c) => t + c.ligne.quantite, 0),
    sansMontant: liste.filter((c) => c.montant === null).reduce((t, c) => t + c.ligne.quantite, 0),
    kg: additionner(liste, "kg"),
    matiere: additionner(liste, "matiere"),
    montant: additionner(liste, "montant"),
  });
  const totaux = somme(calculees);
  const totalPrix = totaux.matiere === null && totaux.montant === null ? null : (totaux.matiere ?? 0) + (totaux.montant ?? 0);
  // Un tableau par titre (plastique, cosmetique)
  const blocs = [...new Set(lignes.map((l) => l.groupe))].map((titre) => {
    const liste = calculees.filter((c) => c.ligne.groupe === titre);
    return { titre, liste, plastique: liste[0].plastique, ...somme(liste) };
  });

  const colonnesExport = [
    { label: "Groupe", key: "groupe" },
    { label: "Article de conditionnement", key: "type" },
    { label: "Quantite utilisee (pieces)", key: "quantite" },
    { label: "Poids d'une piece (g)", key: "poidsPiece" },
    { label: "Poids total (kg)", key: "poidsTotal" },
    ...(voirPrix
      ? [
          { label: "Prix d'1 kg de matiere (FCFA)", key: "prixKg" },
          { label: "Prix de la matiere (FCFA)", key: "prixMatiere" },
          { label: "Prix d'une piece (FCFA)", key: "prixPiece" },
          { label: "Prix des pieces (FCFA)", key: "prixTotal" },
        ]
      : []),
  ];
  const entier = (valeur: number | null) => (valeur === null ? "" : Math.round(valeur));
  const exportRows = [
    ...calculees.map((c) => ({
      groupe: c.ligne.groupe,
      type: c.ligne.libelle,
      quantite: Math.round(c.ligne.quantite),
      poidsPiece: c.cases.poids?.valeur ?? "",
      poidsTotal: c.kg === null ? "" : arrondi(c.kg),
      prixKg: voirPrix ? (c.cases.prixKg?.valeur ?? "") : "",
      prixMatiere: entier(c.matiere),
      prixPiece: voirPrix ? (c.cases.prix?.valeur ?? "") : "",
      prixTotal: entier(c.montant),
    })),
    {
      groupe: "",
      type: "TOTAL",
      quantite: Math.round(total),
      poidsPiece: "",
      poidsTotal: totaux.kg === null ? "" : arrondi(totaux.kg),
      prixKg: "",
      prixMatiere: entier(totaux.matiere),
      prixPiece: "",
      prixTotal: entier(totaux.montant),
    },
  ];

  function enregistrer(evenement: React.FormEvent) {
    evenement.preventDefault();
    const envoi = lignes.flatMap((l) =>
      mesuresDuType(l.cle)
        .filter((mesure) => {
          const cle = cleCase(l.cle, mesure);
          return modifications[cle] !== undefined && modifications[cle] !== envoyees[cle];
        })
        .map((mesure) => ({ cle: l.cle as string, libelle: l.libelle as string, mesure, valeur: modifications[cleCase(l.cle, mesure)] }))
    );
    const photo = Object.fromEntries(envoi.map((e) => [cleCase(e.cle, e.mesure), e.valeur]));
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

  const noms: Record<Mesure, string> = { poids: "Poids d'une piece", prixKg: "Prix d'1 kg de matiere", prix: "Prix d'une piece" };
  // Case a remplir d'une ligne
  const champ = (c: Calculee, mesure: Mesure) => {
    const etat = c.cases[mesure];
    if (!etat) return <span className="text-slate-300">—</span>;
    return (
      <input
        type="text"
        inputMode="decimal"
        aria-label={`${noms[mesure]} - ${c.ligne.libelle}`}
        value={etat.saisie}
        readOnly={!peutModifier}
        onChange={(e) => {
          const valeur = e.target.value;
          setMessage(null);
          setModifications((actuelles) => ({ ...actuelles, [cleCase(c.ligne.cle, mesure)]: valeur }));
        }}
        className={`w-24 rounded-xl border px-3 py-1.5 text-right text-sm text-slate-900 outline-none ${
          etat.invalide ? "border-red-400 bg-red-50" : "border-slate-200 focus:border-slate-500"
        } ${peutModifier ? "" : "bg-slate-50"}`}
      />
    );
  };
  const manque = (pieces: number) =>
    pieces > 0 ? <p className="text-xs font-semibold text-orange-700">sans {formater(pieces)} pièces (case vide)</p> : null;
  const vide = <span className="text-slate-300">—</span>;
  // Total d'une colonne, avec les pieces qui n'y sont pas
  const totalColonne = (valeur: number | null, unite: string, sans: number, decimales = 0) => (
    <td className={CASE_TOTAL}>
      {valeur === null ? "—" : `${formater(valeur, decimales)} ${unite}`}
      {valeur === null ? null : manque(sans)}
    </td>
  );

  return (
    <form onSubmit={enregistrer}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
        <p className="text-sm text-slate-600">Total par type, en pièces. Les cases remplies servent pour toutes les périodes.</p>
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

      {blocs.map((bloc) => (
        <div key={bloc.titre}>
          <h3 className="border-t border-slate-200 bg-sky-100 px-5 py-3 text-sm font-black uppercase tracking-[0.1em] text-sky-900">
            {bloc.titre}
          </h3>
          <div className="overflow-x-auto">
            <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
              <thead className="text-slate-950">
                <tr>
                  <th className="bg-slate-50 px-4 py-3 font-semibold">Article</th>
                  <th className={`bg-slate-50 ${ENTETE}`}>Quantité utilisée</th>
                  {bloc.plastique ? (
                    <>
                      <th className={`bg-amber-50 text-amber-900 ${ENTETE}`}>Poids d&apos;une pièce (g)</th>
                      <th className={`bg-amber-50 text-amber-900 ${ENTETE}`}>Poids total (kg)</th>
                      {voirPrix ? (
                        <>
                          <th className={`bg-emerald-50 text-emerald-900 ${ENTETE}`}>Prix d&apos;1 kg de matière (FCFA)</th>
                          <th className={`bg-emerald-50 text-emerald-900 ${ENTETE}`}>Prix de la matière (FCFA)</th>
                        </>
                      ) : null}
                    </>
                  ) : voirPrix ? (
                    <>
                      <th className={`bg-emerald-50 text-emerald-900 ${ENTETE}`}>Prix d&apos;une pièce (FCFA)</th>
                      <th className={`bg-emerald-50 text-emerald-900 ${ENTETE}`}>Prix total (FCFA)</th>
                    </>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {bloc.liste.map((c) => (
                  <tr key={c.ligne.cle}>
                    <td className={`${CASE} font-semibold`}>
                      {c.ligne.libelle}
                      {c.invalide ? <p className="text-xs font-semibold text-red-700">nombre invalide</p> : null}
                    </td>
                    <td className={CASE_CHIFFRE}>{formater(c.ligne.quantite)}</td>
                    {bloc.plastique ? (
                      <>
                        <td className={`${CASE} text-right`}>{champ(c, "poids")}</td>
                        <td className={CASE_CHIFFRE}>{c.kg === null ? vide : formater(c.kg, 1)}</td>
                        {voirPrix ? (
                          <>
                            <td className={`${CASE} text-right`}>{champ(c, "prixKg")}</td>
                            <td className={CASE_CHIFFRE}>{c.matiere === null ? vide : formater(c.matiere)}</td>
                          </>
                        ) : null}
                      </>
                    ) : voirPrix ? (
                      <>
                        <td className={`${CASE} text-right`}>{champ(c, "prix")}</td>
                        <td className={CASE_CHIFFRE}>{c.montant === null ? vide : formater(c.montant)}</td>
                      </>
                    ) : null}
                  </tr>
                ))}
              </tbody>
              <tfoot className="font-bold text-slate-950">
                <tr>
                  <td className="border-t border-slate-300 bg-slate-100 px-4 py-3">TOTAL</td>
                  <td className={CASE_TOTAL}>{formater(bloc.quantite)}</td>
                  {bloc.plastique ? (
                    <>
                      <td className={CASE_TOTAL} />
                      {totalColonne(bloc.kg, "kg", bloc.sansKg, 1)}
                      {voirPrix ? (
                        <>
                          <td className={CASE_TOTAL} />
                          {totalColonne(bloc.matiere, "FCFA", bloc.sansMatiere)}
                        </>
                      ) : null}
                    </>
                  ) : voirPrix ? (
                    <>
                      <td className={CASE_TOTAL} />
                      {totalColonne(bloc.montant, "FCFA", bloc.sansMontant)}
                    </>
                  ) : null}
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      ))}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-300 bg-slate-950 px-5 py-4 text-white">
        <span className="font-black">TOTAL DU CONDITIONNEMENT : {formater(total)} pièces</span>
        {voirPrix && totalPrix !== null ? <span className="text-lg font-black">{formater(totalPrix)} FCFA</span> : null}
      </div>
    </form>
  );
}
