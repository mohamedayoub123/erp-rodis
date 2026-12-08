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
      if (!/^\d{4}-\d{2}-\d{2}$/.test(jour.date) || jour.date < aujourdhui) {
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
