"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { creerProgrammesAction, proposerArticleAction, type ArticleChoisi, type JourCree } from "./actions";
import type { LignePlanifiee } from "@/lib/planification-calcul";
import { ProduitCell } from "@/app/programe-par-ligne/cellules-produit";
import { typeAccepte } from "@/lib/machine-type-produit";
import { depuisCartons, depuisVrac, lireQuantite, type QuantitesChoisies } from "@/lib/planification-quantites";

const format = (valeur: number) => valeur.toLocaleString("fr-FR", { maximumFractionDigits: 0 });
const MINUTES_JOURNEE = 8 * 60;

type Champ = "cartons" | "vrac";
// La derniere case ecrite commande ; l'autre suit. enCours : on est encore en train d'ecrire.
type Saisie = { champ: Champ; texte: string; enCours: boolean };

export function nomDuJour(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("fr-FR", {
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  });
}

export type ProduitChoix = { id: number; label: string; type: string };

// La proposition, journee par journee : on change l'article d'une chaine (meme liste que "Programme par ligne", quantites deja remplies),
// les Cartons ou le Vrac, on decoche ce qu'on ne veut pas, puis "Creer le PL" (jamais cree tout seul).
export function Proposition({
  lignes: lignesProposees,
  fabrications,
  peutCreer,
  articles,
  chaines,
}: {
  lignes: LignePlanifiee[];
  fabrications: Record<number, string>;
  peutCreer: boolean;
  // Tous les produits finis, et les types de produit que chaque chaine accepte (vide = tous)
  articles: ProduitChoix[];
  chaines: Record<number, string[]>;
}) {
  // Article choisi a la main sur une ligne (cle de la ligne -> ses quantites) : il prend la place de celui de la proposition
  const [articlesChoisis, setArticlesChoisis] = useState<Record<string, ArticleChoisi>>({});
  const [edition, setEdition] = useState<string | null>(null);
  const [calcul, setCalcul] = useState<string | null>(null);
  const [erreurs, setErreurs] = useState<Record<string, string>>({});
  const lignes = useMemo<LignePlanifiee[]>(
    () =>
      lignesProposees.map((ligne) => {
        const article = articlesChoisis[ligne.cle];
        return article ? { ...ligne, ...article, choisie: true, minutesSupplementaires: 0 } : ligne;
      }),
    [lignesProposees, articlesChoisis]
  );
  const produitsDeLaChaine = (machineId: number) => {
    const types = chaines[machineId] ?? [];
    return types.length === 0 ? articles : articles.filter((article) => !article.type || typeAccepte(types, article.type));
  };
  const [decochees, setDecochees] = useState<Set<string>>(new Set());
  const [saisies, setSaisies] = useState<Record<string, Saisie>>({});
  const [crees, setCrees] = useState<Record<string, JourCree>>({});
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(null);
  const [enCours, demarrer] = useTransition();

  const dates = [...new Set(lignes.map((ligne) => ligne.date))];
  const choisies = (date: string) => lignes.filter((ligne) => ligne.date === date && !decochees.has(ligne.cle));
  const restantes = dates.filter((date) => !crees[date]?.ok && choisies(date).length > 0);
  // Une preparation = un vrac : toutes ses contenances partagent le Min
  const lignesDuVrac = (ligne: LignePlanifiee) => lignes.filter((l) => l.cleVrac === ligne.cleVrac);

  // Les quantites qui partiront dans le PL : celles ecrites, sinon celles proposees
  function quantites(ligne: LignePlanifiee): QuantitesChoisies {
    const saisie = saisies[ligne.cle];
    const valeur = saisie ? lireQuantite(saisie.texte) : 0;
    if (!saisie || !(valeur > 0)) return { cartons: ligne.cartons, vrac: ligne.vrac, note: ligne.note };
    return saisie.champ === "cartons"
      ? depuisCartons(valeur, ligne, lignesDuVrac(ligne).length === 1)
      : depuisVrac(valeur, ligne);
  }

  function ecrire(cle: string, champ: Champ, texte: string) {
    setSaisies((courant) => ({ ...courant, [cle]: { champ, texte, enCours: true } }));
  }

  // En quittant la case : la valeur est arrondie ; une case vide revient a la proposition
  function quitter(cle: string) {
    setSaisies((courant) => {
      const saisie = courant[cle];
      if (!saisie?.enCours) return courant;
      const suivant = { ...courant };
      if (lireQuantite(saisie.texte) > 0) suivant[cle] = { ...saisie, enCours: false };
      else delete suivant[cle];
      return suivant;
    });
  }

  function remettre(cle: string) {
    setSaisies((courant) => {
      const suivant = { ...courant };
      delete suivant[cle];
      return suivant;
    });
    setArticlesChoisis((courant) => {
      const suivant = { ...courant };
      delete suivant[cle];
      return suivant;
    });
    setErreurs((courant) => {
      const suivant = { ...courant };
      delete suivant[cle];
      return suivant;
    });
  }

  // Nouvel article sur la chaine : ses quantites se calculent comme dans "Programme par ligne", avec ce que les autres lignes de la
  // chaine (et les programmes deja enregistres) prennent deja ce jour-la. Les autres lignes ne bougent pas.
  async function choisirArticle(ligne: LignePlanifiee, articleId: number) {
    const proposee = lignesProposees.find((l) => l.cle === ligne.cle);
    if (proposee && articleId === proposee.articleId) {
      remettre(ligne.cle);
      setEdition(null);
      return;
    }
    const minutesOccupees = choisies(ligne.date)
      .filter((l) => l.machineId === ligne.machineId && l.cle !== ligne.cle)
      .reduce((somme, l) => somme + (l.cartons > 0 ? quantites(l).cartons * (l.minutes / l.cartons) : 0), ligne.minutesDejaPrises);
    setCalcul(ligne.cle);
    setErreurs((courant) => {
      const suivant = { ...courant };
      delete suivant[ligne.cle];
      return suivant;
    });
    try {
      const reponse = await proposerArticleAction({ machineId: ligne.machineId, articleId, minutesOccupees });
      if (!reponse.ok) {
        setErreurs((courant) => ({ ...courant, [ligne.cle]: reponse.message }));
        return;
      }
      setArticlesChoisis((courant) => ({ ...courant, [ligne.cle]: reponse.article }));
      setSaisies((courant) => {
        const suivant = { ...courant };
        delete suivant[ligne.cle];
        return suivant;
      });
      setEdition(null);
    } catch {
      setErreurs((courant) => ({ ...courant, [ligne.cle]: "Calcul impossible (session fermee ?). Recharge la page." }));
    } finally {
      setCalcul(null);
    }
  }

  // Ce qui merite un coup d'oeil sur une ligne changee a la main
  function alertes(ligne: LignePlanifiee): string[] {
    const messages: string[] = [];
    const parCarton = (l: LignePlanifiee) => l.minutes / l.cartons;
    const memeChaine = choisies(ligne.date).filter((l) => l.machineId === ligne.machineId);
    const minutes = memeChaine.reduce((somme, l) => somme + quantites(l).cartons * parCarton(l), ligne.minutesDejaPrises);
    // Les heures supplementaires prevues par la planification (vrac complet) ne sont pas une alerte
    const prevues = memeChaine.reduce((somme, l) => somme + l.minutesSupplementaires, 0);
    if (minutes > MINUTES_JOURNEE + prevues + 1) {
      messages.push(`Chaine chargee a ${(minutes / 60).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} h ce jour (plus de 8 h)`);
    }
    const preparation = lignesDuVrac(ligne)
      .filter((l) => !decochees.has(l.cle))
      .reduce((somme, l) => somme + quantites(l).vrac, 0);
    if (ligne.vracMin && preparation < ligne.vracMin) {
      messages.push(`Ce vrac fait ${format(preparation)} kg en tout : sous le Min d'une preparation (${format(ligne.vracMin)} kg)`);
    }
    return messages;
  }

  function caseQuantite(ligne: LignePlanifiee, champ: Champ, valeur: number, bloquee: boolean) {
    const saisie = saisies[ligne.cle];
    return (
      <input
        type="text"
        inputMode={champ === "cartons" ? "numeric" : "decimal"}
        value={saisie?.enCours && saisie.champ === champ ? saisie.texte : String(valeur)}
        disabled={bloquee}
        onChange={(event) => ecrire(ligne.cle, champ, event.target.value)}
        onBlur={() => quitter(ligne.cle)}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
        aria-label={`${champ === "cartons" ? "Cartons" : "Vrac (kg)"} de ${ligne.nom} sur ${ligne.chaine}`}
        className={`w-[4.25rem] rounded-lg border px-2 py-1 text-sm font-bold text-slate-900 outline-none disabled:border-transparent disabled:bg-transparent ${
          saisie ? "border-amber-400 bg-amber-50" : "border-slate-200"
        }`}
      />
    );
  }

  function creer(aCreer: string[]) {
    const question =
      aCreer.length === 1
        ? `Creer le PL du ${nomDuJour(aCreer[0])} (${choisies(aCreer[0]).length} lignes) ?`
        : `Creer ${aCreer.length} PL (un par journee) ?`;
    if (!window.confirm(question)) return;
    setMessage(null);
    demarrer(async () => {
      try {
        const reponse = await creerProgrammesAction(
          aCreer.map((date) => ({
            date,
            lignes: choisies(date).map((l) => ({
              machineId: l.machineId,
              articleId: l.articleId,
              ...quantites(l),
              fabricationId: l.fabricationId,
              plateforme: l.plateforme,
            })),
          }))
        );
        setCrees((courant) => ({ ...courant, ...Object.fromEntries(reponse.jours.map((jour) => [jour.date, jour])) }));
        setMessage({ ok: reponse.ok, texte: reponse.message });
      } catch {
        setMessage({ ok: false, texte: "Creation impossible (session fermee ?). Recharge la page et regarde l'Historique programme." });
      }
    });
  }

  function basculer(cle: string) {
    setDecochees((courant) => {
      const suivant = new Set(courant);
      if (!suivant.delete(cle)) suivant.add(cle);
      return suivant;
    });
  }

  return (
    <div className="space-y-4">
      {peutCreer ? (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={enCours || restantes.length === 0}
            onClick={() => creer(restantes)}
            className="rounded-2xl bg-slate-950 px-6 py-3 text-sm font-semibold text-white disabled:opacity-40"
          >
            {enCours ? "Creation..." : `Creer les ${restantes.length} PL`}
          </button>
          <span className="text-xs text-slate-500">
            Tu peux changer l&apos;article d&apos;une chaine, les Cartons ou le Vrac avant. Les PL sont enregistres sans Dispatch : le Dispatch reste a toi.
          </span>
          {message ? <span className={`text-sm font-semibold ${message.ok ? "text-emerald-700" : "text-red-700"}`}>{message.texte}</span> : null}
        </div>
      ) : null}

      {dates.map((date, index) => {
        const duJour = lignes.filter((ligne) => ligne.date === date);
        const cree = crees[date];
        return (
          <details key={date} open={index < 2} className="overflow-hidden rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
            <summary className="cursor-pointer px-5 py-4 text-sm font-bold capitalize text-slate-900">
              {nomDuJour(date)}
              <span className="ml-2 font-normal normal-case text-slate-500">
                {duJour.length} ligne{duJour.length > 1 ? "s" : ""}, {format(duJour.reduce((s, l) => s + quantites(l).cartons, 0))} cartons
              </span>
              {cree?.ok ? <span className="ml-2 font-semibold normal-case text-emerald-700">{cree.code} cree</span> : null}
            </summary>
            <div className="border-t border-slate-100">
              <div className="overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-2 py-3 font-semibold"></th>
                      <th className="px-2 py-3 font-semibold">Chaine</th>
                      <th className="px-2 py-3 font-semibold">Produit</th>
                      <th className="px-2 py-3 font-semibold">Cartons</th>
                      <th className="px-2 py-3 font-semibold">Possible en 8 h</th>
                      <th className="px-2 py-3 font-semibold">Vrac (kg)</th>
                      <th className="px-2 py-3 font-semibold">Fabrication</th>
                      <th className="px-2 py-3 font-semibold">Pour</th>
                    </tr>
                  </thead>
                  <tbody>
                    {duJour.map((ligne) => {
                      const choix = quantites(ligne);
                      const modifiee = Boolean(saisies[ligne.cle]) || Boolean(articlesChoisis[ligne.cle]);
                      const bloquee = !peutCreer || Boolean(cree?.ok);
                      const proposee = lignesProposees.find((l) => l.cle === ligne.cle) ?? ligne;
                      return (
                      <tr key={ligne.cle} className={`border-t border-slate-100 ${decochees.has(ligne.cle) ? "opacity-40" : ""}`}>
                        <td className="px-2 py-2">
                          <input
                            type="checkbox"
                            checked={!decochees.has(ligne.cle)}
                            disabled={!peutCreer || cree?.ok}
                            onChange={() => basculer(ligne.cle)}
                            aria-label={`Garder ${ligne.nom} sur ${ligne.chaine}`}
                            className="h-4 w-4"
                          />
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-slate-700">
                          {ligne.zone} - {ligne.chaine}
                        </td>
                        <td className="min-w-[13rem] px-2 py-2 font-semibold text-slate-900">
                          {ligne.nom}
                          {calcul === ligne.cle ? <p className="text-xs font-normal text-slate-500">Calcul des quantites...</p> : null}
                          {edition === ligne.cle ? (
                            <div className="space-y-1 pt-1 font-normal">
                              <ProduitCell
                                articles={produitsDeLaChaine(ligne.machineId)}
                                autoFocus
                                onSelect={(produit) => {
                                  if (produit) void choisirArticle(ligne, produit.id);
                                }}
                              />
                              <button type="button" onClick={() => setEdition(null)} className="text-xs font-semibold text-slate-500 underline">
                                Annuler
                              </button>
                            </div>
                          ) : !bloquee && calcul !== ligne.cle ? (
                            <button
                              type="button"
                              onClick={() => setEdition(ligne.cle)}
                              aria-label={`Changer l'article de ${ligne.nom} sur ${ligne.chaine}`}
                              className="block text-left text-xs font-semibold text-sky-700 underline"
                            >
                              Changer l&apos;article
                            </button>
                          ) : null}
                          {erreurs[ligne.cle] ? <p className="text-xs font-semibold text-red-600">{erreurs[ligne.cle]}</p> : null}
                          {ligne.motif === "stock" && !ligne.choisie ? (
                            <p className="text-xs font-normal text-slate-500">
                              Apres livraison :{" "}
                              {ligne.resteApresLivraison < 0
                                ? `il manque ${format(-ligne.resteApresLivraison)}`
                                : `reste ${format(ligne.resteApresLivraison)}`}{" "}
                              cartons (Min {format(ligne.stockMin)}, Max {format(ligne.stockMax)})
                            </p>
                          ) : null}
                          {choix.note ? <p className="text-xs font-semibold text-amber-700">{choix.note}</p> : null}
                          {modifiee && !bloquee ? (
                            <>
                              {alertes(ligne).map((message) => (
                                <p key={message} className="text-xs font-semibold text-red-600">
                                  {message}
                                </p>
                              ))}
                              <button type="button" onClick={() => remettre(ligne.cle)} className="block text-left text-xs font-semibold text-sky-700 underline">
                                Remettre la proposition ({proposee.nom}, {format(proposee.cartons)} cartons, {format(proposee.vrac)} kg)
                              </button>
                            </>
                          ) : null}
                        </td>
                        <td className="px-2 py-2">{caseQuantite(ligne, "cartons", choix.cartons, bloquee)}</td>
                        <td className="px-2 py-2 text-slate-500">
                          {format(ligne.cartonsPossibles)}
                          {ligne.minutesDejaPrises > 0 ? (
                            <span className="block text-[11px] font-semibold text-amber-700" title="Des programmes existent deja sur cette chaine ce jour-la">
                              Chaine deja chargee ce jour-la : {ligne.dejaProgramme.length > 0 ? ligne.dejaProgramme.join(" + ") + " = " : ""}
                              {format(ligne.minutesDejaPrises)} min. Il reste {format(Math.max(0, MINUTES_JOURNEE - ligne.minutesDejaPrises))} min
                            </span>
                          ) : null}
                        </td>
                        <td className="px-2 py-2">{caseQuantite(ligne, "vrac", choix.vrac, bloquee)}</td>
                        <td className="whitespace-nowrap px-2 py-2 text-slate-600">
                          {ligne.fabricationId ? `${fabrications[ligne.fabricationId] ?? "-"} (${ligne.plateforme})` : "-"}
                        </td>
                        <td className="px-2 py-2">
                          <span
                            className={`rounded-full px-2 py-1 text-xs font-semibold ${
                              ligne.choisie ? "bg-violet-50 text-violet-700" : ligne.motif === "commande" ? "bg-red-50 text-red-700" : "bg-sky-50 text-sky-700"
                            }`}
                          >
                            {ligne.choisie ? "Choisi" : ligne.motif === "commande" ? "Commande" : "Stock"}
                          </span>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 px-5 py-3">
                {cree?.ok && cree.groupeId ? (
                  <Link href={`/historique-programme/${cree.groupeId}`} className="text-sm font-semibold text-sky-700 underline">
                    Ouvrir {cree.code}
                  </Link>
                ) : peutCreer ? (
                  <button
                    type="button"
                    disabled={enCours || choisies(date).length === 0}
                    onClick={() => creer([date])}
                    className="rounded-2xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-800 disabled:opacity-40"
                  >
                    Creer le PL de ce jour ({choisies(date).length} lignes)
                  </button>
                ) : null}
                {cree && !cree.ok ? <span className="text-sm font-semibold text-red-700">{cree.message}</span> : null}
              </div>
            </div>
          </details>
        );
      })}
    </div>
  );
}
