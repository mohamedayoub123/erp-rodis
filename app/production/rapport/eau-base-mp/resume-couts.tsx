"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { ExportExcelButton } from "@/app/_components/export-excel-button";
import { lireValeurUnitaire } from "@/lib/conditionnement-poids-prix";
import type { PosteAuKg, PrixBaseMp, TotalFamille, TotauxVrac } from "@/lib/resume-couts";
import { enregistrerPrixBaseMpAction } from "./actions";
import type { PrixEau } from "./prix-eau";

// Resume en haut du rapport : eau, base, MP et conditionnement, les totaux seulement. Le prix de l'eau vient de la fiche cout eau,
// les prix de la base et de la MP se tapent ici, ceux du conditionnement viennent du tableau du bas.

function formater(valeur: number, decimales = 0): string {
  return valeur.toLocaleString("fr-FR", { maximumFractionDigits: decimales });
}

const texte = (valeur: number | null) => (valeur === null ? "" : String(valeur).replace(".", ","));

const ENTETE = "px-4 py-3 font-semibold";
const CASE = "border-t border-slate-100 px-4 py-3";
const CASE_CHIFFRE = `${CASE} text-right text-base tabular-nums`;

type Ligne = {
  cle: string;
  poste: string;
  quantite: number | null;
  unite: string;
  // Precision sous la consommation (poids de matiere du plastique)
  detail?: string;
  prix: number | null;
  cout: number | null;
};

export function ResumeCouts({
  vrac,
  eau,
  prixEnregistres,
  conditionnement,
  cartonsSansFormule,
  erreurPrix,
  voirPrix,
  peutModifier,
  nomFichier,
}: {
  vrac: TotauxVrac;
  // null sans le droit "voir les prix"
  eau: PrixEau | null;
  prixEnregistres: PrixBaseMp;
  // null si les articles de conditionnement n'ont pas pu etre calcules
  conditionnement: { plastique: TotalFamille; cosmetique: TotalFamille } | null;
  cartonsSansFormule: number;
  // Les prix enregistres n'ont pas pu etre lus
  erreurPrix: string | null;
  voirPrix: boolean;
  peutModifier: boolean;
  nomFichier: string;
}) {
  const [modifications, setModifications] = useState<Partial<Record<PosteAuKg, string>>>({});
  const [envoyees, setEnvoyees] = useState<Partial<Record<PosteAuKg, string>>>({});
  const [message, setMessage] = useState<{ ok: boolean; message: string } | null>(null);
  const [enCours, demarrer] = useTransition();

  const auKg = (poste: PosteAuKg) => {
    const saisie = modifications[poste] ?? texte(prixEnregistres[poste]);
    const lu = lireValeurUnitaire(saisie);
    const invalide = lu !== null && Number.isNaN(lu);
    return { saisie, invalide, prix: invalide ? null : lu };
  };
  const base = auKg("base");
  const mp = auKg("mp");

  const fois = (quantite: number, prix: number | null) => (prix === null ? null : quantite * prix);
  const prixLitre = eau?.prixLitre ?? null;
  const plastique = conditionnement?.plastique ?? null;
  const cosmetique = conditionnement?.cosmetique ?? null;
  // Aucune piece sur la periode : le cout est 0, pas "inconnu"
  const coutFamille = (famille: TotalFamille | null) => (famille === null ? null : famille.pieces === 0 ? 0 : famille.cout);

  const lignes: Ligne[] = [
    { cle: "eau", poste: "Eau", quantite: vrac.eauKg, unite: "litres", prix: prixLitre, cout: fois(vrac.eauKg, prixLitre) },
    { cle: "base", poste: "Base", quantite: vrac.baseKg, unite: "kg", prix: base.prix, cout: fois(vrac.baseKg, base.prix) },
    { cle: "mp", poste: "MP", quantite: vrac.mpKg, unite: "kg", prix: mp.prix, cout: fois(vrac.mpKg, mp.prix) },
    {
      cle: "plastique",
      poste: "Articles de conditionnement plastique",
      quantite: plastique?.pieces ?? null,
      unite: "pièces",
      detail: plastique && plastique.kg > 0 ? `${formater(plastique.kg)} kg de matière` : undefined,
      prix: null,
      cout: coutFamille(plastique),
    },
    {
      cle: "cosmetique",
      poste: "Articles de conditionnement cosmétique",
      quantite: cosmetique?.pieces ?? null,
      unite: "pièces",
      prix: null,
      cout: coutFamille(cosmetique),
    },
  ];
  const total = lignes.some((l) => l.cout !== null) ? lignes.reduce((somme, l) => somme + (l.cout ?? 0), 0) : null;

  // Tout ce qui manque au total, en clair
  const manques: string[] = [];
  if (vrac.sansPctKg > 0) manques.push(`${formater(vrac.sansPctKg)} kg de vrac sans pourcentage : ni dans l'eau, ni dans la base, ni dans la MP`);
  if (voirPrix) {
    if (prixLitre === null && vrac.eauKg > 0) manques.push("le prix de l'eau");
    if (base.prix === null && vrac.baseKg > 0) manques.push("le prix d'1 kg de base");
    if (mp.prix === null && vrac.mpKg > 0) manques.push("le prix d'1 kg de MP");
    if (plastique && plastique.piecesSansCout > 0) {
      manques.push(`${formater(plastique.piecesSansCout)} pièces plastique sans poids ou sans prix du kg (tableau du bas)`);
    }
    if (cosmetique && cosmetique.piecesSansCout > 0) {
      manques.push(`${formater(cosmetique.piecesSansCout)} pièces cosmétique sans prix (tableau du bas)`);
    }
  }
  if (cartonsSansFormule > 0) manques.push(`${formater(cartonsSansFormule)} cartons sans Recette Conditionnement : leurs articles ne sont pas comptés`);
  if (!conditionnement) manques.push("les articles de conditionnement (calcul impossible, recharge la page)");

  function enregistrer(evenement: React.FormEvent) {
    evenement.preventDefault();
    const envoi = (["base", "mp"] as const)
      .filter((poste) => modifications[poste] !== undefined && modifications[poste] !== envoyees[poste])
      .map((poste) => ({ poste, valeur: modifications[poste] as string }));
    const photo = Object.fromEntries(envoi.map((e) => [e.poste, e.valeur]));
    demarrer(async () => {
      try {
        const resultat = await enregistrerPrixBaseMpAction(envoi);
        setMessage(resultat);
        if (resultat.ok) setEnvoyees((actuelles) => ({ ...actuelles, ...photo }));
      } catch {
        setMessage({ ok: false, message: "Enregistrement impossible : verifie la connexion puis recommence." });
      }
    });
  }

  const colonnesExport = [
    { label: "Poste", key: "poste" },
    { label: "Consommation", key: "quantite" },
    { label: "Unite", key: "unite" },
    ...(voirPrix
      ? [
          { label: "Prix d'une unite (FCFA)", key: "prix" },
          { label: "Cout (FCFA)", key: "cout" },
        ]
      : []),
  ];
  const exportRows = [
    ...lignes.map((l) => ({
      poste: l.poste,
      quantite: l.quantite === null ? "" : Math.round(l.quantite),
      unite: l.unite,
      prix: voirPrix && l.prix !== null ? Math.round(l.prix * 1000) / 1000 : "",
      cout: voirPrix && l.cout !== null ? Math.round(l.cout) : "",
    })),
    ...(voirPrix
      ? [{ poste: manques.length > 0 ? "TOTAL (incomplet)" : "TOTAL", quantite: "", unite: "", prix: "", cout: total === null ? "" : Math.round(total) }]
      : []),
  ];

  const casePrix = (poste: PosteAuKg, etat: ReturnType<typeof auKg>, nom: string) => (
    <span className="inline-flex items-center gap-2">
      <input
        type="text"
        inputMode="decimal"
        aria-label={`Prix d'1 kg de ${nom}`}
        placeholder="à remplir"
        value={etat.saisie}
        readOnly={!peutModifier}
        onChange={(e) => {
          const valeur = e.target.value;
          setMessage(null);
          setModifications((actuelles) => ({ ...actuelles, [poste]: valeur }));
        }}
        className={`w-28 rounded-xl border px-3 py-1.5 text-right text-sm text-slate-900 outline-none ${
          etat.invalide ? "border-red-400 bg-red-50" : "border-slate-300 focus:border-slate-500"
        } ${peutModifier ? "bg-white" : "bg-slate-50"}`}
      />
      <span className="w-14 text-left text-xs text-slate-500">le kg</span>
    </span>
  );

  function celluleDuPrix(ligne: Ligne) {
    if (ligne.cle === "base") return casePrix("base", base, "base");
    if (ligne.cle === "mp") return casePrix("mp", mp, "MP");
    if (ligne.cle !== "eau") return <span className="text-xs text-slate-400">prix par article (en bas)</span>;
    return (
      <>
        <span className="inline-flex items-center gap-2">
          <span className="w-28 pr-3 text-base font-semibold tabular-nums">{prixLitre === null ? "—" : formater(prixLitre, 2)}</span>
          <span className="w-14 text-left text-xs text-slate-500">le litre</span>
        </span>
        {eau && eau.mois.length > 0 ? (
          <p className="text-xs text-slate-500">
            fiche coût eau :{" "}
            {eau.mois.map((m, rang) => (
              <span key={`${m.annee}-${m.mois}`}>
                {rang > 0 ? ", " : ""}
                <Link href={`/cout/prix-1-litre?annee=${m.annee}&mois=${m.mois}`} className="font-semibold text-sky-700 underline">
                  {m.libelle}
                </Link>
              </span>
            ))}
            {eau.dansLaPeriode ? "" : " (dernier mois rempli)"}
          </p>
        ) : null}
        {eau?.erreur ? <p className="text-xs font-semibold text-red-700">{eau.erreur}</p> : null}
      </>
    );
  }

  return (
    <form
      id="resume"
      onSubmit={enregistrer}
      className="overflow-hidden rounded-[1.75rem] border-2 border-slate-900/10 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.08)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <div>
          <h2 className="text-2xl font-black tracking-tight text-slate-900">Résumé</h2>
          <p className="mt-1 text-sm text-slate-600">
            Totaux de la période, avec les pourcentages et les prix enregistrés (si tu en changes un plus bas, enregistre-le).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {message ? (
            <span role="status" className={`text-sm font-semibold ${message.ok ? "text-emerald-700" : "text-red-700"}`}>
              {message.message}
            </span>
          ) : null}
          <ExportExcelButton rows={exportRows} columns={colonnesExport} filename={nomFichier} />
          {voirPrix && peutModifier ? (
            <button type="submit" disabled={enCours} className="rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white disabled:opacity-60">
              {enCours ? "Enregistrement..." : "Enregistrer les prix base et MP"}
            </button>
          ) : null}
        </div>
      </div>

      {erreurPrix ? (
        <p className="border-b border-red-200 bg-red-50 px-5 py-3 text-sm text-red-800">
          Les prix enregistrés n&apos;ont pas pu être lus ({erreurPrix}). Recharge la page.
        </p>
      ) : null}

      <div className="overflow-x-auto">
        <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
          <thead className="text-slate-950">
            <tr>
              <th className={`bg-slate-50 ${ENTETE}`}>Poste</th>
              <th className={`bg-slate-50 text-right ${ENTETE}`}>Consommation</th>
              {voirPrix ? (
                <>
                  <th className={`bg-emerald-50 text-right text-emerald-900 ${ENTETE}`}>Prix (FCFA)</th>
                  <th className={`bg-emerald-50 text-right text-emerald-900 ${ENTETE}`}>Coût (FCFA)</th>
                </>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {lignes.map((ligne) => (
              <tr key={ligne.cle}>
                <td className={`${CASE} font-semibold`}>{ligne.poste}</td>
                <td className={CASE_CHIFFRE}>
                  {ligne.quantite === null ? "—" : `${formater(ligne.quantite)} ${ligne.unite}`}
                  {ligne.detail ? <p className="text-xs text-slate-500">{ligne.detail}</p> : null}
                </td>
                {voirPrix ? (
                  <>
                    <td className={`${CASE} text-right`}>{celluleDuPrix(ligne)}</td>
                    <td className={`${CASE_CHIFFRE} font-bold`}>{ligne.cout === null ? <span className="text-slate-300">—</span> : formater(ligne.cout)}</td>
                  </>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {voirPrix ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-300 bg-slate-950 px-5 py-4 text-white">
          <span className="font-black">TOTAL{manques.length > 0 ? " (incomplet)" : ""}</span>
          <span className="text-2xl font-black tabular-nums">{total === null ? "—" : `${formater(total)} FCFA`}</span>
        </div>
      ) : null}

      {manques.length > 0 || (eau?.alertes.length ?? 0) > 0 ? (
        <div className="space-y-2 border-t border-orange-200 bg-orange-50 px-5 py-4 text-sm text-orange-900">
          {manques.length > 0 ? (
            <div>
              <p className="font-semibold">Pas compté :</p>
              <ul className="list-disc pl-5">
                {manques.map((manque) => (
                  <li key={manque}>{manque}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {eau && eau.alertes.length > 0 ? (
            <div>
              <p className="font-semibold">La fiche coût eau signale :</p>
              <ul className="list-disc pl-5">
                {eau.alertes.map((alerte) => (
                  <li key={alerte}>{alerte}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}
