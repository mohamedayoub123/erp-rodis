"use client";

import { Fragment, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveProgrammeLigneBatchAction } from "./actions";
import {
  cleChaine,
  cleLigne,
  garderBrouillonProgramme,
  lireBrouillonProgramme,
  type BrouillonProgramme,
  type LigneBrouillon,
} from "./brouillon-programme";
import type { MachineCapacite } from "@/lib/machine-capacite";
import {
  repartirJournee,
  type EntreeRepartition,
} from "@/lib/programme-auto-quantites";
import { MOIS_OPTIONS } from "../_components/date-jma-input";
import { bornesDateSaisie, dateSaisieValide, messageDateSaisie } from "@/lib/date-saisie";
import type{ LigneRow, ArticleOption, FabricationMachineOption, PrefillLigne, RowState, EtatLigne } from "./types-grille";
import { ProgrammeRow } from "./ligne-programme";

// MachineCapacite/HEURES_PAR_JOUR/findCapaciteFabrication : voir
// lib/machine-capacite.ts (partage avec le Dispatch, app/programe-par-ligne/lots-dispatcher.ts,
// pour que les 2 utilisent exactement le meme calcul).
export type { MachineCapacite } from "@/lib/machine-capacite";

export function ProgrammeLigneTable({
  zoneGroups,
  articles,
  fabricationMachines,
  prefillLignes = [],
  prefillRemarque = "",
  canChangerMachine,
  machineCapacites,
  cleBrouillon,
}: {
  zoneGroups: LigneRow[][];
  articles: ArticleOption[];
  fabricationMachines: FabricationMachineOption[];
  prefillLignes?: PrefillLigne[];
  prefillRemarque?: string;
  canChangerMachine: boolean;
  machineCapacites: MachineCapacite[];
  // Un brouillon par grille de depart (vide, ou programme charge depuis l'historique)
  cleBrouillon: string;
}) {
  const router = useRouter();
  const capacitesByMachineArticle = useMemo(() => {
    const map = new Map<string, MachineCapacite>();
    for (const capacite of machineCapacites) {
      map.set(`${capacite.machineId}::${capacite.articleId}`, capacite);
    }
    return map;
  }, [machineCapacites]);
  const [isPending, startTransition] = useTransition();
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  // Avertissements du Dispatch (voir actions.ts, assignDispatcherCodesAndInsert) :
  // machines Fabrication sans Min / Max, codes deja presents ailleurs - ils ne
  // bloquent rien.
  const [dispatchWarnings, setDispatchWarnings] = useState<string[]>([]);
  // Pas de valeur par defaut (surtout pas la date du jour) - l'utilisateur
  // doit toujours choisir explicitement pour quel jour est ce programme.
  // Jour/Mois/Annee saisis separement (mois nomme dans une liste) pour
  // eviter toute confusion JJ/MM vs MM/JJ avec un champ date natif dont
  // l'ordre affiche depend de la langue du navigateur.
  const [jourDate, setJourDate] = useState("");
  const [moisDate, setMoisDate] = useState("");
  const [anneeDate, setAnneeDate] = useState("");
  const [remarque, setRemarque] = useState(prefillRemarque);
  const dateJour =
    jourDate && moisDate && anneeDate
      ? `${anneeDate.padStart(4, "0")}-${moisDate.padStart(2, "0")}-${jourDate.padStart(2, "0")}`
      : "";
  // Une annee mal tapee (20206...) partait ensuite sur les Transfer Orders et les mouvements de stock
  const bornesDate = bornesDateSaisie();
  const dateRefusee = dateJour !== "" && !dateSaisieValide(dateJour);
  // Change de valeur apres un Save reussi pour forcer le remontage de
  // toutes les lignes (vide tous les champs, comme si on rechargeait la
  // page) - la table est prete pour un nouveau programme.
  const [resetKey, setResetKey] = useState(0);

  // Associe chaque ligne prefilie (venant d'un programme de l'historique) a
  // sa position dans la grille actuelle (zone+chaine), dans l'ordre - permet
  // a plusieurs articles historiques sur la meme chaine de se repartir sur
  // plusieurs sous-lignes (comme le bouton "+"). Une zone/chaine qui n'existe
  // plus dans ZONE_GROUPS est simplement ignoree (pas de crash).
  const prefillByKey = useMemo(() => {
    const map = new Map<string, PrefillLigne>();
    const countByGroupKey: Record<string, number> = {};

    if (prefillLignes.length === 0) return { map, countByGroupKey };

    const positionByZoneChaine = new Map<string, { groupIndex: number; rowIndex: number }>();
    zoneGroups.forEach((group, groupIndex) => {
      group.forEach((row, rowIndex) => {
        positionByZoneChaine.set(`${row.zone}::${row.chaine}`, { groupIndex, rowIndex });
      });
    });

    for (const ligne of prefillLignes) {
      const position = positionByZoneChaine.get(`${ligne.zone}::${ligne.chaine}`);
      if (!position) continue;

      const groupKey = `${position.groupIndex}-${position.rowIndex}`;
      const subIndex = countByGroupKey[groupKey] ?? 0;
      countByGroupKey[groupKey] = subIndex + 1;
      map.set(`${groupKey}-${subIndex}`, ligne);
    }

    return { map, countByGroupKey };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rowsRef = useRef<Record<string, RowState>>({});
  // Nb de lignes affichees pour une meme chaine (1 par defaut, ou plus si un
  // programme prefilie a plusieurs articles sur la meme chaine) - le bouton
  // "+" permet d'ajouter un 2eme (ou 3eme...) article sur la meme chaine,
  // "Annuler" retire la derniere ligne ajoutee.
  const [subRowCounts, setSubRowCounts] = useState<Record<string, number>>(
    () => prefillByKey.countByGroupKey
  );

  function getSubRowCount(groupKey: string) {
    return subRowCounts[groupKey] ?? 1;
  }

  // Lignes remises par le brouillon, par position dans la grille (vide tant qu'aucun brouillon n'est repris)
  const [lignesReprises, setLignesReprises] = useState<Record<string, LigneBrouillon>>({});

  // La ligne de depart de la grille : programme de l'historique charge, sinon vide
  function ligneDeBase(key: string, row: LigneRow): RowState {
    const prefill = prefillByKey.map.get(key);
    return prefill
      ? {
          zone: row.zone,
          chaine: row.chaine,
          machineId: row.machineId,
          articleId: prefill.article_id,
          produit: prefill.produit || "",
          produitTexte: articles.find((article) => article.id === prefill.article_id)?.label ?? "",
          typeArticle: prefill.type_article || "",
          qtCarton: prefill.qt_carton,
          vracAFabriquer: prefill.vrac_a_fabriquer,
          plateforme: prefill.plateforme || "",
          programe: prefill.programe || "",
          machineFabricationId: prefill.machine_fabrication_id ?? null,
        }
      : {
          zone: row.zone,
          chaine: row.chaine,
          machineId: row.machineId,
          articleId: null,
          produit: "",
          produitTexte: "",
          typeArticle: "",
          qtCarton: null,
          vracAFabriquer: null,
          plateforme: "",
          programe: "",
          machineFabricationId: null,
        };
  }

  function ensureRow(key: string, row: LigneRow) {
    if (!rowsRef.current[key]) {
      const reprise = lignesReprises[key];
      rowsRef.current[key] = {
        ...ligneDeBase(key, row),
        ...(reprise
          ? {
              chaine: reprise.chaine,
              machineId: reprise.machineId,
              articleId: reprise.articleId,
              produit: reprise.produit,
              produitTexte: reprise.produitTexte,
              typeArticle: reprise.typeArticle,
              plateforme: reprise.plateforme,
              programe: reprise.programe,
              machineFabricationId: reprise.machineFabricationId,
            }
          : {}),
      };
    }
  }

  function updateRow(key: string, partial: Partial<RowState>) {
    rowsRef.current[key] = { ...rowsRef.current[key], ...partial };
    planifierBrouillon();
  }

  // Etat des quantites par ligne. Une ligne qui n'a pas encore ete touchee part du programme de
  // l'historique charge (le vrac d'un programme enregistre compte comme saisi a la main) ou de la grille vide.
  const [etats, setEtats] = useState<Record<string, EtatLigne>>({});

  function etatInitial(key: string, row: LigneRow): EtatLigne {
    const reprise = lignesReprises[key];
    if (reprise) {
      return {
        machineId: reprise.machineId,
        articleId: reprise.articleId,
        vracInput: reprise.vracInput,
        vracManuel: reprise.vracManuel,
        machineFabricationId: reprise.machineFabricationId,
      };
    }
    return etatDeBase(key, row);
  }

  function etatDeBase(key: string, row: LigneRow): EtatLigne {
    const prefill = prefillByKey.map.get(key);
    const vracPrefill = prefill?.vrac_a_fabriquer != null ? String(prefill.vrac_a_fabriquer) : "";
    return {
      machineId: row.machineId,
      articleId: prefill?.article_id ?? null,
      vracInput: vracPrefill,
      vracManuel: vracPrefill !== "",
      machineFabricationId: prefill?.machine_fabrication_id ?? null,
    };
  }

  function changerEtat(key: string, row: LigneRow, partial: Partial<EtatLigne>) {
    setEtats((current) => ({ ...current, [key]: { ...(current[key] ?? etatInitial(key, row)), ...partial } }));
  }

  // Quantites de TOUTES les lignes affichees, calculees ensemble : les articles d'une meme chaine se
  // partagent ses 8 h (voir repartirJournee, lib/programme-auto-quantites.ts)
  const articleParId = useMemo(() => new Map(articles.map((article) => [article.id, article])), [articles]);
  const entreesRepartition: EntreeRepartition[] = [];
  zoneGroups.forEach((group, groupIndex) => {
    group.forEach((row, rowIndex) => {
      const groupKey = `${groupIndex}-${rowIndex}`;
      for (let subIndex = 0; subIndex < getSubRowCount(groupKey); subIndex++) {
        const key = `${groupKey}-${subIndex}`;
        const etat = etats[key] ?? etatInitial(key, row);
        entreesRepartition.push({
          key,
          machineConditionnementId: etat.machineId,
          article: etat.articleId != null ? articleParId.get(etat.articleId) ?? null : null,
          vracInput: etat.vracInput,
          vracManuel: etat.vracManuel,
          machineFabricationId: etat.machineFabricationId,
        });
      }
    });
  });
  const quantitesParLigne = repartirJournee(entreesRepartition, capacitesByMachineArticle);

  function addSubRow(groupKey: string) {
    setSubRowCounts((current) => ({ ...current, [groupKey]: getSubRowCount(groupKey) + 1 }));
  }

  function removeSubRow(groupKey: string, rowKey: string) {
    delete rowsRef.current[rowKey];
    setLignesReprises((current) => {
      const suite = { ...current };
      delete suite[rowKey];
      return suite;
    });
    setEtats((current) => {
      const suite = { ...current };
      delete suite[rowKey];
      return suite;
    });
    setSubRowCounts((current) => ({
      ...current,
      [groupKey]: Math.max(1, getSubRowCount(groupKey) - 1),
    }));
  }

  // BROUILLON : ce qui est ecrit reste apres une actualisation de la page (voir brouillon-programme.ts)
  const [repris, setRepris] = useState<"non" | "saisie" | "saisie-pendant-envoi">("non");
  const brouillonPret = useRef(false);
  const envoiEnCours = useRef(false);
  const attenteBrouillon = useRef<number | null>(null);

  // Ce qui differe de la grille de depart ; null quand rien n'est saisi
  function photographier(): Omit<BrouillonProgramme, "t"> | null {
    const lignes: Record<string, LigneBrouillon> = {};
    const nbLignes: Record<string, number> = {};
    zoneGroups.forEach((group, groupIndex) => {
      group.forEach((row, rowIndex) => {
        const groupKey = `${groupIndex}-${rowIndex}`;
        const nombre = getSubRowCount(groupKey);
        if (nombre !== (prefillByKey.countByGroupKey[groupKey] ?? 1)) nbLignes[cleChaine(row.zone, row.chaine)] = nombre;
        for (let rang = 0; rang < nombre; rang++) {
          const key = `${groupKey}-${rang}`;
          const saisie = rowsRef.current[key];
          if (!saisie) continue;
          const photo = (ligne: RowState, etat: EtatLigne): LigneBrouillon => ({
            machineId: ligne.machineId,
            chaine: ligne.chaine,
            articleId: ligne.articleId,
            produit: ligne.produit,
            produitTexte: ligne.produitTexte,
            typeArticle: ligne.typeArticle,
            plateforme: ligne.plateforme,
            programe: ligne.programe,
            machineFabricationId: ligne.machineFabricationId,
            vracInput: etat.vracInput,
            vracManuel: etat.vracManuel,
          });
          const actuelle = photo(saisie, etats[key] ?? etatInitial(key, row));
          if (JSON.stringify(actuelle) !== JSON.stringify(photo(ligneDeBase(key, row), etatDeBase(key, row)))) {
            lignes[cleLigne(row.zone, row.chaine, rang)] = actuelle;
          }
        }
      });
    });
    const rienSaisi =
      Object.keys(lignes).length === 0 &&
      Object.keys(nbLignes).length === 0 &&
      !jourDate &&
      !moisDate &&
      !anneeDate &&
      remarque === prefillRemarque;
    return rienSaisi
      ? null
      : { jour: jourDate, mois: moisDate, annee: anneeDate, remarque, nbLignes, lignes, envoi: envoiEnCours.current };
  }

  // La derniere version de photographier (elle lit l'etat de l'affichage en cours)
  const photographierRef = useRef(photographier);

  function sauvegarderBrouillon() {
    if (brouillonPret.current) garderBrouillonProgramme(cleBrouillon, photographierRef.current());
  }

  function planifierBrouillon() {
    if (attenteBrouillon.current !== null) window.clearTimeout(attenteBrouillon.current);
    attenteBrouillon.current = window.setTimeout(sauvegarderBrouillon, 150);
  }

  // Apres chaque affichage : la saisie a peut-etre change
  useEffect(() => {
    photographierRef.current = photographier;
    planifierBrouillon();
  });

  // Remet la grille comme dans le brouillon (ou comme au depart avec null) : les lignes sont reconstruites
  function reconstruireGrille(brouillon: BrouillonProgramme | null) {
    const reprises: Record<string, LigneBrouillon> = {};
    const nombres: Record<string, number> = { ...prefillByKey.countByGroupKey };
    if (brouillon) {
      zoneGroups.forEach((group, groupIndex) => {
        group.forEach((row, rowIndex) => {
          const groupKey = `${groupIndex}-${rowIndex}`;
          const nombre = brouillon.nbLignes[cleChaine(row.zone, row.chaine)];
          if (nombre) nombres[groupKey] = nombre;
          for (let rang = 0; rang < (nombres[groupKey] ?? 1); rang++) {
            const ligne = brouillon.lignes[cleLigne(row.zone, row.chaine, rang)];
            // Une machine qui n'est plus dans cette zone : la ligne n'est pas remise
            if (ligne && group.some((machine) => machine.machineId === ligne.machineId)) {
              reprises[`${groupKey}-${rang}`] = ligne;
            }
          }
        });
      });
    }
    rowsRef.current = {};
    setLignesReprises(reprises);
    setEtats({});
    setSubRowCounts(nombres);
    setJourDate(brouillon?.jour ?? "");
    setMoisDate(brouillon?.mois ?? "");
    setAnneeDate(brouillon?.annee ?? "");
    setRemarque(brouillon?.remarque ?? prefillRemarque);
    setResetKey((current) => current + 1);
  }

  // A l'ouverture : reprend le brouillon de cet appareil, puis garde chaque changement (aussi en quittant la page)
  useEffect(() => {
    const reprise = window.setTimeout(() => {
      const garde = lireBrouillonProgramme(cleBrouillon);
      if (garde) {
        envoiEnCours.current = garde.envoi;
        reconstruireGrille(garde);
        setRepris(garde.envoi ? "saisie-pendant-envoi" : "saisie");
      }
      brouillonPret.current = true;
    }, 0);
    const surDepart = () => sauvegarderBrouillon();
    const surVisibilite = () => {
      if (document.visibilityState === "hidden") sauvegarderBrouillon();
    };
    window.addEventListener("pagehide", surDepart);
    document.addEventListener("visibilitychange", surVisibilite);
    return () => {
      window.clearTimeout(reprise);
      sauvegarderBrouillon();
      brouillonPret.current = false;
      if (attenteBrouillon.current !== null) window.clearTimeout(attenteBrouillon.current);
      window.removeEventListener("pagehide", surDepart);
      document.removeEventListener("visibilitychange", surVisibilite);
    };
    // Une seule fois a l'ouverture : le tableau est recree quand la grille de depart change (voir page.tsx)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function repartirDeZero() {
    if (!window.confirm("Effacer tout ce qui est ecrit sur cette page ?")) return;
    envoiEnCours.current = false;
    reconstruireGrille(null);
    setRepris("non");
  }

  // "Dispatch" fait tout comme avant (Historique + Programme Dispatcher/
  // Ravitailleur). "Save" enregistre seulement dans l'Historique, sans
  // toucher au Dispatcher - pour poser un programme sans encore l'engager
  // en fabrication.
  function handleSave(withDispatch: boolean) {
    setMessage("");
    setErrorMessage("");
    setDispatchWarnings([]);

    if (!dateJour) {
      setErrorMessage("Choisis la date du programme avant d'enregistrer.");
      return;
    }

    if (dateRefusee) {
      setErrorMessage(messageDateSaisie());
      return;
    }

    // Qt carton et vrac enregistres = ceux affiches (repartirJournee), pas une copie ancienne : les articles
    // d'une meme chaine se partagent ses 8 h, donc une ligne peut changer quand une autre change.
    const payload = Object.entries(rowsRef.current).map(([key, row]) => {
      const quantites = quantitesParLigne.get(key);
      return {
        zone: row.zone,
        chaine: row.chaine,
        machine_id: row.machineId,
        article_id: row.articleId,
        produit: row.produit,
        type_article: row.typeArticle,
        qt_carton: quantites ? quantites.qtCarton : row.qtCarton,
        vrac_a_fabriquer: quantites ? quantites.vrac : row.vracAFabriquer,
        plateforme: row.plateforme,
        programe: row.programe,
        machine_fabrication_id: row.machineFabricationId,
      };
    });

    const formData = new FormData();
    formData.set("payload", JSON.stringify(payload));
    formData.set("date_jour", dateJour);
    formData.set("remarque", remarque);
    formData.set("with_dispatch", withDispatch ? "1" : "0");

    // Si la page est actualisee pendant l'enregistrement, le brouillon le dira (pour ne pas enregistrer 2 fois)
    envoiEnCours.current = true;
    sauvegarderBrouillon();
    const echec = (texte: string) => {
      envoiEnCours.current = false;
      setErrorMessage(texte);
      planifierBrouillon();
    };

    startTransition(async () => {
      try {
        const result = await saveProgrammeLigneBatchAction(formData);

        if (!result.ok) {
          echec(result.message);
          return;
        }
        // Enregistre : le brouillon n'a plus de raison d'etre (plus aucune sauvegarde avant de quitter la page)
        envoiEnCours.current = false;
        brouillonPret.current = false;
        garderBrouillonProgramme(cleBrouillon, null);

        setMessage(`Enregistre sous le code ${result.code}.`);
        setDispatchWarnings(result.warnings);
        rowsRef.current = {};
        setLignesReprises({});
        setEtats({});
        setSubRowCounts({});
        setJourDate("");
        setMoisDate("");
        setAnneeDate("");
        setRemarque(prefillRemarque);
        setRepris("non");
        setResetKey((current) => current + 1);
        // Dispatch redirige vers Ravitailleur, la ou le programme vient d'etre
        // reparti en lots ; Save redirige directement sur le programme (PL) qui
        // vient d'etre cree (Historique programme). La grille est reinitialisee
        // pour quand on revient. La redirection quitte la page avant que le
        // bandeau d'avertissement soit visible - une alerte le montre donc en
        // plus, juste avant de partir.
        if (withDispatch) {
          if (result.warnings.length > 0) {
            window.alert(result.warnings.join("\n"));
          }
          router.push("/ravitailleur-par-ligne");
        } else {
          router.push(`/historique-programme/${result.groupe_id}`);
        }
      } catch (error) {
        echec(error instanceof Error ? error.message : "Erreur pendant l'enregistrement.");
      }
    });
  }

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3 border-b border-slate-100 px-4 py-4">
        {repris !== "non" ? (
          <div className="flex w-full flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">
            <span>
              Ta saisie a ete retrouvee : ce que tu avais ecrit est remis. Rien n&apos;est enregistre tant que tu n&apos;as pas fait
              Save ou Dispatch.
              {repris === "saisie-pendant-envoi" ? (
                <span className="mt-1 block text-red-700">
                  Attention : un enregistrement etait en cours. Regarde l&apos;Historique programme avant de refaire Save ou Dispatch.
                </span>
              ) : null}
            </span>
            <button
              type="button"
              onClick={repartirDeZero}
              className="rounded-full border border-amber-300 bg-white px-4 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100"
            >
              Repartir de zero
            </button>
          </div>
        ) : null}
        <p className="w-full text-xs font-semibold text-slate-500">Ce programme est pour quel jour ?</p>
        <label className="grid gap-1 text-xs font-semibold text-slate-500">
          Jour
          <input
            type="number"
            min="1"
            max="31"
            placeholder="JJ"
            value={jourDate}
            onChange={(event) => setJourDate(event.target.value)}
            required
            className="w-20 rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none"
          />
        </label>
        <label className="grid gap-1 text-xs font-semibold text-slate-500">
          Mois
          <select
            value={moisDate}
            onChange={(event) => setMoisDate(event.target.value)}
            required
            className="rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none"
          >
            <option value="">-</option>
            {MOIS_OPTIONS.map((mois) => (
              <option key={mois.value} value={mois.value}>
                {mois.label}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs font-semibold text-slate-500">
          Annee
          <input
            type="number"
            min={bornesDate.min.slice(0, 4)}
            max={bornesDate.max.slice(0, 4)}
            placeholder="AAAA"
            value={anneeDate}
            onChange={(event) => setAnneeDate(event.target.value)}
            required
            className="w-24 rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none"
          />
        </label>
        {dateRefusee ? (
          <p className="text-xs font-semibold text-red-700">{messageDateSaisie()}</p>
        ) : dateJour ? (
          <p className="text-xs font-semibold text-emerald-700">
            Date choisie : {jourDate.padStart(2, "0")}{" "}
            {MOIS_OPTIONS.find((mois) => mois.value === moisDate)?.label} {anneeDate}
          </p>
        ) : null}
        <label className="grid min-w-[16rem] flex-1 gap-1 text-xs font-semibold text-slate-500">
          Remarque
          <input
            type="text"
            value={remarque}
            onChange={(event) => setRemarque(event.target.value)}
            placeholder="Ecris ici..."
            className="rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none"
          />
        </label>
        <button
          type="button"
          onClick={() => handleSave(false)}
          disabled={isPending}
          className="rounded-full border border-slate-200 px-6 py-2.5 text-sm font-semibold text-slate-700 transition hover:border-slate-400 disabled:opacity-60"
        >
          {isPending ? "Enregistrement..." : "Save"}
        </button>
        <button
          type="button"
          onClick={() => handleSave(true)}
          disabled={isPending}
          className="rounded-full bg-sky-700 px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-600 disabled:opacity-60"
        >
          {isPending ? "Enregistrement..." : "Dispatch"}
        </button>
        {errorMessage ? <p className="w-full text-sm font-semibold text-red-700">{errorMessage}</p> : null}
        {message ? <p className="w-full text-sm font-semibold text-emerald-700">{message}</p> : null}
        {dispatchWarnings.length > 0 ? (
          <ul className="w-full space-y-1 rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-800">
            {dispatchWarnings.map((warning, index) => (
              <li key={index}>{warning}</li>
            ))}
          </ul>
        ) : null}
      </div>

      <table className="min-w-full text-left text-sm">
        <thead className="bg-slate-50 text-slate-500">
          <tr>
            <th className="px-4 py-3 font-semibold">Zone</th>
            <th className="px-4 py-3 font-semibold">Machine Conditionnement</th>
            <th className="px-4 py-3 font-semibold">Type machine conditionnement</th>
            <th className="px-4 py-3 font-semibold">Type produit</th>
            <th className="px-4 py-3 font-semibold">Produit</th>
            <th className="px-4 py-3 font-semibold">Qt carton</th>
            <th className="px-4 py-3 font-semibold">Vrac a fabriquer</th>
            <th className="px-4 py-3 font-semibold">Machine Fabrication</th>
            <th className="px-4 py-3 font-semibold">Plateforme</th>
            <th className="px-4 py-3 font-semibold">Max possible</th>
            <th className="px-4 py-3 font-semibold">Programme</th>
            <th className="px-4 py-3 font-semibold">Actions</th>
          </tr>
        </thead>
        <tbody key={resetKey}>
          {/* eslint-disable-next-line react-hooks/refs -- la saisie est gardee dans une ref pour ne pas redessiner toute la grille a chaque frappe */}
          {zoneGroups.map((group, groupIndex) => (
            <Fragment key={`group-${groupIndex}`}>
              {groupIndex > 0 ? (
                <tr key={`divider-${groupIndex}`}>
                  <td colSpan={12} className="bg-slate-300 px-4 py-2" />
                </tr>
              ) : null}
              {group.flatMap((row, rowIndex) => {
                const groupKey = `${groupIndex}-${rowIndex}`;
                const subRowCount = getSubRowCount(groupKey);

                return Array.from({ length: subRowCount }).map((_, subIndex) => {
                  const key = `${groupKey}-${subIndex}`;
                  ensureRow(key, row);
                  const isLast = subIndex === subRowCount - 1;
                  const prefill = prefillByKey.map.get(key);
                  const reprise = lignesReprises[key];

                  return (
                    <ProgrammeRow
                      key={key}
                      zoneLabel={subIndex === 0 ? row.zone : ""}
                      zoneMachineOptions={group}
                      defaultMachine={
                        reprise ? group.find((machine) => machine.machineId === reprise.machineId) ?? row : row
                      }
                      canChangerMachine={canChangerMachine}
                      articles={articles}
                      fabricationMachines={fabricationMachines}
                      machineCapacites={capacitesByMachineArticle}
                      etat={etats[key] ?? etatInitial(key, row)}
                      quantites={
                        quantitesParLigne.get(key) ?? { vracInput: "", vrac: null, qtCarton: null, minutes: null }
                      }
                      onEtat={(partial) => changerEtat(key, row, partial)}
                      prefillTypeArticle={reprise ? reprise.typeArticle : prefill?.type_article}
                      prefillMachineFabricationId={reprise ? reprise.machineFabricationId : prefill?.machine_fabrication_id}
                      prefillPlateforme={reprise ? reprise.plateforme || null : prefill?.plateforme}
                      prefillProgramme={reprise ? reprise.programe : prefill?.programe}
                      texteProduitInitial={reprise?.produitTexte}
                      isLast={isLast}
                      subRowCount={subRowCount}
                      onAddSubRow={() => addSubRow(groupKey)}
                      onRemoveSubRow={() => removeSubRow(groupKey, key)}
                      onUpdate={(partial) => updateRow(key, partial)}
                    />
                  );
                });
              })}
            </Fragment>
          ))}
        </tbody>
      </table>

      <div className="flex flex-col gap-3 border-t border-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          {message ? <p className="text-sm font-semibold text-emerald-700">{message}</p> : null}
          {errorMessage ? <p className="text-sm font-semibold text-red-700">{errorMessage}</p> : null}
          {dispatchWarnings.length > 0 ? (
            <ul className="mt-1 space-y-1 rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-800">
              {dispatchWarnings.map((warning, index) => (
                <li key={index}>{warning}</li>
              ))}
            </ul>
          ) : null}
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => handleSave(false)}
            disabled={isPending}
            className="rounded-full border border-slate-200 px-6 py-3 text-sm font-semibold text-slate-700 transition hover:border-slate-400 disabled:opacity-60"
          >
            {isPending ? "Enregistrement..." : "Save"}
          </button>
          <button
            type="button"
            onClick={() => handleSave(true)}
            disabled={isPending}
            className="rounded-full bg-sky-700 px-6 py-3 text-sm font-semibold text-white transition hover:bg-sky-600 disabled:opacity-60"
          >
            {isPending ? "Enregistrement..." : "Dispatch"}
          </button>
        </div>
      </div>
    </div>
  );
}
