"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { chercherPages, type PageRecherche } from "@/lib/recherche-texte";

// La case "Que cherches-tu ?" de l'Accueil : on ecrit un mot, elle propose les pages ; Entree ouvre la premiere
export function RechercheAccueil({ pages }: { pages: PageRecherche[] }) {
  const router = useRouter();
  const [requete, setRequete] = useState("");
  const [actif, setActif] = useState(0);
  const champ = useRef<HTMLInputElement>(null);
  const resultats = useMemo(() => chercherPages(pages, requete), [pages, requete]);

  // Sur ordinateur, on peut ecrire tout de suite ; sur telephone on n'ouvre pas le clavier tout seul
  useEffect(() => {
    if (window.matchMedia("(pointer: fine)").matches) champ.current?.focus();
  }, []);

  function toucheEnfoncee(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" && resultats.length > 0) {
      event.preventDefault();
      setActif((actif + 1) % resultats.length);
    } else if (event.key === "ArrowUp" && resultats.length > 0) {
      event.preventDefault();
      setActif((actif - 1 + resultats.length) % resultats.length);
    } else if (event.key === "Enter" && resultats[actif]) {
      event.preventDefault();
      router.push(resultats[actif].href);
    } else if (event.key === "Escape") {
      setRequete("");
    }
  }

  return (
    <div className="mt-5 max-w-3xl">
      <input
        ref={champ}
        type="search"
        value={requete}
        onChange={(event) => {
          setRequete(event.target.value);
          setActif(0);
        }}
        onKeyDown={toucheEnfoncee}
        aria-label="Chercher une page de l'ERP"
        placeholder="Que cherches-tu ? Écris un mot : commande, stock MP, liste clients, rapport..."
        autoComplete="off"
        className="w-full rounded-2xl border border-slate-300 bg-white px-5 py-4 text-base text-slate-900 shadow-sm outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-200"
      />

      {requete.trim() ? (
        resultats.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">Rien trouvé pour « {requete.trim()} ». Essaie un autre mot.</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            {resultats.map((page, index) => (
              <li key={page.href}>
                <Link
                  href={page.href}
                  onMouseEnter={() => setActif(index)}
                  aria-current={index === actif ? "true" : undefined}
                  className={`flex items-center justify-between gap-3 px-5 py-3 text-base transition ${
                    index === actif ? "bg-amber-50" : "bg-white"
                  }`}
                >
                  <span className="font-semibold text-slate-900">{page.titre}</span>
                  <span className="shrink-0 rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">{page.module}</span>
                </Link>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </div>
  );
}
