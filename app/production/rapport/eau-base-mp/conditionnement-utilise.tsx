import Link from "next/link";
import type { PoidsPrix } from "@/lib/conditionnement-poids-prix";
import type { ConditionnementUtilise } from "@/lib/conditionnement-utilise";
import { TableauConditionnement } from "./tableau-conditionnement";
import { formaterEntier } from "@/lib/formats";

// Partie "Articles de conditionnement utilises" du rapport : un total par type, sans le detail des articles.

const CADRE = "rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]";

export function SectionConditionnementUtilise({
  donnees,
  erreur,
  nomFichier,
  poidsPrix,
  erreurPoidsPrix,
  voirPrix,
  peutModifier,
  livraison = false,
}: {
  // Bouton Livraison : les cartons sont ceux livres aux clients, pas ceux fabriques
  livraison?: boolean;
  donnees: ConditionnementUtilise | null;
  erreur: string | null;
  nomFichier: string;
  // Poids et prix d'une piece deja enregistres (prix vides quand l'utilisateur n'a pas le droit de les voir)
  poidsPrix: PoidsPrix;
  erreurPoidsPrix: string | null;
  voirPrix: boolean;
  peutModifier: boolean;
}) {
  if (!donnees) {
    return (
      <section id="conditionnement" className="rounded-[1.75rem] border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-800">
        Les articles de conditionnement utilises n&apos;ont pas pu etre calcules ({erreur}). Recharge la page.
      </section>
    );
  }

  const cartonsSansFormule = donnees.sansFormule.reduce((somme, p) => somme + p.cartons, 0);
  const enTrop = donnees.formulesAVerifier.reduce((somme, f) => somme + f.enTrop, 0);

  return (
    <section id="conditionnement" className="space-y-4">
      <div className={`${CADRE} flex flex-wrap items-center justify-between gap-4 p-5`}>
        <div>
          <h2 className="text-2xl font-black tracking-tight text-slate-900">Articles de conditionnement utilisés</h2>
          <p className="mt-1 text-sm text-slate-600">
            {livraison ? "Cartons livrés aux clients" : "Cartons fabriqués au Conditionnement"} sur la période x la formule (Recette Conditionnement)
            de chaque produit. Sans les déchets.
          </p>
        </div>
        <div className="flex flex-wrap gap-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">{livraison ? "Cartons livrés" : "Cartons fabriqués"}</p>
            <p className="text-2xl font-black tabular-nums text-slate-900">{formaterEntier(donnees.cartons)}</p>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">Pièces (cartons x pièces)</p>
            <p className="text-2xl font-black tabular-nums text-slate-900">{formaterEntier(donnees.pieces)}</p>
            {donnees.cartonsSansPieces > 0 ? (
              <p className="text-xs text-orange-700">sans {formaterEntier(donnees.cartonsSansPieces)} cartons (pièces par carton vides)</p>
            ) : null}
          </div>
        </div>
      </div>

      {donnees.formulesAVerifier.length > 0 ? (
        <div className="rounded-[1.75rem] border border-orange-200 bg-orange-50 px-5 py-4 text-sm text-orange-900">
          <p>
            <span className="font-semibold">
              {donnees.formulesAVerifier.length} formule{donnees.formulesAVerifier.length > 1 ? "s" : ""} à vérifier : le total « Dispenseur »
              compte environ {formaterEntier(enTrop)} dispenseurs en trop.
            </span>{" "}
            Un dispenseur contient 12 pièces, mais la formule en met un par pièce. Corrige la Recette Conditionnement : le total se recalcule
            tout seul.
          </p>
          <ul className="mt-2 space-y-0.5">
            {donnees.formulesAVerifier.map((f, rang) => (
              <li key={`${f.articleId}-${rang}`}>
                <Link href={`/production/recette-conditionnement/${f.articleId}`} className="font-semibold underline">
                  {f.produit}
                </Link>{" "}
                : {f.parCarton.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} par carton au lieu de{" "}
                {f.attendu.toLocaleString("fr-FR", { maximumFractionDigits: 2 })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {donnees.sansFormule.length > 0 ? (
        <details className="rounded-[1.75rem] border border-orange-200 bg-orange-50 px-5 py-4 text-sm text-orange-900">
          <summary className="cursor-pointer font-semibold">
            {formaterEntier(cartonsSansFormule)} cartons sans formule : leurs articles de conditionnement ne sont pas comptés (
            {donnees.sansFormule.length} produit{donnees.sansFormule.length > 1 ? "s" : ""})
          </summary>
          <ul className="mt-2 space-y-0.5">
            {donnees.sansFormule.map((p) => (
              <li key={p.nom}>
                {p.nom} : {formaterEntier(p.cartons)} cartons
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {erreurPoidsPrix ? (
        <div className="rounded-[1.75rem] border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-800">
          Les poids et les prix enregistrés n&apos;ont pas pu être lus ({erreurPoidsPrix}). Recharge la page avant de les modifier.
        </div>
      ) : null}

      <div className={`${CADRE} overflow-hidden`}>
        {donnees.lignes.length === 0 ? (
          <p className="px-5 py-6 text-center text-sm text-slate-500">Aucun carton avec une formule sur cette période.</p>
        ) : (
          <TableauConditionnement
            lignes={donnees.lignes}
            total={donnees.total}
            enregistres={poidsPrix}
            voirPrix={voirPrix}
            peutModifier={peutModifier && !erreurPoidsPrix}
            nomFichier={nomFichier}
          />
        )}
      </div>
    </section>
  );
}
