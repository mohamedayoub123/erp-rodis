"use client";

import { useActionState, useState, useTransition } from "react";
import { DeleteIconButton } from "@/app/_components/delete-icon-button";
import { HEURES_PAR_JOUR, lireCapacite } from "@/lib/machine-capacite";
import { deleteMachineProduitAction, updateCapacitesProduitsAction } from "../actions";

export type ProduitCapacite = {
  id: number;
  nom: string;
  contenance: number | null; // en kg / litre
  piecesParCarton: number | null;
  cadence: number | null; // ecrite sur l'article, pieces par minute
  capacite: number | null; // pieces par minute
};

const texte = (valeur: number | null) => (valeur === null || valeur === undefined ? "" : String(valeur));
const format = (valeur: number) => valeur.toLocaleString("fr-FR");
const libelleContenance = (contenance: number | null) =>
  contenance && contenance > 0 ? `${format(Math.round(contenance * 10000) / 10)} ml/g` : "-";

// Produits d'une chaine avec leur capacite a ecrire puis "Valider". "En 8 h" montre ce que la chaine peut faire dans la
// journee avec la valeur ecrite. "Remplir par contenance" evite de retaper la meme valeur produit par produit.
export function CapacitesProduits({
  machineId,
  machineNom,
  identiques,
  canEdit,
  canDelete,
  produits,
  avecCadence,
}: {
  avecCadence: boolean; // chaine de conditionnement : la capacite ecrite est aussi la cadence de l'article
  machineId: number;
  machineNom: string;
  identiques: string[];
  canEdit: boolean;
  canDelete: boolean;
  produits: ProduitCapacite[];
}) {
  const [etat, action, enCours] = useActionState(updateCapacitesProduitsAction, { ok: true, message: "" });
  // Seulement les cases touchees : les autres affichent la valeur enregistree
  const [saisies, setSaisies] = useState<Record<number, string>>({});
  const [parContenance, setParContenance] = useState<Record<string, string>>({});
  const [recherche, setRecherche] = useState("");
  const [seulementVides, setSeulementVides] = useState(false);
  const [, demarrer] = useTransition();

  // "OK" d'une ligne : enregistre seulement ce produit
  function enregistrer(produit: ProduitCapacite) {
    const formData = new FormData();
    formData.set("machine_id", String(machineId));
    formData.set("changements", JSON.stringify([{ id: produit.id, capacite: valeur(produit) }]));
    demarrer(() => action(formData));
  }

  const valeur = (produit: ProduitCapacite) => saisies[produit.id] ?? texte(produit.capacite);
  const modifie = (produit: ProduitCapacite) =>
    saisies[produit.id] !== undefined && !Object.is(lireCapacite(saisies[produit.id]), produit.capacite);
  const changements = produits.filter(modifie).map((produit) => ({ id: produit.id, capacite: saisies[produit.id] }));
  // OK aussi quand la capacite enregistree n'est pas encore la cadence de l'article
  const aValider = (produit: ProduitCapacite) =>
    modifie(produit) || (avecCadence && produit.capacite !== null && Number(produit.cadence) !== produit.capacite);

  const contenances = [...new Set(produits.map((produit) => produit.contenance).filter((c): c is number => !!c && c > 0))].sort(
    (a, b) => a - b
  );
  const mot = recherche.trim().toLowerCase();
  const visibles = produits.filter(
    (produit) => (!mot || produit.nom.toLowerCase().includes(mot)) && (!seulementVides || produit.capacite === null)
  );
  const sansCapacite = produits.filter((produit) => produit.capacite === null).length;

  function cartonsEn8h(produit: ProduitCapacite): string {
    const capacite = lireCapacite(valeur(produit));
    if (!capacite || !produit.piecesParCarton) return "-";
    return format(Math.floor((capacite * HEURES_PAR_JOUR * 60) / produit.piecesParCarton + 1e-9));
  }

  function remplir(contenance: number) {
    const saisie = parContenance[String(contenance)] ?? "";
    if (!saisie.trim()) return;
    setSaisies((courant) => {
      const suivant = { ...courant };
      for (const produit of produits) if (produit.contenance === contenance) suivant[produit.id] = saisie;
      return suivant;
    });
  }

  return (
    <section className="rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
      <div className="space-y-3 px-5 pt-4">
        <p className="text-sm font-semibold text-sky-700">
          Capacite des produits ({produits.length} produit{produits.length > 1 ? "s" : ""}, {sansCapacite} sans capacite)
        </p>
        <p className="text-sm text-slate-600">
          Capacite en <strong>pieces par minute</strong>{avecCadence ? " : c'est la cadence de l'article" : ""}. {canEdit ? "Ecris la valeur puis clique sur « OK » (ou « Valider les capacites » pour plusieurs)." : null}
          {identiques.length > 0 ? ` Les memes valeurs vont aussi sur : ${identiques.join(", ")}.` : null}
        </p>

        {canEdit && contenances.length > 0 ? (
          <details className="rounded-2xl border border-slate-200 px-4 py-3">
            <summary className="cursor-pointer text-sm font-semibold text-slate-800">
              Remplir par contenance (la meme valeur pour tous les produits d&apos;une contenance)
            </summary>
            <div className="mt-3 flex flex-wrap gap-3">
              {contenances.map((contenance) => (
                <label key={contenance} className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                  <span className="whitespace-nowrap">
                    {libelleContenance(contenance)} ({produits.filter((p) => p.contenance === contenance).length})
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={parContenance[String(contenance)] ?? ""}
                    onChange={(event) => {
                      const saisie = event.target.value;
                      setParContenance((courant) => ({ ...courant, [String(contenance)]: saisie }));
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      remplir(contenance);
                    }}
                    aria-label={`Capacite pour les produits de ${libelleContenance(contenance)}`}
                    className="w-16 rounded border border-slate-200 px-1.5 py-1 text-sm font-normal text-slate-700"
                  />
                  <button
                    type="button"
                    onClick={() => remplir(contenance)}
                    className="rounded bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200"
                  >
                    Remplir
                  </button>
                </label>
              ))}
            </div>
            <p className="mt-2 text-xs text-slate-500">Rien n&apos;est enregistre tant que tu n&apos;as pas clique sur « Valider les capacites ».</p>
          </details>
        ) : null}

        <div className="flex flex-wrap items-center gap-4">
          <input
            type="search"
            value={recherche}
            onChange={(event) => setRecherche(event.target.value)}
            placeholder="Chercher un produit"
            aria-label="Chercher un produit"
            className="w-64 max-w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
          />
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={seulementVides} onChange={(event) => setSeulementVides(event.target.checked)} className="h-4 w-4" />
            Seulement sans capacite
          </label>
        </div>
      </div>

      <div className="mt-3 overflow-x-auto">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="px-5 py-3 font-semibold">Produit</th>
              <th className="px-3 py-3 font-semibold">Contenance</th>
              <th className="px-3 py-3 font-semibold">Pieces / carton</th>
              <th className="px-3 py-3 font-semibold">Cadence article</th>
              <th className="px-3 py-3 font-semibold">Capacite (pieces/min)</th>
              <th className="px-3 py-3 font-semibold">En {HEURES_PAR_JOUR} h (cartons)</th>
              {canDelete ? <th className="px-3 py-3 font-semibold">Action</th> : null}
            </tr>
          </thead>
          <tbody>
            {visibles.map((produit) => (
              <tr key={produit.id} className="border-t border-slate-100">
                <td className="px-5 py-2 font-semibold text-slate-900">{produit.nom}</td>
                <td className="whitespace-nowrap px-3 py-2 text-slate-600">{libelleContenance(produit.contenance)}</td>
                <td className="px-3 py-2 text-slate-600">{produit.piecesParCarton ? format(produit.piecesParCarton) : "-"}</td>
                <td className="px-3 py-2 text-slate-600">{produit.cadence ? format(produit.cadence) : "-"}</td>
                <td className="px-3 py-2 text-slate-600">
                  {canEdit ? (
                    <span className="flex items-center gap-2">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={valeur(produit)}
                      onChange={(event) => {
                        const saisie = event.target.value;
                        setSaisies((courant) => ({ ...courant, [produit.id]: saisie }));
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== "Enter") return;
                        event.preventDefault();
                        if (aValider(produit)) enregistrer(produit);
                      }}
                      aria-label={`Capacite de ${produit.nom} sur ${machineNom}`}
                      className={`w-24 rounded border px-2 py-1 text-sm text-slate-800 focus:border-sky-400 focus:outline-none ${
                        modifie(produit) ? "border-amber-400 bg-amber-50" : "border-slate-200"
                      }`}
                    />
                    {aValider(produit) ? (
                      <button
                        type="button"
                        disabled={enCours}
                        onClick={() => enregistrer(produit)}
                        title={avecCadence ? "Enregistrer, aussi dans la cadence de l'article" : "Enregistrer"}
                        className="rounded bg-sky-700 px-3 py-1 text-xs font-semibold text-white disabled:opacity-50"
                      >
                        OK
                      </button>
                    ) : null}
                    </span>
                  ) : (
                    texte(produit.capacite) || "-"
                  )}
                </td>
                <td className="px-3 py-2 text-slate-600">{cartonsEn8h(produit)}</td>
                {canDelete ? (
                  <td className="px-3 py-2">
                    <form action={deleteMachineProduitAction}>
                      <input type="hidden" name="id" value={produit.id} />
                      <input type="hidden" name="machine_id" value={machineId} />
                      <DeleteIconButton
                        label={`Retirer ${produit.nom}`}
                        confirmMessage={
                          identiques.length > 0
                            ? `Retirer ${produit.nom} de ${machineNom} ET de ses machines identiques (${identiques.join(", ")}) ? Cette action est definitive.`
                            : undefined
                        }
                      />
                    </form>
                  </td>
                ) : null}
              </tr>
            ))}
            {visibles.length === 0 ? (
              <tr>
                <td colSpan={canDelete ? 7 : 6} className="px-5 py-6 text-slate-500">
                  Aucun produit ne correspond.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {canEdit ? (
        <div className="sticky bottom-0 rounded-b-[1.75rem] border-t border-slate-100 bg-white px-5 py-3">
          <form action={action} className="flex flex-wrap items-center gap-3">
            <input type="hidden" name="machine_id" value={machineId} />
            <input type="hidden" name="changements" value={JSON.stringify(changements)} />
            <button
              type="submit"
              disabled={enCours || changements.length === 0}
              className="rounded-2xl bg-slate-950 px-6 py-3 text-sm font-semibold text-white disabled:opacity-40"
            >
              {enCours ? "Enregistrement..." : "Valider les capacites"}
            </button>
            <span className="text-sm text-slate-600">
              {changements.length} modification{changements.length > 1 ? "s" : ""} a valider
            </span>
            {changements.length > 0 ? (
              <button type="button" onClick={() => setSaisies({})} className="text-sm font-semibold text-slate-500 underline">
                Annuler
              </button>
            ) : null}
            {etat.message ? (
              <span className={`text-sm font-semibold ${etat.ok ? "text-emerald-700" : "text-red-700"}`}>{etat.message}</span>
            ) : null}
          </form>
        </div>
      ) : null}
    </section>
  );
}
