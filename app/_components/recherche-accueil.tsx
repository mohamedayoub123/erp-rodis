"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { chercherPages, type PageRecherche } from "@/lib/recherche-texte";
import { poserQuestionErpAction } from "@/app/assistant-erp/actions";

type Assistant =
  | { question: string; etat: "attente" }
  | { question: string; etat: "reponse"; texte: string; pages: string[] }
  | { question: string; etat: "erreur"; message: string };

// La case "Que cherches-tu ?" de l'Accueil : on ecrit un mot, elle propose les pages ; Entree ouvre la premiere.
// Quand on ecrit une vraie question, l'assistant la lit dans le stock et les commandes (droits de l'utilisateur) et repond.
export function RechercheAccueil({ pages, assistantDisponible = false }: { pages: PageRecherche[]; assistantDisponible?: boolean }) {
  const router = useRouter();
  const [requete, setRequete] = useState("");
  const [actif, setActif] = useState(0);
  const [assistant, setAssistant] = useState<Assistant | null>(null);
  const champ = useRef<HTMLInputElement>(null);
  const resultats = useMemo(() => chercherPages(pages, requete), [pages, requete]);

  const question = requete.trim();
  const peutPoser = assistantDisponible && question.length >= 5 && assistant?.etat !== "attente";
  // L'assistant ne repond qu'a la question ecrite : si on la change, l'ancienne reponse disparait
  const reponseAffichee = assistant && assistant.question === question ? assistant : null;

  // Sur ordinateur, on peut ecrire tout de suite ; sur telephone on n'ouvre pas le clavier tout seul
  useEffect(() => {
    if (window.matchMedia("(pointer: fine)").matches) champ.current?.focus();
  }, []);

  async function poser() {
    if (!peutPoser) return;
    setAssistant({ question, etat: "attente" });
    try {
      const reponse = await poserQuestionErpAction(question);
      setAssistant(reponse.ok ? { question, etat: "reponse", texte: reponse.reponse, pages: reponse.pages } : { question, etat: "erreur", message: reponse.message });
    } catch {
      setAssistant({ question, etat: "erreur", message: "La réponse a pris trop de temps ou la connexion a coupé. Réessaie avec une question plus précise." });
    }
  }

  function toucheEnfoncee(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" && resultats.length > 0) {
      event.preventDefault();
      setActif((actif + 1) % resultats.length);
    } else if (event.key === "ArrowUp" && resultats.length > 0) {
      event.preventDefault();
      setActif((actif - 1 + resultats.length) % resultats.length);
    } else if (event.key === "Enter" && (event.ctrlKey || event.shiftKey)) {
      event.preventDefault();
      void poser();
    } else if (event.key === "Enter" && resultats[actif]) {
      event.preventDefault();
      router.push(resultats[actif].href);
    } else if (event.key === "Enter" && question.split(/\s+/).length >= 3) {
      // Aucune page ne correspond mais c'est une phrase : c'est une question
      event.preventDefault();
      void poser();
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
        aria-label="Chercher une page de l'ERP ou poser une question"
        placeholder={
          assistantDisponible
            ? "Que cherches-tu ? Un mot (commande, stock MP, rapport...) ou ta question : y a-t-il un import sur l'étiquette..."
            : "Que cherches-tu ? Écris un mot : commande, stock MP, liste clients, rapport..."
        }
        autoComplete="off"
        className="w-full rounded-2xl border border-slate-300 bg-white px-5 py-4 text-base text-slate-900 shadow-sm outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-200"
      />

      {question ? (
        resultats.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">
            Rien trouvé pour « {question} ».{" "}
            {reponseAffichee ? "" : peutPoser && question.split(/\s+/).length >= 3 ? "Appuie sur Entrée pour poser cette question à l'ERP." : "Essaie un autre mot."}
          </p>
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

      {assistantDisponible && question.length >= 5 && !reponseAffichee ? (
        <button
          type="button"
          onClick={() => void poser()}
          disabled={!peutPoser}
          className="mt-3 rounded-full bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-700 disabled:opacity-50"
        >
          Poser cette question à l&apos;ERP
        </button>
      ) : null}

      {reponseAffichee ? (
        <section
          aria-live="polite"
          className="mt-3 rounded-2xl border border-amber-200 bg-amber-50/70 px-5 py-4 text-base text-slate-900 shadow-sm"
        >
          {reponseAffichee.etat === "attente" ? (
            <p className="animate-pulse font-semibold text-amber-900">L&apos;ERP cherche la réponse… (jusqu&apos;à 30 secondes)</p>
          ) : reponseAffichee.etat === "erreur" ? (
            <p className="font-semibold text-red-700">{reponseAffichee.message}</p>
          ) : (
            <>
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-amber-900">Réponse de l&apos;ERP</p>
              <p className="mt-2 whitespace-pre-wrap leading-relaxed">{reponseAffichee.texte}</p>
              {reponseAffichee.pages.length > 0 ? (
                <p className="mt-3 text-xs text-slate-600">À vérifier sur : {reponseAffichee.pages.join(" · ")}</p>
              ) : null}
              <p className="mt-1 text-xs text-slate-500">L&apos;assistant peut se tromper : vérifie les chiffres importants sur la page indiquée.</p>
            </>
          )}
        </section>
      ) : null}
    </div>
  );
}
