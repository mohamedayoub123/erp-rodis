"use server";

import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase-server";
import { canDeletePageUser, canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { logAudit } from "@/lib/audit-log";
import {
  SQL_MACHINES_IDENTIQUES,
  calculerGroupes,
  machinesIdentiquesDisponible,
  membresDuGroupe,
  produitsAEcrire,
  cleNomProduit,
  fichesEnDouble,
  type MachineGroupe,
  type ProduitMachine,
} from "@/lib/machines-identiques";
import { lireCapacite, lireLimitesKg, type EtatMinMax } from "@/lib/machine-capacite";
import { cadenceCommeCapacite, ecrireCadences } from "@/lib/cadence-capacite";

function toNumberOrNull(value: FormDataEntryValue | null) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

// Plusieurs types de produit possibles par machine (checkboxes, meme nom de
// champ "type_produit" repete) - tableau vide range en NULL, pas en [].
function toTypeProduitsArray(formData: FormData) {
  const values = formData.getAll("type_produit").map((v) => String(v).trim()).filter(Boolean);
  return values.length > 0 ? values : null;
}

// Une machine peut dependre de plusieurs machines Energie a la fois (meme
// convention que type_produit ci-dessus - checkboxes, meme nom de champ
// repete).
function toEnergieMachineIdsArray(formData: FormData) {
  const values = formData
    .getAll("energie_machine_ids")
    .map((v) => Number(String(v).trim()))
    .filter((v) => Number.isFinite(v) && v > 0);
  return values.length > 0 ? values : null;
}

export async function createMachineAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "machines"))) {
    throw new Error("Cet utilisateur ne peut pas ajouter de machine.");
  }

  const nom = String(formData.get("nom") || "").trim();
  if (!nom) {
    throw new Error("Le nom de la machine est obligatoire.");
  }

  const { error } = await supabaseServer.from("machines").insert({
    nom,
    zone: String(formData.get("zone") || "").trim() || null,
    type: String(formData.get("type") || "").trim() || null,
    type_produit: toTypeProduitsArray(formData),
    consommation_electrique_kw: toNumberOrNull(formData.get("consommation_electrique_kw")),
    consommation_gaz_litres_heure: toNumberOrNull(formData.get("consommation_gaz_litres_heure")),
    consommation_gasoil_litres_heure: toNumberOrNull(formData.get("consommation_gasoil_litres_heure")),
    energie_machine_ids: toEnergieMachineIdsArray(formData),
  });

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath("/production/machines");
}

export async function updateMachineAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "machines"))) {
    throw new Error("Cet utilisateur ne peut pas modifier de machine.");
  }

  const id = Number(String(formData.get("id") || "0"));
  const nom = String(formData.get("nom") || "").trim();

  if (!id || !nom) {
    throw new Error("Machine invalide.");
  }

  const { error } = await supabaseServer
    .from("machines")
    .update({
      nom,
      zone: String(formData.get("zone") || "").trim() || null,
      type: String(formData.get("type") || "").trim() || null,
      type_produit: toTypeProduitsArray(formData),
      consommation_electrique_kw: toNumberOrNull(formData.get("consommation_electrique_kw")),
      consommation_gaz_litres_heure: toNumberOrNull(formData.get("consommation_gaz_litres_heure")),
      consommation_gasoil_litres_heure: toNumberOrNull(formData.get("consommation_gasoil_litres_heure")),
      energie_machine_ids: toEnergieMachineIdsArray(formData),
    })
    .eq("id", id);

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath("/production/machines");
}

export async function deleteMachineAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canDeletePageUser(currentUser, "machines"))) {
    throw new Error("Cet utilisateur ne peut pas supprimer de machine.");
  }

  const id = Number(String(formData.get("id") || "0"));
  if (!id) {
    throw new Error("Machine introuvable.");
  }

  const { error } = await supabaseServer.from("machines").delete().eq("id", id);

  if (error) {
    // Code Postgres 23503 = violation de cle etrangere - une machine deja
    // citee dans un programme (machine_fabrication_id/conditionnement_id/
    // emballage_id, voir create_programmes.sql) ne peut pas etre supprimee
    // sans casser cet historique. Message clair au lieu de laisser
    // l'erreur brute Postgres remonter jusqu'a l'ecran d'erreur generique.
    if (error.code === "23503") {
      throw new Error(
        "Cette machine est deja utilisee dans un ou plusieurs programmes de production - impossible de la supprimer."
      );
    }
    throw new Error(error.message);
  }

  revalidatePath("/production/machines");
}

// Min / Max (kg d'un batch) ecrits sur une machine de Fabrication : valables pour tous ses produits (voir
// lib/machine-capacite.ts), recopies sur ses machines identiques. Les erreurs reviennent comme message : une
// exception serait remplacee par une page d'erreur generique en production.
export async function updateMachineMinMaxAction(_etat: EtatMinMax, formData: FormData): Promise<EtatMinMax> {
  try {
    const currentUser = await getCurrentStockUser();

    if (!(await canWritePageUser(currentUser, "machines"))) {
      return { ok: false, message: "Cet utilisateur ne peut pas modifier les machines." };
    }

    const id = Number(String(formData.get("id") || "0"));
    if (!id) return { ok: false, message: "Machine invalide." };

    const saisie = lireLimitesKg(formData.get("capacite_min"), formData.get("capacite_max"));
    if (!saisie.ok) return saisie;

    const identiques = await idsMachinesIdentiques(id);
    const ids = [id, ...identiques];

    const { data, error: lectureError } = await supabaseServer
      .from("machines")
      .select("id, nom, type, capacite_min, capacite_max")
      .in("id", ids);
    if (lectureError) return { ok: false, message: lectureError.message };

    const machines = (data ?? []) as {
      id: number;
      nom: string;
      type: string | null;
      capacite_min: number | null;
      capacite_max: number | null;
    }[];
    const machine = machines.find((m) => m.id === id);
    if (!machine) return { ok: false, message: "Machine introuvable." };
    if (machine.type !== "Fabrication") {
      return { ok: false, message: "Le Min / Max en kg ne concerne que les machines de Fabrication." };
    }

    const { error } = await supabaseServer
      .from("machines")
      .update({ capacite_min: saisie.min, capacite_max: saisie.max })
      .in("id", ids);
    if (error) return { ok: false, message: error.message };

    const autres = machines.filter((m) => m.id !== id).map((m) => m.nom);
    await logAudit({
      utilisateur: currentUser,
      module: "Machines",
      action: "modification",
      cible: machine.nom,
      resume:
        `Min / Max d'un batch de ${machine.nom} : ${saisie.min ?? "-"} / ${saisie.max ?? "-"} kg` +
        (autres.length > 0 ? ` (aussi sur les machines identiques : ${autres.join(", ")})` : ""),
      avant: { machines: machines.map((m) => ({ id: m.id, capacite_min: m.capacite_min, capacite_max: m.capacite_max })) },
      apres: { machines: ids, capacite_min: saisie.min, capacite_max: saisie.max },
    });

    revalidatePath("/production/machines");
    for (const machineId of ids) revalidatePath(`/production/machines/${machineId}`);
    revalidatePath("/programe-par-ligne");

    return { ok: true, message: autres.length > 0 ? `Enregistre, aussi sur ${autres.join(", ")}.` : "Enregistre." };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Erreur pendant l'enregistrement." };
  }
}

async function lireProduitsMachines(machineIds: number[]): Promise<{ article_id: number }[]> {
  const lignes: { article_id: number }[] = [];
  for (let debut = 0; ; debut += 1000) {
    const { data, error } = await supabaseServer
      .from("machine_produits")
      .select("article_id")
      .in("machine_id", machineIds)
      .order("id", { ascending: true })
      .range(debut, debut + 999);
    if (error) throw new Error(error.message);
    lignes.push(...((data ?? []) as { article_id: number }[]));
    if ((data ?? []).length < 1000) return lignes;
  }
}

async function nomsDesProduits(lignes: { article_id: number }[]): Promise<Map<number, string>> {
  const ids = [...new Set(lignes.map((ligne) => ligne.article_id))];
  const noms = new Map<number, string>();
  for (let debut = 0; debut < ids.length; debut += 200) {
    const { data, error } = await supabaseServer.from("articles").select("id, nom_article").in("id", ids.slice(debut, debut + 200));
    if (error) throw new Error(error.message);
    for (const article of (data ?? []) as { id: number; nom_article: string | null }[]) noms.set(article.id, article.nom_article ?? "");
  }
  return noms;
}

export async function addMachineProduitAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "machines"))) {
    throw new Error("Cet utilisateur ne peut pas ajouter de produit.");
  }

  const machineId = Number(String(formData.get("machine_id") || "0"));
  const articleId = Number(String(formData.get("article_id") || "0"));

  if (!machineId || !articleId) {
    throw new Error("Choisis un produit avant d'ajouter.");
  }

  const valeurs = {
    temps_minutes: toNumberOrNull(formData.get("temps_minutes")),
    capacite: toNumberOrNull(formData.get("capacite")),
    capacite_min: toNumberOrNull(formData.get("capacite_min")),
    capacite_max: toNumberOrNull(formData.get("capacite_max")),
  };

  // Chaine de conditionnement sans capacite ecrite : la cadence de l'article
  if (valeurs.capacite === null) {
    const [{ data: machine }, { data: article }] = await Promise.all([
      supabaseServer.from("machines").select("type").eq("id", machineId).maybeSingle(),
      supabaseServer.from("articles").select("cadence").eq("id", articleId).maybeSingle(),
    ]);
    if ((machine as { type: string | null } | null)?.type === "Conditionnement") {
      valeurs.capacite = cadenceCommeCapacite((article as { cadence: number | null } | null)?.cadence);
    }
  }

  // Le produit (avec ses valeurs) est ecrit en meme temps sur toutes les machines identiques de celle-ci
  const identiques = await idsMachinesIdentiques(machineId);
  const machineIds = [machineId, ...identiques];

  // Deja sur la chaine sous une autre fiche (meme nom) : on ne le met pas deux fois
  const dejaLa = await nomsDesProduits(await lireProduitsMachines(machineIds));
  const nomAjoute = await nomsDesProduits([{ article_id: articleId }]);
  const cle = cleNomProduit(nomAjoute.get(articleId));
  if (cle && [...dejaLa].some(([id, nom]) => id !== articleId && cleNomProduit(nom) === cle)) {
    throw new Error("Ce produit est deja sur la chaine (sous une autre fiche du meme nom).");
  }

  const { error } = await supabaseServer.from("machine_produits").upsert(
    machineIds.map((id) => ({ machine_id: id, article_id: articleId, ...valeurs })),
    { onConflict: "machine_id,article_id" }
  );

  if (error) {
    throw new Error(error.message);
  }

  for (const id of machineIds) revalidatePath(`/production/machines/${id}`);
}

// "Valider les capacites" de la page d'une chaine : seules les cases modifiees arrivent. La meme valeur est ecrite sur les
// machines identiques qui ont deja le produit (une capacite n'ajoute jamais un produit sur une chaine).
export async function updateCapacitesProduitsAction(_etat: EtatMinMax, formData: FormData): Promise<EtatMinMax> {
  try {
    const currentUser = await getCurrentStockUser();
    if (!(await canWritePageUser(currentUser, "machines"))) {
      return { ok: false, message: "Cet utilisateur ne peut pas modifier les capacites." };
    }

    const machineId = Number(String(formData.get("machine_id") || "0"));
    const saisies = JSON.parse(String(formData.get("changements") || "[]")) as { id: number; capacite: string }[];
    if (!machineId || !Array.isArray(saisies) || saisies.length === 0) return { ok: false, message: "Rien a enregistrer." };

    const [{ data: machineData }, { data: lignesData, error: lectureError }] = await Promise.all([
      supabaseServer.from("machines").select("nom, zone, type").eq("id", machineId).maybeSingle(),
      supabaseServer.from("machine_produits").select("id, article_id, capacite").eq("machine_id", machineId),
    ]);
    if (lectureError) return { ok: false, message: lectureError.message };
    const machine = machineData as { nom: string; zone: string | null; type: string | null } | null;
    const conditionnement = machine?.type === "Conditionnement";
    const lignes = new Map(((lignesData ?? []) as { id: number; article_id: number; capacite: number | null }[]).map((l) => [l.id, l]));

    // Tout est verifie avant d'ecrire quoi que ce soit
    const parValeur = new Map<number | null, number[]>();
    const avant: { article_id: number; capacite: number | null }[] = [];
    for (const saisie of saisies) {
      const ligne = lignes.get(Number(saisie.id));
      if (!ligne) return { ok: false, message: "Un produit a ete retire entre-temps : actualise la page." };
      const capacite = lireCapacite(saisie.capacite);
      if (capacite !== null && Number.isNaN(capacite)) {
        return { ok: false, message: `La capacite doit etre un nombre plus grand que 0 (ou vide) : "${saisie.capacite}" n'est pas accepte.` };
      }
      if (conditionnement && capacite !== null && cadenceCommeCapacite(capacite) === null) {
        return { ok: false, message: `"${saisie.capacite}" : la cadence est en pieces par minute (200 au maximum).` };
      }
      parValeur.set(capacite, [...(parValeur.get(capacite) ?? []), ligne.article_id]);
      avant.push({ article_id: ligne.article_id, capacite: ligne.capacite });
    }

    const identiques = await idsMachinesIdentiques(machineId);
    const ids = [machineId, ...identiques];
    for (const [capacite, articleIds] of parValeur) {
      const { error } = await supabaseServer
        .from("machine_produits")
        .update({ capacite })
        .in("machine_id", ids)
        .in("article_id", articleIds);
      if (error) return { ok: false, message: error.message };
    }

    // Capacite = cadence : la valeur va aussi sur la fiche de l'article (une case videe ne change pas la cadence)
    const cadencesAvant: { article_id: number; cadence: number | null }[] = [];
    if (conditionnement) {
      for (const [capacite, articleIds] of parValeur) {
        if (capacite === null) continue;
        const { erreur, avant: anciennes } = await ecrireCadences(articleIds, capacite);
        cadencesAvant.push(...anciennes);
        if (erreur) return { ok: false, message: `Capacite enregistree, mais pas la cadence de l'article : ${erreur}` };
      }
      if (cadencesAvant.length > 0) revalidatePath("/articles/produit-fini");
    }

    const nom = `${machine?.nom ?? `#${machineId}`}${machine?.zone ? ` (${machine.zone})` : ""}`;
    await logAudit({
      utilisateur: currentUser,
      module: "Machines",
      action: "modification",
      cible: nom,
      resume:
        `Capacite de ${saisies.length} produit(s) sur ${nom}` +
        (identiques.length > 0 ? ` (et ${identiques.length} machine(s) identique(s))` : "") +
        (cadencesAvant.length > 0 ? `, cadence de ${cadencesAvant.length} article(s) mise a jour` : ""),
      avant: { machine: machineId, produits: avant, cadences: cadencesAvant },
      apres: { machines: ids, produits: [...parValeur].map(([capacite, articles]) => ({ capacite, articles })) },
    });

    for (const id of ids) revalidatePath(`/production/machines/${id}`);
    revalidatePath("/programe-par-ligne");

    return {
      ok: true,
      message:
        `${saisies.length} capacite(s) enregistree(s)` +
        (identiques.length > 0 ? `, aussi sur les ${identiques.length} machine(s) identique(s)` : "") +
        (cadencesAvant.length > 0 ? `, et dans la cadence de ${cadencesAvant.length} article(s).` : "."),
    };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Erreur pendant l'enregistrement." };
  }
}

export async function deleteMachineProduitAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canDeletePageUser(currentUser, "machines"))) {
    throw new Error("Cet utilisateur ne peut pas supprimer de produit.");
  }

  const id = Number(String(formData.get("id") || "0"));
  const machineId = Number(String(formData.get("machine_id") || "0"));

  if (!id) {
    throw new Error("Produit introuvable.");
  }

  // Retirer un produit d'une machine le retire aussi de ses machines identiques (sinon elles ne seraient
  // plus identiques). On relit la ligne en base : machine et produit viennent d'elle, pas du formulaire.
  const { data: ligneData } = await supabaseServer
    .from("machine_produits")
    .select("machine_id, article_id")
    .eq("id", id)
    .maybeSingle();
  const ligne = ligneData as { machine_id: number; article_id: number } | null;
  const identiques = ligne ? await idsMachinesIdentiques(ligne.machine_id) : [];

  const { error } =
    ligne && identiques.length > 0
      ? await supabaseServer
          .from("machine_produits")
          .delete()
          .eq("article_id", ligne.article_id)
          .in("machine_id", [ligne.machine_id, ...identiques])
      : await supabaseServer.from("machine_produits").delete().eq("id", id);

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath(`/production/machines/${machineId}`);
  for (const autre of identiques) revalidatePath(`/production/machines/${autre}`);
}

// Machines identiques a une machine (sans elle) : vide tant que le SQL n'est pas execute ou si la
// machine n'a pas de groupe.
async function idsMachinesIdentiques(machineId: number): Promise<number[]> {
  if (!(await machinesIdentiquesDisponible())) return [];
  const { data: machineData } = await supabaseServer
    .from("machines")
    .select("id, type, groupe_identique_id")
    .eq("id", machineId)
    .maybeSingle();
  const machine = machineData as MachineGroupe | null;
  if (!machine || machine.groupe_identique_id === null) return [];

  const { data } = await supabaseServer
    .from("machines")
    .select("id, type, groupe_identique_id")
    .eq("groupe_identique_id", machine.groupe_identique_id);
  return membresDuGroupe((data ?? []) as MachineGroupe[], machineId);
}

// Section "Machines identiques" de la page d'une machine : on coche les machines identiques (du meme
// type). Elles rejoignent le groupe de la machine (identique a une identique = identique), puis les
// produits de tout le groupe sont mis en commun : chaque machine recoit ceux qui lui manquent, et si
// cette machine-ci a deja le produit, ses valeurs gagnent sur les autres. Decocher une machine la sort
// du groupe sans rien lui retirer. Ensuite ajouter / retirer un produit se fait sur tout le groupe.
export async function updateMachinesIdentiquesAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "machines"))) {
    throw new Error("Cet utilisateur ne peut pas modifier les machines identiques.");
  }
  if (!(await machinesIdentiquesDisponible())) {
    throw new Error(`Les machines identiques ne sont pas encore activees : lance d'abord ${SQL_MACHINES_IDENTIQUES} dans Supabase.`);
  }

  const machineId = Number(String(formData.get("machine_id") || "0"));
  if (!machineId) {
    throw new Error("Machine invalide.");
  }
  const choisis = formData
    .getAll("identique_id")
    .map((v) => Number(String(v).trim()))
    .filter((v) => Number.isFinite(v) && v > 0);

  const { data: machinesData, error: lectureError } = await supabaseServer
    .from("machines")
    .select("id, nom, type, groupe_identique_id");
  if (lectureError) {
    throw new Error(lectureError.message);
  }
  const machines = (machinesData ?? []) as (MachineGroupe & { nom: string })[];
  if (!machines.some((m) => m.id === machineId)) {
    throw new Error("Machine introuvable.");
  }

  const { changements, groupe, retires } = calculerGroupes(machines, machineId, choisis);

  // Un seul update par numero de groupe (pas une requete par machine)
  const parGroupe = new Map<number | null, number[]>();
  for (const changement of changements) {
    parGroupe.set(changement.groupe, [...(parGroupe.get(changement.groupe) ?? []), changement.id]);
  }
  for (const [numero, ids] of parGroupe) {
    const { error } = await supabaseServer.from("machines").update({ groupe_identique_id: numero }).in("id", ids);
    if (error) {
      throw new Error(error.message);
    }
  }

  // Mise en commun des produits du groupe (machine courante = source qui gagne en cas de valeurs differentes)
  let produitsCopies = 0;
  if (groupe.length >= 2) {
    // Page apres page : un groupe de chaines depasse facilement les 1000 lignes d'une seule reponse
    const produitsGroupe: ProduitMachine[] = [];
    for (let debut = 0; ; debut += 1000) {
      const { data, error: produitsError } = await supabaseServer
        .from("machine_produits")
        .select("machine_id, article_id, temps_minutes, capacite, capacite_min, capacite_max")
        .in("machine_id", groupe)
        .order("id", { ascending: true })
        .range(debut, debut + 999);
      if (produitsError) {
        throw new Error(produitsError.message);
      }
      produitsGroupe.push(...((data ?? []) as ProduitMachine[]));
      if ((data ?? []).length < 1000) break;
    }
    // Deux fiches du meme produit dans le groupe : une seule reste, l'autre est retiree des chaines du groupe
    const enTrop = fichesEnDouble(produitsGroupe, machineId, await nomsDesProduits(produitsGroupe));
    if (enTrop.size > 0) {
      const retirees = produitsGroupe.filter((p) => enTrop.has(p.article_id));
      const { error } = await supabaseServer
        .from("machine_produits")
        .delete()
        .in("machine_id", groupe)
        .in("article_id", [...enTrop]);
      if (error) {
        throw new Error(error.message);
      }
      await logAudit({
        utilisateur: currentUser,
        module: "Machines",
        action: "suppression",
        cible: machines.find((m) => m.id === machineId)?.nom ?? `#${machineId}`,
        resume: `Produit en double (2 fiches du meme nom) retire des chaines identiques : ${retirees.length} ligne(s)`,
        avant: { produits: retirees },
      });
    }
    const aEcrire = produitsAEcrire(produitsGroupe.filter((p) => !enTrop.has(p.article_id)), groupe, machineId);
    if (aEcrire.length > 0) {
      const { error } = await supabaseServer.from("machine_produits").upsert(aEcrire, { onConflict: "machine_id,article_id" });
      if (error) {
        throw new Error(error.message);
      }
    }
    produitsCopies = aEcrire.length;
  }

  // Le Min / Max (kg) ecrit sur cette machine arrive aussi sur le groupe ; si elle n'en a pas, les autres gardent les leurs
  let minMaxCopies = 0;
  if (groupe.length >= 2) {
    const { data: valeursData, error: valeursError } = await supabaseServer
      .from("machines")
      .select("id, capacite_min, capacite_max")
      .in("id", groupe);
    if (valeursError) {
      throw new Error(valeursError.message);
    }
    const valeurs = (valeursData ?? []) as { id: number; capacite_min: number | null; capacite_max: number | null }[];
    const source = valeurs.find((m) => m.id === machineId);
    if (source && (source.capacite_min != null || source.capacite_max != null)) {
      const aChanger = valeurs
        .filter((m) => m.capacite_min !== source.capacite_min || m.capacite_max !== source.capacite_max)
        .map((m) => m.id);
      if (aChanger.length > 0) {
        const { error } = await supabaseServer
          .from("machines")
          .update({ capacite_min: source.capacite_min, capacite_max: source.capacite_max })
          .in("id", aChanger);
        if (error) {
          throw new Error(error.message);
        }
      }
      minMaxCopies = aChanger.length;
    }
  }

  if (changements.length > 0 || produitsCopies > 0 || minMaxCopies > 0) {
    const nom = (id: number) => machines.find((m) => m.id === id)?.nom ?? `#${id}`;
    const autres = groupe.filter((id) => id !== machineId).map(nom);
    await logAudit({
      utilisateur: currentUser,
      module: "Machines",
      action: "modification",
      cible: nom(machineId),
      resume:
        `Machines identiques de ${nom(machineId)} : ${autres.length > 0 ? autres.join(", ") : "aucune"}` +
        (retires.length > 0 ? ` (retirees : ${retires.map(nom).join(", ")})` : "") +
        (produitsCopies > 0 ? ` - ${produitsCopies} produit(s) mis en commun` : "") +
        (minMaxCopies > 0 ? ` - Min / Max (kg) recopie sur ${minMaxCopies} machine(s)` : ""),
      avant: { groupes: changements.map((c) => ({ id: c.id, groupe_avant: machines.find((m) => m.id === c.id)?.groupe_identique_id ?? null })) },
      apres: { groupes: changements },
    });
  }

  revalidatePath("/production/machines");
  for (const id of new Set([machineId, ...groupe, ...retires])) revalidatePath(`/production/machines/${id}`);
}
