"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import {
  calculerProduit,
  ecrireQuantites,
  jourChoisiValide,
  libelleMois,
  motifDuMois,
  moisDeCommande,
  type CelluleMois,
  type CommandeOuverte,
  type ProduitPdp,
} from "@/lib/pdp-calcul";
import { changerMoisPlanifieAction, verifierCapaciteMoisAction } from "./actions";
import { AvisCapacite } from "./avis-capacite";
import { dernierJourDuMois, type CapaciteDuMois } from "@/lib/capacite-mois";

const f = (valeur: number) => Math.round(valeur).toLocaleString("fr-FR");
const sansAccent = (texte: string) => texte.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

function lireSaisie(texte: string | undefined): number | undefined {
  if (texte === undefined || texte.trim() === "") return undefined;
  const valeur = Number(texte.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(valeur) && valeur >= 0 ? Math.round(valeur) : undefined;
}

type Props = {
  mois: string[];
  produits: ProduitPdp[];
  commandes: CommandeOuverte[];
  moisDisponible: boolean;
  peutModifier: boolean;
  peutPlanifier: boolean;
  fichierSql: string;
  // demain (ou le prochain jour de travail) : le plus tot que les PL peuvent commencer
  jourMinimum: string;
};

type Ligne = { produit: ProduitPdp; cellules: CelluleMois[] };

const CASE = "px-3 py-2 text-right tabular-nums";

export function TableauPdp({ mois, produits, commandes, moisDisponible, peutModifier, peutPlanifier, fichierSql, jourMinimum }: Props) {
  const [choisi, setChoisi] = useState(mois[0]);
  const [vue, setVue] = useState<"mois" | "tous">("mois");
  const [seulementBesoin, setSeulementBesoin] = useState(true);
  // Seulement les produits dont le reste apres commandes est negatif (il manque pour livrer les commandes du mois)
  const [seulementManque, setSeulementManque] = useState(false);
  // Premier jour des PL, choisi par l'utilisateur (vide au depart : rien ne commence tout seul demain)
  const [premierJour, setPremierJour] = useState("");
  const [recherche, setRecherche] = useState("");
  const [client, setClient] = useState("");
  const [saisies, setSaisies] = useState<Record<string, string>>({});
  const [moisCommandes, setMoisCommandes] = useState<Record<number, string | null>>(() =>
    Object.fromEntries(commandes.map((commande) => [commande.id, commande.mois]))
  );
  const [erreur, setErreur] = useState("");
  const [enCours, demarrer] = useTransition();
  // Panneau "qui a commande ce produit ce mois-la" (clic sur le nombre des commandes)
  const [detail, setDetail] = useState<{ articleId: number; mois: string } | null>(null);

  const index = mois.indexOf(choisi);

  useEffect(() => {
    if (!detail) return;
    const surTouche = (evenement: KeyboardEvent) => {
      if (evenement.key === "Escape") setDetail(null);
    };
    window.addEventListener("keydown", surTouche);
    return () => window.removeEventListener("keydown", surTouche);
  }, [detail]);

  const lignes: Ligne[] = useMemo(
    () =>
      produits.map((produit) => ({
        produit,
        cellules: calculerProduit(
          produit,
          mois,
          (commandeId) => moisCommandes[commandeId],
          (m) => lireSaisie(saisies[`${produit.articleId}|${m}`])
        ),
      })),
    [produits, mois, moisCommandes, saisies]
  );

  const resumeParMois = useMemo(
    () =>
      mois.map((_, i) => {
        let nombre = 0;
        let cartons = 0;
        for (const { cellules } of lignes) {
          if (cellules[i].fabrique > 0) {
            nombre += 1;
            cartons += cellules[i].fabrique;
          }
        }
        return { nombre, cartons };
      }),
    [lignes, mois]
  );

  // Les clients qui ont une commande planifiee sur le mois affiche (sur "Tous les mois" : une commande n'importe quand) : ils passent en vert
  // et en premier. Un client sans commande ce mois-la reste normal.
  const clients = useMemo(() => {
    const parClient = new Map<string, { commandes: number; cartons: number }>();
    for (const commande of commandes) {
      if (!commande.client) continue;
      const fiche = parClient.get(commande.client) ?? { commandes: 0, cartons: 0 };
      if (vue === "tous" || moisDeCommande(moisCommandes[commande.id], mois) === choisi) {
        fiche.commandes += 1;
        fiche.cartons += commande.cartons;
      }
      parClient.set(commande.client, fiche);
    }
    return [...parClient.entries()]
      .map(([nom, fiche]) => ({ nom, ...fiche, vert: fiche.commandes > 0 }))
      .sort((a, b) => Number(b.vert) - Number(a.vert) || a.nom.localeCompare(b.nom, "fr"));
  }, [commandes, moisCommandes, mois, choisi, vue]);

  const visibles = useMemo(() => {
    const cherche = sansAccent(recherche.trim());
    return lignes
      .filter(({ produit, cellules }) => {
        if (client && !produit.commandes.some((commande) => commande.client === client)) return false;
        if (cherche && !sansAccent(produit.nom).includes(cherche)) return false;
        if (seulementManque && !(vue === "tous" ? cellules.some((cellule) => cellule.reste < 0) : cellules[index].reste < 0)) return false;
        if (!seulementBesoin) return true;
        if (vue === "tous") return cellules.some((cellule) => cellule.fabrique > 0 || cellule.propose > 0);
        const cellule = cellules[index];
        return cellule.fabrique > 0 || cellule.propose > 0 || cellule.saisi;
      })
      .sort((a, b) => (vue === "mois" ? b.cellules[index].propose - a.cellules[index].propose : 0));
  }, [lignes, client, recherche, seulementBesoin, seulementManque, vue, index]);

  const aLancer = visibles.filter(({ cellules }) => cellules[index].fabrique > 0);
  const totalALancer = aLancer.reduce((somme, { cellules }) => somme + cellules[index].fabrique, 0);
  // Lancer tout ce qui est affiche d'un coup, ou un seul produit (meme lien, un seul produit dedans)
  const quantitesDe = (liste: Ligne[]) =>
    ecrireQuantites(
      liste.map(({ produit, cellules }) => ({
        articleId: produit.articleId,
        cartons: cellules[index].fabrique,
        motif: motifDuMois(cellules[index]),
        // Le manque des commandes (apres le stock) est urgent ; la remontee vers le Max passe ensuite, en stock
        urgent: Math.max(0, Math.ceil(-cellules[index].reste)),
      }))
    );
  // Le jour doit etre dans le mois affiche et pas avant demain ; sinon les boutons restent grises
  const dernierJour = dernierJourDuMois(choisi);
  const premierPossible = `${choisi}-01` > jourMinimum ? `${choisi}-01` : jourMinimum;
  const jourDuMois = jourChoisiValide(premierJour, premierPossible, dernierJour);
  const lienDe = (liste: Ligne[]) =>
    `/production/planification?calculer=1&mois=${choisi}&debut=${jourDuMois ?? ""}&pdp=` + encodeURIComponent(quantitesDe(liste));
  const lien = lienDe(aLancer);

  // Verification de la capacite des chaines pour le mois (le resultat n'est montre que pour ces quantites-la)
  const texteQuantites = quantitesDe(aLancer);
  const cleVerification = `${choisi}|${jourDuMois ?? ""}|${texteQuantites}`;
  const [verification, setVerification] = useState<{ cle: string; capacite: CapaciteDuMois | null; message: string } | null>(null);
  const [verifie, lancerVerification] = useTransition();
  const verifier = () =>
    lancerVerification(async () => {
      const resultat = await verifierCapaciteMoisAction(choisi, texteQuantites, jourDuMois ?? "");
      setVerification(resultat.ok ? { cle: cleVerification, capacite: resultat.capacite, message: "" } : { cle: cleVerification, capacite: null, message: resultat.message });
    });

  // Le panneau : les clients qui ont commande ce produit pour ce mois (un client qui a plusieurs commandes est additionne)
  const clientsDuDetail = useMemo(() => {
    const produitDetail = detail ? produits.find((produit) => produit.articleId === detail.articleId) : undefined;
    if (!detail || !produitDetail) return null;
    const proformas = new Map(commandes.map((commande) => [commande.id, commande.proforma]));
    const parClient = new Map<string, { cartons: number; proformas: string[] }>();
    for (const commande of produitDetail.commandes) {
      if (moisDeCommande(moisCommandes[commande.commandeId], mois) !== detail.mois) continue;
      const fiche = parClient.get(commande.client) ?? { cartons: 0, proformas: [] };
      fiche.cartons += commande.cartons;
      const proforma = proformas.get(commande.commandeId);
      if (proforma && !fiche.proformas.includes(proforma)) fiche.proformas.push(proforma);
      parClient.set(commande.client, fiche);
    }
    const liste = [...parClient.entries()].map(([nom, fiche]) => ({ nom, ...fiche })).sort((a, b) => b.cartons - a.cartons || a.nom.localeCompare(b.nom, "fr"));
    return { produit: produitDetail, mois: detail.mois, liste, total: liste.reduce((somme, ligne) => somme + ligne.cartons, 0) };
  }, [detail, produits, commandes, moisCommandes, mois]);

  const commandesVisibles = commandes.filter((commande) => !client || commande.client === client);
  const sansMois = commandes.filter((commande) => !moisCommandes[commande.id]).length;

  function changerMois(commandeId: number, valeur: string) {
    const ancien = moisCommandes[commandeId] ?? null;
    const nouveau = valeur || null;
    setErreur("");
    setMoisCommandes((courant) => ({ ...courant, [commandeId]: nouveau }));
    demarrer(async () => {
      const resultat = await changerMoisPlanifieAction(commandeId, nouveau);
      if (!resultat.ok) {
        setMoisCommandes((courant) => ({ ...courant, [commandeId]: ancien }));
        setErreur(resultat.message);
      }
    });
  }

  function ecrire(produit: ProduitPdp, m: string, texte: string) {
    setSaisies((courant) => ({ ...courant, [`${produit.articleId}|${m}`]: texte.replace(/[^\d\s]/g, "") }));
  }

  // Revient a la quantite proposee
  function remettre(produit: ProduitPdp, m: string) {
    setSaisies((courant) => {
      const suivant = { ...courant };
      delete suivant[`${produit.articleId}|${m}`];
      return suivant;
    });
  }

  // En quittant la case : une case vidée revient a la proposition (pendant qu'on ecrit, on peut l'effacer pour taper un autre nombre)
  function quitter(produit: ProduitPdp, m: string) {
    const cle = `${produit.articleId}|${m}`;
    setSaisies((courant) => {
      if (courant[cle] === undefined || courant[cle].trim() !== "") return courant;
      const suivant = { ...courant };
      delete suivant[cle];
      return suivant;
    });
  }

  return (
    <div className="space-y-5">
      {!moisDisponible ? (
        <p className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900">
          Le choix du mois des commandes n&apos;est pas encore active : il faut executer {fichierSql} dans Supabase. En attendant, toutes les commandes
          comptent dans {libelleMois(mois[0])}.
        </p>
      ) : null}
      {erreur ? <p className="rounded-2xl border border-red-200 bg-red-50 px-5 py-3 text-sm font-semibold text-red-800">{erreur}</p> : null}

      <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
        <div className="flex flex-wrap gap-2">
          {mois.map((m, i) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setChoisi(m);
                setVue("mois");
              }}
              className={`rounded-2xl border px-4 py-2 text-left text-sm font-bold transition ${
                vue === "mois" && choisi === m ? "border-sky-700 bg-sky-700 text-white" : "border-slate-200 bg-white text-slate-800 hover:border-sky-400"
              }`}
            >
              {libelleMois(m)}
              <span className={`mt-0.5 block text-xs font-medium ${vue === "mois" && choisi === m ? "text-white/80" : "text-slate-500"}`}>
                {resumeParMois[i].nombre} produit(s) - {f(resumeParMois[i].cartons)} cartons
              </span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => setVue("tous")}
            className={`rounded-2xl border px-4 py-2 text-sm font-bold transition ${
              vue === "tous" ? "border-slate-900 bg-slate-900 text-white" : "border-dashed border-slate-400 bg-white text-slate-700 hover:border-slate-700"
            }`}
          >
            Tous les mois
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-xs font-semibold text-slate-500">
            Produit
            <input
              type="search"
              value={recherche}
              onChange={(event) => setRecherche(event.target.value)}
              placeholder="Chercher un produit"
              className="w-64 rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-normal text-slate-900"
            />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-slate-500">
            Client (ses produits commandes)
            <select
              value={client}
              onChange={(event) => setClient(event.target.value)}
              className="w-64 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-normal text-slate-900"
            >
              <option value="">Tous les clients</option>
              {clients.map(({ nom, commandes: nombre, vert }) => (
                <option
                  key={nom}
                  value={nom}
                  data-vert={vert ? "oui" : "non"}
                  style={vert ? { color: "#047857", fontWeight: 700 } : { color: "#64748b" }}
                >
                  {vert ? `🟢 ${nom} (${nombre} commande${nombre > 1 ? "s" : ""})` : nom}
                </option>
              ))}
            </select>
            <span className="text-[11px] font-normal text-slate-500">
              En vert : les clients qui ont commande {vue === "tous" ? "(tous les mois)" : `pour ${libelleMois(choisi)}`}.
            </span>
          </label>
          <label className="flex items-center gap-2 rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700">
            <input type="checkbox" checked={seulementBesoin} onChange={(event) => setSeulementBesoin(event.target.checked)} />
            Besoin a fabriquer seulement
          </label>
          <label className="flex items-center gap-2 rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700">
            <input type="checkbox" checked={seulementManque} onChange={(event) => setSeulementManque(event.target.checked)} />
            Reste apres commandes negatif seulement
          </label>
          <p className="pb-2 text-xs text-slate-500">
            {visibles.length} produit(s) affiches sur {produits.length}
          </p>
        </div>
      </section>

      {vue === "mois" ? (
        <section className="rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <p className="text-sm font-semibold text-slate-700">
              {libelleMois(choisi)} : {aLancer.length} produit(s) a fabriquer, {f(totalALancer)} cartons
            </p>
            <label className="grid gap-1 text-xs font-semibold text-slate-500">
              Premier jour des PL
              <input
                type="date"
                value={premierJour}
                min={premierPossible}
                max={dernierJour}
                onChange={(event) => setPremierJour(event.target.value)}
                className={`rounded-2xl border px-4 py-2 text-sm font-normal text-slate-900 ${jourDuMois ? "border-slate-200" : "border-amber-400 bg-amber-50"}`}
              />
            </label>
            {aLancer.length > 0 ? (
              <button
                type="button"
                onClick={verifier}
                disabled={verifie || !jourDuMois}
                title={jourDuMois ? undefined : "Choisis d'abord le premier jour des PL"}
                className="rounded-2xl border border-sky-300 bg-white px-5 py-3 text-sm font-semibold text-sky-800 disabled:opacity-60"
              >
                {verifie ? "Verification en cours (quelques secondes)..." : "Verifier la capacite des chaines"}
              </button>
            ) : null}
            {peutPlanifier && aLancer.length > 0 && jourDuMois ? (
              <Link href={lien} className="rounded-2xl bg-sky-700 px-6 py-3 text-sm font-semibold text-white">
                Lancer le programme ({aLancer.length} produits, a partir du {jourDuMois.split("-").reverse().join("/")})
              </Link>
            ) : peutPlanifier && aLancer.length > 0 ? (
              <span className="rounded-2xl bg-slate-200 px-6 py-3 text-sm font-semibold text-slate-500">Choisis le premier jour des PL</span>
            ) : (
              <span className="rounded-2xl bg-slate-200 px-6 py-3 text-sm font-semibold text-slate-500">Lancer le programme</span>
            )}
          </div>
          {verification && verification.cle === cleVerification ? (
            <div className="border-t border-slate-100 px-5 py-4">
              {verification.capacite ? (
                <AvisCapacite mois={libelleMois(choisi)} capacite={verification.capacite} />
              ) : (
                <p className="text-sm font-semibold text-red-700">{verification.message}</p>
              )}
            </div>
          ) : null}
          <div className="max-h-[70vh] overflow-auto border-t border-slate-100">
            <table className="min-w-full text-left text-sm">
              <thead className="sticky top-0 z-10 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-3 py-3 font-semibold">Produit</th>
                  <th className={`${CASE} font-semibold`}>Stock</th>
                  <th className={`${CASE} font-semibold`}>En cours</th>
                  <th className={`${CASE} font-semibold`}>Min</th>
                  <th className={`${CASE} font-semibold`}>Max</th>
                  <th className={`${CASE} font-semibold`}>Debut du mois</th>
                  <th className={`${CASE} font-semibold`}>Commandes du mois</th>
                  {client ? <th className={`${CASE} font-semibold`}>Dont {client}</th> : null}
                  <th className={`${CASE} font-semibold`}>Reste apres commandes</th>
                  <th className="px-3 py-3 text-right font-semibold">
                    A fabriquer
                    <span className="block text-[11px] font-normal">cartons, modifiable</span>
                  </th>
                  <th className={`${CASE} font-semibold`}>Fin du mois</th>
                  <th className="px-3 py-3 text-center font-semibold">Lancer</th>
                </tr>
              </thead>
              <tbody>
                {visibles.map(({ produit, cellules }) => {
                  const cellule = cellules[index];
                  const cleSaisie = `${produit.articleId}|${choisi}`;
                  const duClient = client
                    ? produit.commandes
                        .filter((commande) => commande.client === client && moisDeCommande(moisCommandes[commande.commandeId], mois) === choisi)
                        .reduce((somme, commande) => somme + commande.cartons, 0)
                    : 0;
                  return (
                    <tr key={produit.articleId} className="border-t border-slate-100">
                      <td className="min-w-[16rem] px-3 py-2 font-semibold text-slate-900">{produit.nom}</td>
                      <td className={CASE}>{f(produit.stock)}</td>
                      <td className={CASE}>{produit.enCours ? f(produit.enCours) : "-"}</td>
                      <td className={CASE}>{produit.min ? f(produit.min) : "-"}</td>
                      <td className={CASE}>{produit.max ? f(produit.max) : "-"}</td>
                      <td className={`${CASE} ${cellule.debut < 0 ? "font-bold text-red-700" : ""}`}>{f(cellule.debut)}</td>
                      <td className={CASE}>
                        {cellule.commande ? (
                          <button
                            type="button"
                            onClick={() => setDetail({ articleId: produit.articleId, mois: choisi })}
                            title="Voir les clients qui ont commande ce produit"
                            className="font-bold text-sky-700 underline decoration-dotted underline-offset-4 hover:text-sky-900"
                          >
                            {f(cellule.commande)}
                          </button>
                        ) : (
                          "-"
                        )}
                      </td>
                      {client ? <td className={CASE}>{duClient ? f(duClient) : "-"}</td> : null}
                      <td className={`${CASE} ${cellule.reste < 0 ? "font-bold text-red-700" : ""}`}>{f(cellule.reste)}</td>
                      <td className="px-3 py-1.5 text-right">
                        <span className="inline-flex items-center justify-end gap-2">
                          {cellule.saisi ? (
                            <button
                              type="button"
                              onClick={() => remettre(produit, choisi)}
                              title="Remettre la quantite proposee"
                              className="text-xs font-semibold text-sky-700 underline"
                            >
                              Proposition : {f(cellule.propose)}
                            </button>
                          ) : null}
                          {/* La case est remplie avec la quantite proposee : on la modifie si on veut autre chose */}
                          <input
                            type="text"
                            inputMode="numeric"
                            value={saisies[cleSaisie] ?? String(Math.round(cellule.propose))}
                            onChange={(event) => ecrire(produit, choisi, event.target.value)}
                            onBlur={() => quitter(produit, choisi)}
                            onFocus={(event) => event.currentTarget.select()}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") event.currentTarget.blur();
                            }}
                            aria-label={`Cartons a fabriquer : ${produit.nom}, ${libelleMois(choisi)}`}
                            title={`Quantite proposee : ${f(cellule.propose)} cartons. Modifie-la pour fabriquer une autre quantite.`}
                            className={`w-24 rounded-lg border px-2 py-1 text-right text-sm font-bold tabular-nums ${
                              cellule.saisi
                                ? "border-amber-400 bg-amber-50 text-slate-900"
                                : cellule.propose > 0
                                  ? "border-sky-200 bg-sky-50 text-sky-800"
                                  : "border-slate-200 bg-white text-slate-400"
                            }`}
                          />
                        </span>
                      </td>
                      <td className={`${CASE} ${cellule.fin < 0 ? "font-bold text-red-700" : ""}`}>{f(cellule.fin)}</td>
                      <td className="px-3 py-1.5 text-center">
                        {peutPlanifier && cellule.fabrique > 0 && jourDuMois ? (
                          <Link
                            href={lienDe([{ produit, cellules }])}
                            title={`Lancer seulement ${produit.nom} : ${f(cellule.fabrique)} cartons`}
                            className="rounded-xl bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-600"
                          >
                            Lancer
                          </Link>
                        ) : peutPlanifier && cellule.fabrique > 0 ? (
                          <span title="Choisis d'abord le premier jour des PL" className="rounded-xl bg-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-400">
                            Lancer
                          </span>
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {visibles.length === 0 ? (
                  <tr>
                    <td colSpan={client ? 12 : 11} className="px-4 py-6 text-center text-sm text-slate-500">
                      Aucun produit avec ces filtres.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <section className="rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <p className="px-5 py-4 text-sm font-semibold text-slate-700">
            Cartons a fabriquer chaque mois (sous le nombre : les cartons commandes ce mois-la). Clique un mois pour le detail et pour lancer le programme.
          </p>
          <div className="max-h-[70vh] overflow-auto border-t border-slate-100">
            <table className="min-w-full text-left text-sm">
              <thead className="sticky top-0 z-10 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-3 py-3 font-semibold">Produit</th>
                  <th className={`${CASE} font-semibold`}>Stock</th>
                  <th className={`${CASE} font-semibold`}>Min</th>
                  <th className={`${CASE} font-semibold`}>Max</th>
                  {mois.map((m) => (
                    <th key={m} className={`${CASE} font-semibold`}>
                      <button
                        type="button"
                        onClick={() => {
                          setChoisi(m);
                          setVue("mois");
                        }}
                        className="underline decoration-dotted underline-offset-4 hover:text-sky-700"
                      >
                        {libelleMois(m)}
                      </button>
                    </th>
                  ))}
                  <th className={`${CASE} font-semibold`}>Total</th>
                </tr>
              </thead>
              <tbody>
                {visibles.map(({ produit, cellules }) => (
                  <tr key={produit.articleId} className="border-t border-slate-100">
                    <td className="min-w-[16rem] px-3 py-2 font-semibold text-slate-900">{produit.nom}</td>
                    <td className={CASE}>{f(produit.stock + produit.enCours)}</td>
                    <td className={CASE}>{produit.min ? f(produit.min) : "-"}</td>
                    <td className={CASE}>{produit.max ? f(produit.max) : "-"}</td>
                    {cellules.map((cellule) => (
                      <td key={cellule.mois} className={`${CASE} ${cellule.saisi ? "bg-amber-50" : ""}`}>
                        <span className={cellule.fabrique > 0 ? "font-bold text-sky-800" : "text-slate-300"}>{f(cellule.fabrique)}</span>
                        {cellule.commande > 0 ? (
                          <button
                            type="button"
                            onClick={() => setDetail({ articleId: produit.articleId, mois: cellule.mois })}
                            title="Voir les clients qui ont commande ce produit"
                            className="block w-full text-right text-[11px] text-sky-700 underline decoration-dotted underline-offset-2 hover:text-sky-900"
                          >
                            cmd {f(cellule.commande)}
                          </button>
                        ) : null}
                      </td>
                    ))}
                    <td className={`${CASE} font-bold`}>{f(cellules.reduce((somme, cellule) => somme + cellule.fabrique, 0))}</td>
                  </tr>
                ))}
                {visibles.length === 0 ? (
                  <tr>
                    <td colSpan={mois.length + 5} className="px-4 py-6 text-center text-sm text-slate-500">
                      Aucun produit avec ces filtres.
                    </td>
                  </tr>
                ) : (
                  <tr className="border-t-2 border-slate-300 bg-slate-50 font-bold">
                    <td className="px-3 py-2">Total</td>
                    <td />
                    <td />
                    <td />
                    {mois.map((m, i) => (
                      <td key={m} className={CASE}>
                        {f(visibles.reduce((somme, { cellules }) => somme + cellules[i].fabrique, 0))}
                      </td>
                    ))}
                    <td className={CASE}>{f(visibles.reduce((somme, { cellules }) => somme + cellules.reduce((s, cellule) => s + cellule.fabrique, 0), 0))}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <details className="rounded-[1.75rem] border border-black/5 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.06)]" open={commandes.length > 0 && sansMois > 0}>
        <summary className="cursor-pointer px-5 py-4 text-sm font-bold text-slate-900">
          Commandes : mois planifie ({commandesVisibles.length}
          {sansMois > 0 ? `, ${sansMois} sans mois` : ""})
        </summary>
        <div className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
          Choisis le mois pour lequel chaque commande est planifiee : le PDP la compte dans ce mois. Sans mois, elle compte dans {libelleMois(mois[0])}. Les
          commandes Stand ne comptent pas.
        </div>
        <div className="max-h-[60vh] overflow-auto border-t border-slate-100">
          <table className="min-w-full text-left text-sm">
            <thead className="sticky top-0 bg-slate-50 text-slate-500">
              <tr>
                <th className="px-4 py-3 font-semibold">Proforma</th>
                <th className="px-4 py-3 font-semibold">Client</th>
                <th className="px-4 py-3 font-semibold">Statut</th>
                <th className="px-4 py-3 font-semibold">Date</th>
                <th className="px-4 py-3 text-right font-semibold">Cartons</th>
                <th className="px-4 py-3 font-semibold">Mois planifie</th>
              </tr>
            </thead>
            <tbody>
              {commandesVisibles.map((commande) => (
                <tr key={commande.id} className="border-t border-slate-100">
                  <td className="px-4 py-2 font-semibold text-slate-900">{commande.proforma ?? `#${commande.id}`}</td>
                  <td className="px-4 py-2 text-slate-700">{commande.client}</td>
                  <td className="px-4 py-2 text-slate-600">{commande.statut === "BL_TRANSFORME" ? "BL transforme" : "En cours"}</td>
                  <td className="px-4 py-2 text-slate-600">{commande.date ?? "-"}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{f(commande.cartons)}</td>
                  <td className="px-4 py-1.5">
                    <select
                      value={moisCommandes[commande.id] ?? ""}
                      disabled={!moisDisponible || !peutModifier || enCours}
                      onChange={(event) => changerMois(commande.id, event.target.value)}
                      className="w-56 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm disabled:bg-slate-100 disabled:text-slate-500"
                    >
                      <option value="">Pas de mois ({libelleMois(mois[0])})</option>
                      {mois.map((m) => (
                        <option key={m} value={m}>
                          {libelleMois(m)}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
              {commandesVisibles.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-sm text-slate-500">
                    Aucune commande ouverte.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </details>

      {clientsDuDetail ? (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/40 p-4"
          onClick={() => setDetail(null)}
          role="presentation"
        >
          <div
            role="dialog"
            aria-label={`Clients qui ont commande ${clientsDuDetail.produit.nom}`}
            onClick={(evenement) => evenement.stopPropagation()}
            className="flex max-h-[80vh] w-full max-w-xl flex-col overflow-hidden rounded-[1.5rem] border border-black/5 bg-white shadow-[0_22px_60px_rgba(15,23,42,0.3)]"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-sky-700">Commandes de {libelleMois(clientsDuDetail.mois)}</p>
                <p className="mt-1 text-lg font-black text-slate-900">{clientsDuDetail.produit.nom}</p>
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="rounded-full px-3 py-1 text-sm font-bold text-slate-500 hover:bg-slate-100"
                aria-label="Fermer"
              >
                Fermer
              </button>
            </div>
            <div className="overflow-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-5 py-2 font-semibold">Client</th>
                    <th className="px-3 py-2 font-semibold">Proforma</th>
                    <th className="px-5 py-2 text-right font-semibold">Cartons</th>
                  </tr>
                </thead>
                <tbody>
                  {clientsDuDetail.liste.map((ligne) => (
                    <tr key={ligne.nom} className="border-t border-slate-100">
                      <td className="px-5 py-2 font-semibold text-slate-900">{ligne.nom || "-"}</td>
                      <td className="px-3 py-2 text-slate-600">{ligne.proformas.length > 0 ? ligne.proformas.join(", ") : "-"}</td>
                      <td className="px-5 py-2 text-right font-bold tabular-nums text-slate-900">{f(ligne.cartons)}</td>
                    </tr>
                  ))}
                  {clientsDuDetail.liste.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-5 py-6 text-center text-sm text-slate-500">
                        Aucune commande pour ce mois.
                      </td>
                    </tr>
                  ) : (
                    <tr className="border-t-2 border-slate-300 bg-slate-50 font-bold">
                      <td className="px-5 py-2">Total</td>
                      <td />
                      <td className="px-5 py-2 text-right tabular-nums">{f(clientsDuDetail.total)}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
