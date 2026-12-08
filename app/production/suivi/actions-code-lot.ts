"use server";

// Tableau de bord : correction d'un numero de lot (administrateurs).

import { type ResultatRenommage, lignesAvecLeCode, codesDuTexte, decrireLigne, renommerCodeSurUneLigne } from "@/lib/renommer-code-ligne";
import { getCurrentStockUser, isAdminUser } from "@/lib/stock-auth";
import { preparerRenommageDUneLigne, regrouperApresEcriture } from "@/lib/regrouper-codes";
import { cascadeRenameProductionCode } from "./renommer-code-partout";
import { logAudit } from "@/lib/audit-log";
import { revalidateSuiviPages } from "./rafraichir";

// Correction manuelle du numero de lot d'un code deja dispatche (ex: typo
// venu du Dispatcher) - reservee aux comptes admin (isAdminUser), pas au
// simple droit d'ecriture du Dashboard deja accorde a plusieurs employes
// pour la saisie de production. Code present sur d'autres lignes : rien n'est
// change tant que la personne n'a pas choisi "portee" (cette ligne seulement
// ou toutes les lignes). Les refus sont renvoyes (un throw n'affiche qu'un
// texte generique en production).
export async function renameLotCodeAction(formData: FormData): Promise<ResultatRenommage> {
  const currentUser = await getCurrentStockUser();
  if (!isAdminUser(currentUser)) {
    return { erreur: "Seul un compte administrateur peut modifier le numero de lot." };
  }

  const ligneId = Number(String(formData.get("ligne_id") || "0"));
  const oldCode = String(formData.get("old_code") || "").trim();
  const newCode = String(formData.get("new_code") || "").trim();
  const portee = String(formData.get("portee") || "");

  if (!ligneId || !oldCode || !newCode || oldCode === newCode) return null;

  const { lignes, erreur } = await lignesAvecLeCode(oldCode);
  if (erreur) return { erreur };
  const ligne = lignes.find((autre) => autre.id === ligneId);
  if (!ligne) {
    return { erreur: "Ce code n'existe plus sur cette ligne (page pas a jour, recharge-la)." };
  }
  if (codesDuTexte(ligne.numero_lot).includes(newCode)) {
    return { erreur: "Ce numero de lot est deja utilise sur cette meme ligne." };
  }

  const autres = lignes.filter((autre) => autre.id !== ligneId);
  if (autres.length > 0 && portee !== "ligne" && portee !== "toutes") {
    return { choix: { nouveau: newCode, autres: autres.map(decrireLigne) } };
  }

  const uneSeuleLigne = autres.length > 0 && portee === "ligne";
  const avertissements: string[] = [];
  // code regroupe : les lignes que celle-ci fabrique changent de code avec elle
  let suiveuses: typeof lignes = [];
  if (uneSeuleLigne) {
    const regroupement = await preparerRenommageDUneLigne(ligne, oldCode);
    if (regroupement.erreur) return { erreur: regroupement.erreur };
    // relues : une ligne qui sort d'un regroupement vient de reprendre son propre vrac
    const relecture = await lignesAvecLeCode(oldCode);
    if (relecture.erreur) return { erreur: relecture.erreur };
    const aJour = relecture.lignes.find((autre) => autre.id === ligneId);
    if (!aJour) return { erreur: "La ligne a change entre-temps. Recharge la page." };
    suiveuses = relecture.lignes.filter((autre) => regroupement.suiveuses.includes(autre.id));
    const gardent = relecture.lignes.filter((autre) => autre.id !== ligneId && !regroupement.suiveuses.includes(autre.id));
    const aRenommer = [aJour, ...suiveuses];
    for (const [rang, cible] of aRenommer.entries()) {
      const resultat = await renommerCodeSurUneLigne(cible, oldCode, newCode, [...aRenommer.slice(rang + 1), ...gardent]);
      if (resultat.erreur) {
        if (rang === 0) {
          // rien n'a ete renomme : une ligne sortie du regroupement juste avant le rejoint
          await regrouperApresEcriture([ligne.groupe_id], currentUser);
          return { erreur: resultat.erreur };
        }
        avertissements.push(`${decrireLigne(cible)} garde ${oldCode} : ${resultat.erreur}`);
        continue;
      }
      avertissements.push(...resultat.avertissements);
    }
    await regrouperApresEcriture([ligne.groupe_id], currentUser);
  } else {
    await cascadeRenameProductionCode(oldCode, newCode);
  }

  const changees = uneSeuleLigne ? [ligne, ...suiveuses] : lignes;
  await logAudit({
    utilisateur: currentUser,
    module: "ProgrammeLignes",
    action: "modification",
    cible: `${oldCode} -> ${newCode}`,
    resume:
      `Code ${oldCode} renomme en ${newCode} depuis le Dashboard : ` +
      (uneSeuleLigne
        ? `la ligne ${decrireLigne(ligne)} seulement${
            suiveuses.length > 0 ? ` et ${suiveuses.length} ligne(s) qu'elle fabrique` : ""
          } ; ${autres.length - suiveuses.length} autre(s) ligne(s) gardent ${oldCode}`
        : `${lignes.length} ligne(s)`) +
      (avertissements.length > 0 ? ` ; ${avertissements.join(" ; ")}` : ""),
    avant: { code: oldCode, lignes: changees.map((autre) => autre.id) },
    apres: { code: newCode, lignes: changees.map((autre) => autre.id) },
  });
  revalidateSuiviPages();

  return avertissements.length > 0 ? { avertissement: `Code change, mais : ${avertissements.join(" ; ")}.` } : null;
}
