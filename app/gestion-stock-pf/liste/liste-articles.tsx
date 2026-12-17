"use client";

import { useState, useTransition } from "react";
import { matchesArticleSearch } from "@/lib/article-search";
import { enregistrerContenanceAction } from "./actions";

const LIGNES_AFFICHEES = 150;

export type LigneListe = {
  id: number;
  nom: string;
  type: string;
  marque: string;
  gamme: string;
  contenance: number | null;
  // Vue "Ecart de contenance" seulement (grammes)
  ecart?: {
    moyenne: number;
    ecart: number;
    nb: number;
    min: number;
    max: number;
    ecartees: number[];
    derniere: string | null;
  };
};

export type Vue = "tous" | "sans" | "ecarts";

const nombre = (valeur: number) => valeur.toLocaleString("fr-FR", { maximumFractionDigits: 3 });
const grammes = (valeur: number) => valeur.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
const jour = (iso: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "-");

const ENTETE = "sticky top-0 z-10 bg-slate-50 px-4 py-3 font-semibold";
const CASE = "border-t border-slate-100 px-4 py-3 text-slate-600";

function SaisieContenance({ articleId, nom }: { articleId: number; nom: string }) {
  const [saisie, setSaisie] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, lancer] = useTransition();

  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        lancer(async () => {
          const retour = await enregistrerContenanceAction(articleId, saisie);
          setErreur(retour.erreur);
        });
      }}
    >
      <input
        value={saisie}
        onChange={(event) => setSaisie(event.target.value)}
        inputMode="decimal"
        aria-label={`Contenance de ${nom}`}
        placeholder="ex : 0,2"
        className="w-28 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-amber-500"
      />
      <button
        type="submit"
        disabled={enCours || !saisie.trim()}
        className="rounded-full bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-40"
      >
        {enCours ? "..." : "Enregistrer"}
      </button>
      {erreur ? <span className="text-xs font-semibold text-red-700">{erreur}</span> : null}
    </form>
  );
}

export function ListeArticles({ lignes, vue, peutModifier }: { lignes: LigneListe[]; vue: Vue; peutModifier: boolean }) {
  const [recherche, setRecherche] = useState("");
  const [type, setType] = useState("");
  const [toutVoir, setToutVoir] = useState(false);

  const types = [...new Set(lignes.map((l) => l.type).filter(Boolean))].sort((a, b) => a.localeCompare(b, "fr"));
  const filtrees = lignes.filter((l) => (!type || l.type === type) && matchesArticleSearch(l.nom, recherche));
  const visibles = toutVoir ? filtrees : filtrees.slice(0, LIGNES_AFFICHEES);

  return (
    <section className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4">
        <input
          value={recherche}
          onChange={(event) => setRecherche(event.target.value)}
          placeholder="Rechercher un article..."
          className="min-w-0 basis-full rounded-2xl sm:min-w-64 sm:flex-1 sm:basis-0 border border-slate-200 px-4 py-3 text-sm outline-none focus:border-emerald-500"
        />
        <select
          value={type}
          onChange={(event) => setType(event.target.value)}
          aria-label="Type d'article"
          className="rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
        >
          <option value="">Tous les types</option>
          {types.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <p className="text-sm font-semibold text-slate-500">
          {filtrees.length} article{filtrees.length > 1 ? "s" : ""}
        </p>
      </div>

      {filtrees.length === 0 ? (
        <p className="px-6 py-8 text-sm text-slate-500">Aucun article à afficher.</p>
      ) : (
        <div className="max-h-[72vh] overflow-auto">
          <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
            <thead className="text-slate-950">
              <tr>
                <th className={ENTETE}>Article</th>
                <th className={ENTETE}>Type</th>
                {vue === "tous" ? <th className={ENTETE}>Marque</th> : null}
                {vue !== "ecarts" ? <th className={ENTETE}>Gamme</th> : null}
                {vue === "tous" ? <th className={ENTETE}>Contenance (L ou kg)</th> : null}
                {vue === "sans" ? <th className={ENTETE}>Contenance (L ou kg)</th> : null}
                {vue === "ecarts" ? (
                  <>
                    <th className={ENTETE}>Contenance écrite (g)</th>
                    <th className={ENTETE}>Moyenne saisie (g)</th>
                    <th className={ENTETE}>Écart (g)</th>
                    <th className={ENTETE}>Nb saisies</th>
                    <th className={ENTETE}>Plus petit – plus grand (g)</th>
                    <th className={ENTETE}>Dernière saisie</th>
                  </>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {visibles.map((ligne) => (
                <tr key={ligne.id}>
                  <td className={`${CASE} font-medium !text-slate-900`}>{ligne.nom}</td>
                  <td className={CASE}>{ligne.type || "-"}</td>
                  {vue === "tous" ? <td className={CASE}>{ligne.marque || "-"}</td> : null}
                  {vue !== "ecarts" ? <td className={CASE}>{ligne.gamme || "-"}</td> : null}
                  {vue === "tous" ? (
                    <td className={CASE}>
                      {ligne.contenance ? (
                        <span className="font-semibold text-slate-900">{nombre(ligne.contenance)}</span>
                      ) : (
                        <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">Sans contenance</span>
                      )}
                    </td>
                  ) : null}
                  {vue === "sans" ? (
                    <td className={CASE}>
                      {peutModifier ? <SaisieContenance articleId={ligne.id} nom={ligne.nom} /> : "-"}
                    </td>
                  ) : null}
                  {vue === "ecarts" && ligne.ecart ? (
                    <>
                      <td className={CASE}>{grammes((ligne.contenance ?? 0) * 1000)}</td>
                      <td className={`${CASE} font-semibold !text-slate-900`}>{grammes(ligne.ecart.moyenne)}</td>
                      <td className={`${CASE} font-bold ${ligne.ecart.ecart < 0 ? "!text-red-700" : "!text-amber-700"}`}>
                        {ligne.ecart.ecart > 0 ? "+" : ""}
                        {grammes(ligne.ecart.ecart)}
                      </td>
                      <td className={CASE}>
                        {ligne.ecart.nb}
                        {ligne.ecart.ecartees.length > 0 ? (
                          <span className="block text-xs text-red-700">
                            Pas comptées (erreur de frappe) : {ligne.ecart.ecartees.map(grammes).join(" ; ")}
                          </span>
                        ) : null}
                      </td>
                      <td className={CASE}>
                        {grammes(ligne.ecart.min)} – {grammes(ligne.ecart.max)}
                      </td>
                      <td className={CASE}>{jour(ligne.ecart.derniere)}</td>
                    </>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {filtrees.length > visibles.length ? (
        <div className="border-t border-slate-100 px-6 py-4">
          <button
            type="button"
            onClick={() => setToutVoir(true)}
            className="rounded-full bg-slate-900 px-5 py-2 text-sm font-semibold text-white transition hover:bg-slate-800"
          >
            Voir tout ({filtrees.length})
          </button>
        </div>
      ) : null}
    </section>
  );
}
