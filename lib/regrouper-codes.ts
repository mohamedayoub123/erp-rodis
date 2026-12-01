import { supabaseServer } from "@/lib/supabase-server";
import { logAudit } from "@/lib/audit-log";
import { lignesDispatcherDuCode } from "@/lib/diviser-code-vrac";
import { lignesAvecLeCode, renommerCodeSurUneLigne } from "@/lib/renommer-code-ligne";
import { lireProgramme, partsDeLaLigne } from "@/lib/regroupement-lecture";
import { arrondi2, estRegroupe } from "@/lib/quantite-vrac-shared";
import {
  estUnRegroupement,
  groupesDuProgramme,
  modificationDeLaLigne,
  partsDuCode,
  planRegroupement,
  planSuppression,
  type ChangementRegroupement,
  type FaitsDuCode,
  type GroupeDuCode,
  type LigneProgramme,
  type NouvellesQuantites,
} from "@/lib/regroupement-shared";

// Ecritures du regroupement : un code porte par plusieurs lignes d'un programme (meme jour, meme vrac) = UN SEUL ordre de fabrication
// (voir lib/regroupement-shared.ts). Les cartons prevus ne changent jamais, les numeros de lot non plus.

export type CodeRegroupe = {
  groupeId: number;
  code: string;
  date: string | null;
  porteur: number;
  total: number;
  changements: ChangementRegroupement[];
};

export type Regroupement = {
  faits: CodeRegroupe[];
  laisses: { groupeId: number; code: string; raison: string }[];
  avertissements: string[];
};

const texte = (valeur: number | null) => (valeur === null ? "-" : valeur.toLocaleString("fr-FR", { maximumFractionDigits: 2 }));

type Modification = { ligneId: number; code: string; quantites: NouvellesQuantites };

// Ecrit les nouvelles quantites sur les lignes de programme (une ecriture par ligne, meme si plusieurs de ses codes changent). Si une ecriture
// echoue, celles deja faites sont remises.
async function ecrireLignes(lignes: Map<number, LigneProgramme>, modifications: Modification[]): Promise<string | null> {
  const nouvelles = new Map<number, LigneProgramme>();
  for (const { ligneId, code, quantites } of modifications) {
    const ligne = nouvelles.get(ligneId) ?? lignes.get(ligneId);
    if (!ligne) return `ligne ${ligneId} introuvable`;
    nouvelles.set(ligneId, { ...ligne, ...modificationDeLaLigne(ligne, code, quantites) });
  }
  const champs = (ligne: LigneProgramme) => ({
    numero_lot_detail: ligne.numero_lot_detail,
    vrac_a_fabriquer: ligne.vrac_a_fabriquer,
    qt_carton: ligne.qt_carton,
  });
  const ecrites: LigneProgramme[] = [];
  for (const [ligneId, nouvelle] of nouvelles) {
    const ancienne = lignes.get(ligneId)!;
    const { data, error } = await supabaseServer
      .from("programme_lignes")
      .update(champs(nouvelle))
      .eq("id", ligneId)
      .eq("numero_lot", ancienne.numero_lot ?? "")
      .select("id");
    if (error || (data ?? []).length !== 1) {
      for (const remise of ecrites) await supabaseServer.from("programme_lignes").update(champs(remise)).eq("id", remise.id);
      return error?.message ?? "la ligne a change entre-temps";
    }
    ecrites.push(ancienne);
  }
  // les lignes en memoire suivent, pour un traitement qui continue sur le meme programme
  for (const [ligneId, nouvelle] of nouvelles) lignes.set(ligneId, nouvelle);
  return null;
}

async function lireFaits(groupe: GroupeDuCode): Promise<{ faits: Map<number, FaitsDuCode>; erreur: string | null }> {
  const ids = groupe.membres.map((m) => m.ligne.id);
  const [vrac, rapports, termines] = await Promise.all([
    supabaseServer.from("production_vrac_entries").select("programme_ligne_id, code, quantite").in("programme_ligne_id", ids),
    supabaseServer.from("production_rapports").select("programme_ligne_id, code, utilisateur_test_labo, disposition_qualite").in("programme_ligne_id", ids),
    supabaseServer.from("production_code_termine").select("programme_ligne_id, code, stage").in("programme_ligne_id", ids),
  ]);
  const faits = new Map<number, FaitsDuCode>();
  for (const resultat of [vrac, rapports, termines]) if (resultat.error) return { faits, erreur: resultat.error.message };

  type Entree = {
    programme_ligne_id: number;
    code: string | null;
    quantite?: number | string | null;
    utilisateur_test_labo?: string | null;
    disposition_qualite?: string | null;
    stage?: string;
  };
  for (const { ligne } of groupe.membres) {
    const unSeulCode = (ligne.numero_lot || "").split(",").filter((c) => c.trim()).length === 1;
    const duCode = (resultat: { data: unknown }) =>
      ((resultat.data ?? []) as Entree[]).filter((e) => {
        const code = (e.code ?? "").trim();
        return e.programme_ligne_id === ligne.id && (code === groupe.code || (!code && unSeulCode));
      });
    const etapes = duCode(termines).map((e) => e.stage ?? "");
    // ancienne Fin programme Fabrication notee sur la ligne entiere
    if (unSeulCode && (ligne as { vrac_termine?: boolean | null }).vrac_termine) etapes.push("vrac");
    faits.set(ligne.id, {
      fabKg: duCode(vrac).reduce((total, e) => total + Number(e.quantite ?? 0), 0),
      testLabo: duCode(rapports).some((e) => Boolean((e.utilisateur_test_labo ?? "").trim())),
      qualite: duCode(rapports).map((e) => e.disposition_qualite ?? "").filter(Boolean),
      etapes,
    });
  }
  return { faits, erreur: null };
}

// Le PD (le dernier de chaque ligne) et le dispatcher en cours suivent : seule leur quantite de vrac change. Les lignes concernees sont cherchees
// avec les quantites d'AVANT.
async function preparerPd(
  lignes: Map<number, LigneProgramme>,
  code: string,
  changements: { ligneId: number; produit: string; avant: number | null; apres: number | null }[]
): Promise<{ suivis: { table: string; id: number; vrac: number | null; produit: string }[]; avertissements: string[] }> {
  const tables = [
    { table: "programme_dispatcher_history", colonne: "source_groupe_id", libelle: "Le PD", dernierSeulement: true },
    { table: "programme_dispatcher_lignes", colonne: "groupe_id", libelle: "Le dispatcher en cours", dernierSeulement: false },
  ] as const;
  const suivis: { table: string; id: number; vrac: number | null; produit: string }[] = [];
  const avertissements: string[] = [];
  for (const { table, colonne, libelle, dernierSeulement } of tables) {
    const pris = new Set<number>();
    for (const changement of changements) {
      if (changement.avant === changement.apres) continue;
      const ligne = lignes.get(changement.ligneId)!;
      const trouve = await lignesDispatcherDuCode(table, colonne, ligne, code, Number(changement.avant ?? 0), dernierSeulement);
      if (trouve.erreur) {
        avertissements.push(`${libelle} n'a pas pu etre lu : ${trouve.erreur}`);
        continue;
      }
      const libres = trouve.lignes.filter((r) => !pris.has(Number(r.id)));
      const retenues = dernierSeulement ? libres.slice(0, 1) : libres;
      if (retenues.length === 0 && table === "programme_dispatcher_history") {
        avertissements.push(`${libelle} : la ligne de ${changement.produit} (${code}) n'a pas ete retrouvee, il n'a pas change`);
      }
      for (const retenue of retenues) {
        pris.add(Number(retenue.id));
        suivis.push({ table, id: Number(retenue.id), vrac: changement.apres, produit: changement.produit });
      }
    }
  }
  return { suivis, avertissements };
}

// Regroupe les codes partages des programmes donnes (seules les lignes visibles au Dashboard : confirmees, non exclues, non terminees).
export async function regrouperMemesCodes(
  groupeIds: number[],
  options?: { simulation?: boolean; utilisateur?: string | null; codes?: string[] }
): Promise<Regroupement> {
  const resultat: Regroupement = { faits: [], laisses: [], avertissements: [] };
  for (const groupeId of [...new Set(groupeIds)].filter((id) => Number.isInteger(id) && id > 0)) {
    const programme = await lireProgramme(groupeId);
    if (programme.erreur) {
      resultat.avertissements.push(`programme ${groupeId} : ${programme.erreur}`);
      continue;
    }
    const visibles = programme.lignes.filter((l) => l.confirme_production === true && l.exclu_rapports !== true && !l.programme_termine);
    const lignes = new Map(visibles.map((l) => [l.id, l]));
    for (const trouve of groupesDuProgramme(visibles, programme.articles)) {
      if (options?.codes && !options.codes.includes(trouve.code)) continue;
      if (trouve.membres.filter((m) => Number(m.produit.vrac ?? 0) > 0).length < 2) continue;
      // les lignes comme elles sont maintenant (un autre code de la meme ligne a pu etre regroupe juste avant)
      const groupe = groupesDuProgramme([...lignes.values()], programme.articles).find(
        (g) => g.code === trouve.code && g.date === trouve.date && g.vracArticleId === trouve.vracArticleId
      )!;
      const laisser = (raison: string) => resultat.laisses.push({ groupeId, code: groupe.code, raison });
      const { faits, erreur } = await lireFaits(groupe);
      if (erreur) {
        laisser(erreur);
        continue;
      }
      const plan = planRegroupement(groupe, faits);
      if (plan.type === "rien") continue;
      if (plan.type === "refus") {
        laisser(plan.raison);
        continue;
      }
      const fait: CodeRegroupe = { groupeId, code: groupe.code, date: groupe.date, porteur: plan.porteur, total: plan.total, changements: plan.changements };
      if (options?.simulation) {
        resultat.faits.push(fait);
        continue;
      }

      const pd = await preparerPd(
        lignes,
        groupe.code,
        plan.changements.map((c) => ({ ligneId: c.ligneId, produit: c.produit, avant: c.avant.vrac, apres: c.apres.vrac }))
      );
      const echec = await ecrireLignes(
        lignes,
        plan.changements.map((c) => ({ ligneId: c.ligneId, code: groupe.code, quantites: c.apres }))
      );
      if (echec) {
        laisser(echec);
        continue;
      }
      resultat.avertissements.push(...pd.avertissements);
      for (const suivi of pd.suivis) {
        const { error } = await supabaseServer.from(suivi.table).update({ qt_vrac: suivi.vrac }).eq("id", suivi.id);
        if (error) resultat.avertissements.push(`${groupe.code} : le PD n'a pas pu etre mis a jour (${suivi.produit}) : ${error.message}`);
      }
      resultat.faits.push(fait);

      const porteur = plan.changements.find((c) => c.ligneId === plan.porteur);
      await logAudit({
        utilisateur: options?.utilisateur ?? "Automatique",
        module: "ProgrammeLignes",
        action: "modification",
        cible: groupe.code,
        resume:
          `Code ${groupe.code} regroupe en un seul ordre de fabrication : ${texte(plan.total)} kg sur ${porteur?.produit ?? `la ligne ${plan.porteur}`} ; ` +
          `les autres lignes du code passent a 0 kg et gardent leurs cartons`,
        avant: { code: groupe.code, lignes: plan.changements.map((c) => ({ ligneId: c.ligneId, produit: c.produit, ...c.avant })) },
        apres: { code: groupe.code, lignes: plan.changements.map((c) => ({ ligneId: c.ligneId, produit: c.produit, ...c.apres })) },
      });
    }
  }
  return resultat;
}

// A appeler apres une ecriture qui peut mettre un meme code sur plusieurs lignes (confirmation du PD, renommage d'un lot, division). Ne fait
// jamais echouer l'action en cours.
export async function regrouperApresEcriture(groupeIds: (number | null)[], utilisateur?: string | null): Promise<void> {
  try {
    const resultat = await regrouperMemesCodes(
      groupeIds.filter((id): id is number => id !== null),
      { utilisateur }
    );
    for (const laisse of resultat.laisses) console.warn(`Code ${laisse.code} (programme ${laisse.groupeId}) non regroupe : ${laisse.raison}`);
    for (const avertissement of resultat.avertissements) console.warn("Regroupement des codes :", avertissement);
  } catch (erreur) {
    console.error("Regroupement des codes impossible :", erreur instanceof Error ? erreur.message : erreur);
  }
}

// Avant de re-dispatcher un programme : chaque produit reprend son propre vrac (le Dispatch recalcule les codes d'apres les lignes)
export async function degrouperProgramme(groupeId: number): Promise<string | null> {
  const programme = await lireProgramme(groupeId);
  if (programme.erreur) return programme.erreur;
  const modifications: Modification[] = [];
  for (const groupe of groupesDuProgramme(programme.lignes, programme.articles)) {
    const membres = groupe.membres.map((m) => m.produit);
    if (groupe.invalide || !estUnRegroupement(membres)) continue;
    const parts = partsDuCode(membres);
    for (const membre of membres) {
      const propre = parts.get(membre.ligneId)?.propre;
      if (propre === null || propre === undefined) continue;
      modifications.push({ ligneId: membre.ligneId, code: groupe.code, quantites: { vrac: arrondi2(propre), cartons: membre.cartons, part: null } });
    }
  }
  if (modifications.length === 0) return null;
  return ecrireLignes(new Map(programme.lignes.map((l) => [l.id, l])), modifications);
}

// SUPPRESSION d'une ligne (ou de certains de ses codes) : lire AVANT de supprimer, puis appliquer la fonction retournee APRES une suppression
// reussie, pour que le vrac des produits qui restent soit toujours fabrique (et celui du produit supprime ne le soit plus). La suppression
// elle-meme n'est jamais bloquee : un ajustement impossible est note au journal.
export async function preparerSuppression(
  ligne: { id: number; groupe_id: number | null },
  codes: string[],
  utilisateur: string | null
): Promise<() => Promise<void>> {
  const rien = async () => {};
  if (ligne.groupe_id === null || codes.length === 0) return rien;
  const programme = await lireProgramme(ligne.groupe_id);
  if (programme.erreur) {
    console.error("Regroupement des codes : ajustement apres suppression impossible :", programme.erreur);
    return rien;
  }
  const ajustements = planSuppression(groupesDuProgramme(programme.lignes, programme.articles), ligne.id, codes);
  if (ajustements.length === 0) return rien;
  return async () => {
    const lignes = new Map(programme.lignes.map((l) => [l.id, l]));
    const avant = ajustements.map(({ ligneId, code }) => ({ ligneId, code, vrac: lignes.get(ligneId)?.vrac_a_fabriquer ?? null }));
    const echec = await ecrireLignes(lignes, ajustements);
    const detail = ajustements.map((a) => `${a.code} ligne ${a.ligneId} : ${texte(a.quantites.vrac)} kg a fabriquer`).join(" ; ");
    await logAudit({
      utilisateur: utilisateur ?? "Automatique",
      module: "ProgrammeLignes",
      action: "modification",
      cible: ajustements.map((a) => a.code).join(", "),
      resume: echec
        ? `ATTENTION : ligne ${ligne.id} supprimee mais le vrac des autres lignes du code n'a pas pu etre ajuste (${echec}) ; a faire avec le bouton Modifier : ${detail}`
        : `Apres la suppression sur la ligne ${ligne.id}, le vrac des autres lignes du code est ajuste : ${detail}`,
      avant,
      apres: ajustements,
    });
  };
}

// Code change depuis un ecran de Dispatch : a appeler AVANT de renommer la ligne (une ligne fabriquee par une autre sort du regroupement), puis
// la fonction retournee APRES (les lignes qu'elle fabrique prennent le nouveau code avec elle).
export async function renommerAvecLeRegroupement(
  ligne: { id: number; groupe_id: number | null },
  ancien: string,
  nouveau: string
): Promise<() => Promise<void>> {
  const regroupement = await preparerRenommageDUneLigne(ligne, ancien);
  if (regroupement.erreur) console.error("Regroupement des codes : renommage :", regroupement.erreur);
  return async () => {
    if (regroupement.suiveuses.length === 0) return;
    const { lignes, erreur } = await lignesAvecLeCode(ancien);
    if (erreur) console.error("Regroupement des codes : renommage :", erreur);
    const suiveuses = lignes.filter((l) => regroupement.suiveuses.includes(l.id));
    for (const suiveuse of suiveuses) {
      const resultat = await renommerCodeSurUneLigne(suiveuse, ancien, nouveau, lignes.filter((l) => l.id !== suiveuse.id));
      if (resultat.erreur) console.error(`Regroupement des codes : la ligne ${suiveuse.id} garde ${ancien} : ${resultat.erreur}`);
    }
  };
}

// RENOMMAGE d'un code sur UNE ligne : si cette ligne fabrique pour d'autres produits, eux aussi doivent changer de code (retourne leurs lignes) ;
// si elle est au contraire fabriquee par une autre, elle sort du regroupement avec son propre vrac.
export async function preparerRenommageDUneLigne(
  ligne: { id: number; groupe_id: number | null },
  code: string
): Promise<{ suiveuses: number[]; erreur: string | null }> {
  const { groupes, parts, erreur } = await partsDeLaLigne(ligne);
  if (erreur) return { suiveuses: [], erreur };
  const groupe = groupes.find((g) => g.code === code);
  const siennes = parts.get(code);
  if (!groupe || !siennes) return { suiveuses: [], erreur: null };
  const membres = groupe.membres.map((m) => m.produit);
  if (!estUnRegroupement(membres)) return { suiveuses: [], erreur: null };
  if (siennes.autres > 0) return { suiveuses: membres.filter((m) => m.ligneId !== ligne.id && estRegroupe(m)).map((m) => m.ligneId), erreur: null };

  const sienne = membres.find((m) => m.ligneId === ligne.id)!;
  if (!estRegroupe(sienne) || siennes.propre === null) return { suiveuses: [], erreur: null };
  const parTous = partsDuCode(membres);
  const porteur = membres.find((m) => (parTous.get(m.ligneId)?.autres ?? 0) > 0);
  if (!porteur) return { suiveuses: [], erreur: null };
  const retire = Math.min(siennes.propre, parTous.get(porteur.ligneId)!.autres);
  const resteAuPorteur = arrondi2(Number(porteur.vrac) - retire);
  const rendu = arrondi2(siennes.propre);
  const lignes = new Map(groupe.membres.map((m) => [m.ligne.id, m.ligne]));
  // le PD suit les 2 quantites (cherchees avant toute ecriture)
  const pd = await preparerPd(lignes, code, [
    { ligneId: porteur.ligneId, produit: porteur.produit, avant: porteur.vrac, apres: resteAuPorteur },
    { ligneId: ligne.id, produit: sienne.produit, avant: sienne.vrac, apres: rendu },
  ]);
  const echec = await ecrireLignes(lignes, [
    { ligneId: porteur.ligneId, code, quantites: { vrac: resteAuPorteur, cartons: porteur.cartons, part: parTous.get(porteur.ligneId)!.propre } },
    { ligneId: ligne.id, code, quantites: { vrac: rendu, cartons: sienne.cartons, part: null } },
  ]);
  if (echec) return { suiveuses: [], erreur: echec };
  for (const suivi of pd.suivis) {
    const { error } = await supabaseServer.from(suivi.table).update({ qt_vrac: suivi.vrac }).eq("id", suivi.id);
    if (error) console.error(`Regroupement des codes : le PD n'a pas pu etre mis a jour (${suivi.produit}) : ${error.message}`);
  }
  for (const avertissement of pd.avertissements) console.warn("Regroupement des codes :", avertissement);
  return { suiveuses: [], erreur: null };
}
