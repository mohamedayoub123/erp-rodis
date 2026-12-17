"use server";

import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase-server";
import { canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { logAudit } from "@/lib/audit-log";
import { suivreCadence, cadenceCommeCapacite } from "@/lib/cadence-capacite";
import { DEBUT_PLANIFICATION, remarquePlanification } from "@/lib/marque-recuperation";
import { performProgrammeLigneSave } from "@/app/programe-par-ligne/enregistrer-programme";
import { validateMachineTypeCompatibility } from "@/app/programe-par-ligne/controle-machines";
import type { PendingProgrammeRow } from "@/app/programe-par-ligne/types-dispatch";
import { fetchCapacitesMachines } from "@/lib/machine-capacite-server";
import { HEURES_PAR_JOUR, limitesDuLot, limitesMachineFabrication, type MachineCapacite } from "@/lib/machine-capacite";
import { repartirJournee, TOLERANCE_CARTON } from "@/lib/programme-auto-quantites";
import { typeAccepte } from "@/lib/machine-type-produit";
import { computeArticleFamilyKey } from "@/lib/article-code-family";
import { dateSaisieValide } from "@/lib/date-saisie";

export type EtatFiche = { ok: boolean; message: string };

// "A completer" de la page : les valeurs ecrites vont sur la fiche de l'article (les cases vides ne changent rien).
export async function completerArticleAction(_etat: EtatFiche, formData: FormData): Promise<EtatFiche> {
  try {
    const utilisateur = await getCurrentStockUser();
    if (!(await canWritePageUser(utilisateur, "articlesProduitFini"))) {
      return { ok: false, message: "Cet utilisateur ne peut pas modifier les articles." };
    }
    const articleId = Number(String(formData.get("article_id") || "0"));
    if (!articleId) return { ok: false, message: "Article invalide." };

    const colonneMax = formData.get("plateforme") === "A" ? "max_vrac_auto" : "vrac_max_manuel";
    const champs = [
      ["contenance", "contenance", "Contenance"],
      ["piece_par_carton", "piece_par_carton", "Pieces par carton"],
      ["cadence", "cadence", "Cadence"],
      ["min_vrac", "min_vrac", "Min vrac"],
      ["max_vrac", colonneMax, "Max vrac"],
    ] as const;
    const valeurs: Record<string, number> = {};
    for (const [champ, colonne, libelle] of champs) {
      const texte = String(formData.get(champ) ?? "").replace(/\s/g, "").replace(",", ".");
      if (!texte) continue;
      const nombre = Number(texte);
      if (!Number.isFinite(nombre) || nombre <= 0) return { ok: false, message: `${libelle} : ecris un nombre plus grand que 0.` };
      valeurs[colonne] = nombre;
    }
    if (valeurs.cadence !== undefined && cadenceCommeCapacite(valeurs.cadence) === null) {
      return { ok: false, message: "Cadence : en pieces par minute (200 au maximum)." };
    }
    if (Object.keys(valeurs).length === 0) return { ok: false, message: "Rien a enregistrer." };

    const { data: avantData, error: lectureError } = await supabaseServer
      .from("articles")
      .select("nom_article, contenance, piece_par_carton, cadence, min_vrac, max_vrac_auto, vrac_max_manuel")
      .eq("id", articleId)
      .maybeSingle();
    if (lectureError) return { ok: false, message: lectureError.message };
    const avant = avantData as (Record<string, number | null> & { nom_article: string | null }) | null;
    if (!avant) return { ok: false, message: "Article introuvable." };

    const { error } = await supabaseServer.from("articles").update(valeurs).eq("id", articleId);
    if (error) return { ok: false, message: error.message };
    const erreurCadence =
      valeurs.cadence !== undefined ? await suivreCadence(articleId, avant.cadence ?? null, valeurs.cadence) : null;

    await logAudit({
      utilisateur,
      module: "Articles",
      action: "modification",
      cible: String(avant.nom_article ?? articleId),
      resume: `Fiche completee depuis la Planification : ${Object.entries(valeurs).map(([k, v]) => `${k} = ${v}`).join(", ")}`,
      avant,
      apres: valeurs,
    });
    revalidatePath("/production/planification");
    revalidatePath("/articles/produit-fini");

    if (erreurCadence) return { ok: false, message: `Fiche enregistree, mais les chaines n'ont pas suivi la cadence : ${erreurCadence}` };
    return { ok: true, message: "Enregistre. Recalcule la proposition." };
  } catch (erreur) {
    return { ok: false, message: erreur instanceof Error ? erreur.message : "Enregistrement impossible." };
  }
}

export type LigneACreer = {
  machineId: number;
  articleId: number;
  cartons: number;
  vrac: number;
  fabricationId: number | null;
  plateforme: string;
  note: string | null;
};
export type JourACreer = { date: string; lignes: LigneACreer[] };
export type JourCree = { date: string; ok: boolean; message: string; code?: string; groupeId?: number };

// "Creer les PL" : un programme (PL) par journee, enregistre SANS Dispatch - le Dispatch reste a l'utilisateur.
export async function creerProgrammesAction(jours: JourACreer[]): Promise<{ ok: boolean; message: string; jours: JourCree[] }> {
  const resultats: JourCree[] = [];
  try {
    const utilisateur = await getCurrentStockUser();
    if (
      !(await canWritePageUser(utilisateur, "planificationAuto")) ||
      !(await canWritePageUser(utilisateur, "programeParLigne"))
    ) {
      return { ok: false, message: "Cet utilisateur ne peut pas creer de programme.", jours: resultats };
    }
    if (!Array.isArray(jours) || jours.length === 0) return { ok: false, message: "Rien a creer.", jours: resultats };

    // Noms, zones et types relus en base : jamais ceux envoyes par l'ecran
    const articleIds = [...new Set(jours.flatMap((jour) => jour.lignes.map((ligne) => ligne.articleId)))];
    const [{ data: articlesData, error: articlesError }, { data: machinesData, error: machinesError }] = await Promise.all([
      supabaseServer.from("articles").select("id, nom_article, type_article").in("id", articleIds),
      supabaseServer.from("machines").select("id, nom, zone, type"),
    ]);
    if (articlesError || machinesError) {
      return { ok: false, message: (articlesError || machinesError)!.message, jours: resultats };
    }
    const articles = new Map(
      ((articlesData ?? []) as { id: number; nom_article: string | null; type_article: string | null }[]).map((a) => [a.id, a])
    );
    const machines = new Map(
      ((machinesData ?? []) as { id: number; nom: string; zone: string | null; type: string | null }[]).map((m) => [m.id, m])
    );

    const aujourdhui = new Date().toISOString().slice(0, 10);
    for (const jour of [...jours].sort((a, b) => a.date.localeCompare(b.date))) {
      const echec = (message: string) => resultats.push({ date: jour.date, ok: false, message });
      if (!dateSaisieValide(jour.date) || jour.date < aujourdhui) {
        echec("Date invalide ou passee.");
        continue;
      }

      // Les lignes sans note d'abord : la page du PL affiche la remarque de la premiere ligne
      const triees = [...jour.lignes].sort((a, b) => Number(Boolean(a.note)) - Number(Boolean(b.note)));
      const rows: PendingProgrammeRow[] = [];
      let invalide = triees.length === 0;
      for (const ligne of triees) {
        const article = articles.get(ligne.articleId);
        const machine = machines.get(ligne.machineId);
        if (!article || !machine || machine.type !== "Conditionnement" || !(ligne.cartons > 0) || !(ligne.vrac > 0)) {
          invalide = true;
          break;
        }
        rows.push({
          zone: machine.zone || "-",
          chaine: machine.nom,
          machine_id: machine.id,
          machine_fabrication_id: ligne.fabricationId,
          article_id: article.id,
          produit: article.nom_article ?? "",
          type_article: article.type_article ?? "",
          qt_carton: Math.round(ligne.cartons),
          vrac_a_fabriquer: ligne.vrac,
          plateforme: ligne.plateforme,
          programe: "",
          remarque: remarquePlanification(jour.date, ligne.note ? String(ligne.note).slice(0, 200) : null),
        });
      }
      if (invalide) {
        echec("Lignes invalides : recalcule la proposition.");
        continue;
      }

      const { data: existantes, error: existantesError } = await supabaseServer
        .from("programme_lignes")
        .select("article_id, zone, chaine, qt_carton")
        .eq("date_jour", jour.date)
        .ilike("remarque", `${DEBUT_PLANIFICATION}%`);
      if (existantesError) {
        echec(existantesError.message);
        continue;
      }
      const cle = (l: { article_id: number | null; zone: string; chaine: string; qt_carton: number | null }) =>
        `${l.article_id}::${l.zone}::${l.chaine}::${l.qt_carton}`;
      const deja = new Set(((existantes ?? []) as Parameters<typeof cle>[0][]).map(cle));
      if (rows.some((row) => deja.has(cle(row)))) {
        echec("Deja cree pour cette journee : recalcule la proposition.");
        continue;
      }

      const incompatible = await validateMachineTypeCompatibility(rows);
      if (incompatible) {
        echec(incompatible);
        continue;
      }

      const zonesChaines = [...new Map(rows.map((r) => [`${r.zone}::${r.chaine}`, { zone: r.zone, chaine: r.chaine }])).values()];
      const cree = await performProgrammeLigneSave(rows, zonesChaines, jour.date, utilisateur, remarquePlanification(jour.date, null), false);
      resultats.push({ date: jour.date, ok: true, message: `${cree.code} cree`, code: cree.code, groupeId: cree.groupe_id });
      await logAudit({
        utilisateur,
        module: "Planification",
        action: "creation",
        cible: cree.code,
        resume: `${cree.code} cree par la planification automatique : ${rows.length} ligne(s) pour le ${jour.date}`,
        apres: { groupe_id: cree.groupe_id, date: jour.date, lignes: rows.length },
      });
    }

    revalidatePath("/production/planification");
    const reussis = resultats.filter((r) => r.ok).length;
    return {
      ok: reussis === resultats.length,
      message: `${reussis} PL cree(s)${reussis < resultats.length ? `, ${resultats.length - reussis} journee(s) refusee(s)` : ""}.`,
      jours: resultats,
    };
  } catch (erreur) {
    return { ok: false, message: erreur instanceof Error ? erreur.message : "Creation impossible.", jours: resultats };
  }
}

// Un article choisi a la main sur une chaine : ses quantites, calculees comme dans "Programme par ligne" (journee de 8 h de la chaine
// partagee avec les autres lignes, vrac arrondi en batchs entiers puis par 50 kg) et la machine de Fabrication de son habitude.
export type ArticleChoisi = {
  articleId: number;
  nom: string;
  type: string;
  cartons: number;
  vrac: number;
  note: string | null;
  minutes: number;
  cartonsPossibles: number;
  fabricationId: number | null;
  plateforme: string;
  cleVrac: string;
  kgCarton: number;
  vracMin: number | null;
  vracMax: number | null;
};

const ILYA_270_JOURS = () => new Date(Date.now() - 270 * 86400000).toISOString().slice(0, 10);

// minutesOccupees : ce que les autres lignes (et les programmes deja enregistres) prennent deja sur cette chaine ce jour-la.
// Calcul seulement : rien n'est ecrit en base.
export async function proposerArticleAction(entree: {
  machineId: number;
  articleId: number;
  minutesOccupees: number;
}): Promise<{ ok: true; article: ArticleChoisi } | { ok: false; message: string }> {
  try {
    const utilisateur = await getCurrentStockUser();
    if (!(await canWritePageUser(utilisateur, "planificationAuto"))) {
      return { ok: false, message: "Cet utilisateur ne peut pas modifier la proposition." };
    }
    const machineId = Number(entree?.machineId);
    const articleId = Number(entree?.articleId);
    const minutesOccupees = Number.isFinite(Number(entree?.minutesOccupees)) ? Math.max(0, Number(entree.minutesOccupees)) : 0;
    if (!Number.isInteger(machineId) || !Number.isInteger(articleId) || machineId <= 0 || articleId <= 0) {
      return { ok: false, message: "Chaine ou article invalide." };
    }

    const [articleReponse, machinesReponse, capacitesLues] = await Promise.all([
      supabaseServer
        .from("articles")
        .select("id, nom_article, nature, type_article, gamme, contenance, piece_par_carton, cadence, vrac_article_id, min_vrac, max_vrac_auto, vrac_max_manuel")
        .eq("id", articleId)
        .maybeSingle(),
      supabaseServer.from("machines").select("id, nom, zone, type, type_produit"),
      fetchCapacitesMachines(),
    ]);
    if (articleReponse.error || machinesReponse.error) return { ok: false, message: (articleReponse.error || machinesReponse.error)!.message };
    const article = articleReponse.data as {
      id: number;
      nom_article: string | null;
      nature: string | null;
      type_article: string | null;
      gamme: string | null;
      contenance: number | null;
      piece_par_carton: number | null;
      cadence: number | null;
      vrac_article_id: number | null;
      min_vrac: number | null;
      max_vrac_auto: number | null;
      vrac_max_manuel: number | null;
    } | null;
    if (!article) return { ok: false, message: "Article introuvable." };
    const nom = String(article.nom_article ?? "").trim();
    const type = String(article.type_article ?? "").trim();
    if (String(article.nature ?? "").toLowerCase() === "vrac" || /plastique/i.test(type) || !nom) {
      return { ok: false, message: "Ce n'est pas un produit fini." };
    }

    type MachineLue = { id: number; nom: string; zone: string | null; type: string | null; type_produit: string[] | null };
    const machines = (machinesReponse.data ?? []) as MachineLue[];
    const chaine = machines.find((m) => m.id === machineId && m.type === "Conditionnement");
    if (!chaine) return { ok: false, message: "Chaine introuvable." };
    const accepte = (machine: MachineLue) => !machine.type_produit?.length || !type || typeAccepte(machine.type_produit, type);
    if (!accepte(chaine)) return { ok: false, message: `${chaine.nom} n'accepte pas ce type de produit (${type}).` };
    if (!(Number(article.contenance) > 0) || !(Number(article.piece_par_carton) > 0)) {
      return { ok: false, message: "Fiche article incomplete : contenance et pieces par carton a remplir." };
    }

    // Capacite de la chaine pour ce produit (a defaut : la cadence de l'article, comme la proposition) ; une fiche double du meme nom compte aussi
    const capacites = new Map<string, MachineCapacite>(capacitesLues.map((c) => [`${c.machineId}::${c.articleId}`, c]));
    const { data: memesData } = await supabaseServer.from("articles").select("id").eq("nom_article", article.nom_article);
    const idsMemeNom = ((memesData ?? []) as { id: number }[]).map((a) => a.id);
    const cle = `${machineId}::${article.id}`;
    if (!((capacites.get(cle)?.capacite ?? 0) > 0)) {
      const memeNom = idsMemeNom.map((id) => capacites.get(`${machineId}::${id}`)?.capacite ?? 0).find((valeur) => valeur > 0);
      const capacite = memeNom ?? cadenceCommeCapacite(article.cadence);
      if (capacite) capacites.set(cle, { machineId, articleId: article.id, capacite, capaciteMin: null, capaciteMax: null });
    }
    const capacite = capacites.get(cle)?.capacite ?? 0;
    if (!(capacite > 0)) return { ok: false, message: `${chaine.nom} n'a pas de capacite pour ce produit (Equipements ou cadence de l'article).` };

    // Machine de Fabrication : la derniere utilisee pour ce produit, sinon la premiere qui accepte son type
    const { data: habitudeData } = await supabaseServer
      .from("programme_lignes")
      .select("machine_fabrication_id, plateforme")
      .in("article_id", idsMemeNom.length > 0 ? idsMemeNom : [article.id])
      .not("machine_fabrication_id", "is", null)
      .gte("date_jour", ILYA_270_JOURS())
      .order("id", { ascending: false })
      .limit(1);
    const habitude = ((habitudeData ?? []) as { machine_fabrication_id: number | null; plateforme: string | null }[])[0];
    const fabrications = machines.filter((m) => m.type === "Fabrication").sort((a, b) => a.nom.localeCompare(b.nom, "fr", { numeric: true }));
    const habituelle = fabrications.find((m) => m.id === habitude?.machine_fabrication_id && accepte(m));
    const machineFabrication = habituelle ?? fabrications.find((m) => m.type_produit?.length && type && typeAccepte(m.type_produit, type));
    const fabricationId = machineFabrication?.id ?? null;
    const plateforme = (habituelle ? habitude?.plateforme : null) || (machineFabrication?.zone === "Automatique" ? "A" : "M");
    const limites = limitesDuLot(
      machineFabrication ? limitesMachineFabrication(capacites, machineFabrication.id, article.vrac_article_id, article.id) : null,
      { min: article.min_vrac, max: plateforme === "A" ? article.max_vrac_auto : article.vrac_max_manuel }
    );

    // Le calcul de "Programme par ligne" : la part de journee qui reste a cette chaine. Chaine pleine : une journee entiere, la page
    // signale alors la surcharge (il l'a choisi lui-meme).
    const articleQuantites = { id: article.id, contenance: article.contenance, piecePerCarton: article.piece_par_carton, vracArticleId: article.vrac_article_id };
    const calculer = (occupees: number) =>
      repartirJournee(
        [{ key: "ligne", machineConditionnementId: machineId, article: articleQuantites, vracInput: "", vracManuel: false, machineFabricationId: fabricationId }],
        capacites,
        new Map([[machineId, occupees]])
      ).get("ligne");
    let quantites = calculer(minutesOccupees);
    if (!quantites?.qtCarton || !quantites.vrac) quantites = calculer(0);
    if (!quantites?.qtCarton || !quantites.vrac) return { ok: false, message: "Aucune quantite possible sur cette chaine pour ce produit." };

    const piecesParCarton = Number(article.piece_par_carton);
    return {
      ok: true,
      article: {
        articleId: article.id,
        nom,
        type,
        cartons: quantites.qtCarton,
        vrac: quantites.vrac,
        note: null,
        minutes: quantites.minutes ?? (quantites.qtCarton * piecesParCarton) / capacite,
        cartonsPossibles: Math.floor((capacite * HEURES_PAR_JOUR * 60) / piecesParCarton + TOLERANCE_CARTON),
        fabricationId,
        plateforme,
        cleVrac: article.vrac_article_id ? `v${article.vrac_article_id}` : `f${computeArticleFamilyKey(nom, article.gamme)}`,
        kgCarton: Number(article.contenance) * piecesParCarton,
        vracMin: limites.min,
        vracMax: limites.max,
      },
    };
  } catch (erreur) {
    return { ok: false, message: erreur instanceof Error ? erreur.message : "Calcul impossible." };
  }
}
