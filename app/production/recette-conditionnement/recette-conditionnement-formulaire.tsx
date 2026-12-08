"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ProduitPickerField } from "@/app/production/suivi-production/produit-picker-field";
import { round } from "@/lib/arrondi";

type PfOption = {
  id: number;
  label: string;
  contenance: number | null;
  piecePartCarton: number | null;
  dispenseurPcsCarton: number | null;
};
type MpOption = { id: number; label: string };

type AutoKind = "vrac" | "piece" | "carton" | "dispenseur" | null;

type Ligne = {
  key: number;
  // Positif = article MP (articles_matiere_premiere). Negatif = vrac
  // (articles.id inverse) - les deux id-space sont distincts, le signe les
  // distingue sans avoir a dupliquer le composant de choix.
  articleId: number | null;
  quantite: string;
  quantiteAuto: boolean;
  autoKind: AutoKind;
};

function ligneVide(key: number): Ligne {
  return { key, articleId: null, quantite: "", quantiteAuto: false, autoKind: null };
}

// Tous les articles MP de la formule se calculent automatiquement par
// rapport au nombre de cartons du lot : par defaut a raison de 1 par piece
// (sleeve, capsule, etiquette, pot/flacon...), "display" = le dispenseur
// (qt = dispenseur_pcs_carton de l'article PF), "carton" = la boite qui
// suit directement le nb de cartons. Toujours modifiable a la main ensuite.
function classifyAuto(label: string): AutoKind {
  const upper = label.toUpperCase();
  if (upper.includes("DISPLAY")) return "dispenseur";
  if (upper.includes("CARTON")) return "carton";
  return "piece";
}

// Formulaire complet d'une recette Conditionnement : produit fini, nombre de
// cartons du lot, puis UNE SEULE liste "Articles MP de la formule" qui
// regroupe les vrais articles MP et le vrac (nature=vrac) - le vrac se
// choisit dans la meme liste que les MP (id negatif = vrac, cote client
// seulement) et sa quantite se calcule automatiquement (nb cartons x piece
// par carton x contenance de l'article PF choisi), tout en restant
// modifiable a la main. Les articles "sleeve"/"carton" (embalage) se
// calculent aussi automatiquement (nb cartons x piece par carton, ou nb
// cartons directement pour "carton"). Les autres MP restent a quantite
// manuelle. Pas de %.
export function RecetteConditionnementFormulaire({
  pfArticles,
  vracArticles,
  mpArticles,
}: {
  pfArticles: PfOption[];
  vracArticles: { id: number; label: string }[];
  mpArticles: MpOption[];
}) {
  const [pfArticleId, setPfArticleId] = useState<number | null>(null);
  const [nbCarton, setNbCarton] = useState("");
  const [lignes, setLignes] = useState<Ligne[]>([ligneVide(0)]);
  const nextKey = useRef(1);

  const pfSelectionne = useMemo(() => pfArticles.find((article) => article.id === pfArticleId) ?? null, [
    pfArticleId,
    pfArticles,
  ]);

  const mpById = useMemo(() => new Map(mpArticles.map((article) => [article.id, article])), [mpArticles]);

  const combinedOptions = useMemo(
    () => [
      ...mpArticles.map((article) => ({ id: article.id, label: article.label })),
      ...vracArticles.map((article) => ({ id: -article.id, label: `${article.label} (vrac)` })),
    ],
    [mpArticles, vracArticles]
  );

  function computeAutoQuantite(kind: AutoKind) {
    if (!kind) return null;
    // "Nombre de cartons du lot" pas encore rempli -> calcule quand meme
    // pour 1 carton, pour donner tout de suite une valeur utile (ex: le
    // dispenseur prend directement dispenseur_pcs_carton). Se remet a
    // l'echelle automatiquement des que le nombre de cartons est saisi.
    const carton = Number(nbCarton) || 1;
    if (kind === "carton") return round(carton, 3);
    if (kind === "dispenseur") {
      if (!pfSelectionne?.dispenseurPcsCarton) return null;
      return round(carton * pfSelectionne.dispenseurPcsCarton, 3);
    }
    if (!pfSelectionne || !pfSelectionne.piecePartCarton) return null;
    if (kind === "piece") return round(carton * pfSelectionne.piecePartCarton, 3);
    if (!pfSelectionne.contenance) return null;
    return round(carton * pfSelectionne.piecePartCarton * pfSelectionne.contenance, 3);
  }

  // Les lignes auto (vrac, sleeve, carton) suivent le nombre de cartons / la
  // contenance-piece de l'article PF tant que l'utilisateur n'a pas modifie
  // la quantite a la main (quantiteAuto passe alors a false pour la ligne).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- les quantites automatiques suivent le nombre de cartons et l'article
    setLignes((current) =>
      current.map((ligne) => {
        if (!ligne.autoKind || !ligne.quantiteAuto) return ligne;
        const computed = computeAutoQuantite(ligne.autoKind);
        return computed !== null ? { ...ligne, quantite: String(computed) } : ligne;
      })
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nbCarton, pfSelectionne]);

  function updateQuantite(key: number, rawQuantite: string) {
    setLignes((current) =>
      current.map((ligne) => (ligne.key === key ? { ...ligne, quantite: rawQuantite, quantiteAuto: false } : ligne))
    );
  }

  function updateArticleId(key: number, articleId: number | null) {
    setLignes((current) =>
      current.map((ligne) => {
        if (ligne.key !== key) return ligne;
        if (articleId === null) {
          return { ...ligne, articleId: null, quantiteAuto: false, autoKind: null };
        }
        if (articleId < 0) {
          const computed = computeAutoQuantite("vrac");
          return {
            ...ligne,
            articleId,
            quantiteAuto: true,
            autoKind: "vrac",
            quantite: computed !== null ? String(computed) : ligne.quantite,
          };
        }
        const kind = classifyAuto(mpById.get(articleId)?.label ?? "");
        if (kind) {
          const computed = computeAutoQuantite(kind);
          return {
            ...ligne,
            articleId,
            quantiteAuto: true,
            autoKind: kind,
            quantite: computed !== null ? String(computed) : ligne.quantite,
          };
        }
        return { ...ligne, articleId, quantiteAuto: false, autoKind: null };
      })
    );
  }

  return (
    <div className="grid gap-6">
      <div className="rounded-2xl border border-slate-200 p-5">
        <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-slate-500">
          Produit fini
        </h2>
        <ProduitPickerField
          articles={pfArticles}
          hiddenName="article_pf_id"
          textName="pf_produit"
          onSelect={setPfArticleId}
        />
      </div>

      <div className="rounded-2xl border border-slate-200 p-5">
        <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-slate-500">
          Quantite du lot
        </h2>
        <label className="grid max-w-xs gap-1 text-xs font-semibold text-slate-500">
          Nombre de cartons du lot
          <input
            type="number"
            step="0.001"
            min="0"
            name="quantite_recette_base"
            value={nbCarton}
            onChange={(event) => setNbCarton(event.target.value)}
            placeholder="Ex: 500"
            className="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-normal text-slate-900 outline-none"
          />
        </label>
        {pfSelectionne && (!pfSelectionne.contenance || !pfSelectionne.piecePartCarton) ? (
          <p className="mt-3 text-xs text-amber-700">
            Contenance / piece par carton pas renseignes sur cet article - le calcul automatique du
            vrac et des sleeves ne pourra pas se faire.
          </p>
        ) : null}
      </div>

      <div className="rounded-2xl border border-slate-200 p-5">
        <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-slate-500">
          Articles MP de la formule
        </h2>
        <div className="grid gap-3">
          {lignes.map((ligne) => {
            const estVrac = ligne.articleId !== null && ligne.articleId < 0;
            const optionsDisponibles = combinedOptions.filter(
              (option) =>
                option.id === ligne.articleId ||
                !lignes.some((autre) => autre.key !== ligne.key && autre.articleId === option.id)
            );
            return (
              <div key={ligne.key} className="grid gap-1 sm:grid-cols-[1fr_auto_auto] sm:items-start">
                <div>
                  <ProduitPickerField
                    articles={optionsDisponibles}
                    hiddenName={`_ignore_produit_${ligne.key}`}
                    textName="mp_produit"
                    onSelect={(articleId) => updateArticleId(ligne.key, articleId)}
                  />
                  {estVrac ? (
                    <input type="hidden" name="vrac_article_id" value={-ligne.articleId!} />
                  ) : (
                    <input type="hidden" name="mp_article_id" value={ligne.articleId ?? ""} />
                  )}
                </div>
                <input
                  type="number"
                  step="0.001"
                  min="0"
                  name={estVrac ? "vrac_quantite" : "quantite_ligne"}
                  value={ligne.quantite}
                  onChange={(event) => updateQuantite(ligne.key, event.target.value)}
                  placeholder="Quantite"
                  required
                  className="w-32 rounded-2xl border border-slate-200 px-4 py-3 text-sm outline-none"
                />
                <button
                  type="button"
                  onClick={() => setLignes((current) => current.filter((item) => item.key !== ligne.key))}
                  disabled={lignes.length <= 1}
                  className="rounded-2xl border border-red-200 px-4 py-3 text-sm font-semibold text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Retirer
                </button>
              </div>
            );
          })}
        </div>

        <div className="mt-3">
          <button
            type="button"
            onClick={() => {
              setLignes((current) => [...current, ligneVide(nextKey.current)]);
              nextKey.current += 1;
            }}
            className="rounded-2xl border border-slate-200 px-5 py-3 text-sm font-semibold text-slate-700 transition hover:border-slate-400"
          >
            + Ajouter une ligne
          </button>
        </div>
      </div>
    </div>
  );
}
