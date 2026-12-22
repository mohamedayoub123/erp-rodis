"use client";

// Case "Chercher un produit" du Tableau de commandes (tableau d'une famille et "Article manquant") : les lignes se filtrent
// pendant la frappe, sans touche Entree ni rechargement - tout est deja dans la page, rien n'est relu en base. Meme regle que
// les autres recherches d'articles de l'ERP : chaque mot tape doit commencer un mot du nom.

import { createContext, useContext, useState } from "react";
import { matchesArticleSearch } from "@/lib/article-search";

// En plus : un mot colle a un signe se trouve aussi seul (la 2e partie d'un mot a trait d'union, ou apres une apostrophe).
export function produitCorrespond(produit: string, texte: string) {
  return matchesArticleSearch(`${produit} ${produit.replace(/['’()/+.&,_-]+/g, " ")}`, texte);
}

const FiltreProduit = createContext<{ texte: string; setTexte: (texte: string) => void }>({ texte: "", setTexte: () => {} });

export function FiltreProduitProvider({ children }: { children: React.ReactNode }) {
  const [texte, setTexte] = useState("");
  return <FiltreProduit.Provider value={{ texte, setTexte }}>{children}</FiltreProduit.Provider>;
}

export function useProduitVisible() {
  const { texte } = useContext(FiltreProduit);
  return (produit: string) => produitCorrespond(produit, texte);
}

export function ChampFiltreProduit({ produits }: { produits: string[] }) {
  const { texte, setTexte } = useContext(FiltreProduit);
  const visible = useProduitVisible();
  const trouves = texte.trim() ? produits.filter(visible).length : produits.length;

  return (
    <div className="flex flex-wrap items-center gap-3">
      <label className="flex flex-wrap items-center gap-2 text-[16px] font-medium text-slate-800">
        Chercher un produit
        <input
          type="text"
          value={texte}
          onChange={(event) => setTexte(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setTexte("");
          }}
          placeholder="Ecris le nom du produit..."
          autoComplete="off"
          className="w-80 max-w-full rounded-full border border-slate-300 bg-white px-4 py-2 text-[16px] font-medium text-slate-900 outline-none focus:border-slate-950"
        />
      </label>
      {texte.trim() ? (
        <>
          <span role="status" className={`text-[16px] font-medium ${trouves === 0 ? "text-red-700" : "text-slate-600"}`}>
            {trouves === 0 ? "Aucun produit ne correspond" : `${trouves} produit${trouves > 1 ? "s" : ""} sur ${produits.length}`}
          </span>
          <button
            type="button"
            onClick={() => setTexte("")}
            className="rounded-full border border-slate-300 bg-white px-4 py-2 text-[16px] font-medium text-slate-700 hover:border-slate-500"
          >
            Effacer
          </button>
        </>
      ) : null}
    </div>
  );
}

// Bandeau (sous-gamme ou famille) : cache quand aucun des produits qui sont dessous ne correspond.
export function BanniereProduits({ produits, children }: { produits: string[]; children: React.ReactNode }) {
  const visible = useProduitVisible();
  return <tr hidden={!produits.some(visible)}>{children}</tr>;
}
