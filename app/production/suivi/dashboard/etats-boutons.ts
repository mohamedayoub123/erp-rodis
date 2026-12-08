// Tableau de bord : couleur et titre des boutons Entrer, choix du code vrac, code divisible (calculs seuls).
import { cleChoix, type ChoixCodeVrac } from "@/lib/conditionnement-codes-vrac";
import type { CodeRow } from "./calcul-dashboard";
import type { CodeTermineStage, DashboardData } from "./dashboard-data";

export function creerEtatsBoutons(
  { cartonByLigne, vracByLigne, emballageByLigne, terminatedCodes, testLaboDoneKeys }: DashboardData,
  choixDisponible: boolean,
  choixParLigneCode: Map<string, ChoixCodeVrac[]>,
  peutDiviserCodes: boolean
) {
  const choixDeLaLigne = (ligneId: number, code: string) => choixParLigneCode.get(cleChoix(ligneId, code)) ?? [];
  // Des cartons deja saisis sous ce code (ou sous l'ancien code partage "") : la ligne est deja commencee, elle garde son ancien code.
  const aDesCartons = (ligneId: number, code: string) =>
    (cartonByLigne.get(ligneId) ?? []).some((entry) => (entry.code === code || entry.code === "") && Number(entry.quantite) > 0);
  // Ligne d'un programme sans code vrac choisi et sans carton : le Conditionnement attend le choix du code vrac
  const attendChoixCodeVrac = (ligne: { id: number; groupe_id: number | null }, code: string) =>
    choixDisponible && Boolean(ligne.groupe_id) && choixDeLaLigne(ligne.id, code).length === 0 && !aDesCartons(ligne.id, code);
  // Bouton Entrer de Fabrication et de Conditionnement : bleu quand le Test labo du code est fait, ROUGE sinon (Fabrication
  // ne peut pas commencer sans Test labo, et Conditionnement suit la couleur de Fabrication).
  const testLaboFait = (ligneId: number, code: string) => testLaboDoneKeys.has(`${ligneId}::${code}`);
  const classeEntrer = (ligneId: number, code: string) =>
    `rounded-full px-3 py-1.5 text-xs font-semibold text-white ${testLaboFait(ligneId, code) ? "bg-sky-700" : "bg-red-600"}`;
  const titreEntrer = (ligneId: number, code: string) => (testLaboFait(ligneId, code) ? undefined : "Test labo pas encore fait");

  // Boutons Entrer et Par ligne du Conditionnement : ROUGE = Test labo pas fait ; JAUNE = Test labo fait mais Entrer Fabrication pas
  // encore fait (le Conditionnement serait refuse) ; BLEU = les deux sont faits. Une ligne qui ne vient pas d'un programme (fiche +
  // manuelle, groupe_id vide) n'attend pas de Fabrication, comme le controle du serveur (messageSiConditionnementInvalide).
  const fabricationEntree = (ligneId: number, code: string) =>
    (vracByLigne.get(ligneId) ?? []).some((entry) => entry.code === code);
  const etatEntrerConditionnement = (ligne: { id: number; groupe_id: number | null }, code: string): "rouge" | "jaune" | "bleu" => {
    // Code vrac choisi (du vrac a conditionner, controle au moment du choix ; le Test labo n'est pas obligatoire) : pret. Pas encore choisi :
    // jaune (le Conditionnement serait refuse tant que le code vrac n'est pas choisi dans la colonne N Lot).
    if (choixDisponible && Boolean(ligne.groupe_id) && choixDeLaLigne(ligne.id, code).length > 0) return "bleu";
    if (attendChoixCodeVrac(ligne, code)) return "jaune";
    if (!testLaboFait(ligne.id, code)) return "rouge";
    if (Boolean(ligne.groupe_id) && !fabricationEntree(ligne.id, code)) return "jaune";
    return "bleu";
  };
  const classeEntrerConditionnement = (ligne: { id: number; groupe_id: number | null }, code: string) => {
    const etat = etatEntrerConditionnement(ligne, code);
    if (etat === "jaune") return "rounded-full bg-yellow-400 px-3 py-1.5 text-xs font-semibold text-slate-900";
    return `rounded-full px-3 py-1.5 text-xs font-semibold text-white ${etat === "rouge" ? "bg-red-600" : "bg-sky-700"}`;
  };
  const classeParLigne = (ligne: { id: number; groupe_id: number | null }, code: string) => {
    const etat = etatEntrerConditionnement(ligne, code);
    if (etat === "rouge") return "whitespace-nowrap rounded-full bg-red-600 px-3 py-1.5 text-xs font-semibold text-white";
    if (etat === "jaune") return "whitespace-nowrap rounded-full bg-yellow-400 px-3 py-1.5 text-xs font-semibold text-slate-900";
    return "whitespace-nowrap rounded-full border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-800";
  };
  const titreEntrerConditionnement = (ligne: { id: number; groupe_id: number | null }, code: string) => {
    const etat = etatEntrerConditionnement(ligne, code);
    if (attendChoixCodeVrac(ligne, code)) return "Choisis d'abord le code vrac dans la colonne N Lot";
    if (etat === "rouge") return "Test labo pas encore fait";
    if (etat === "jaune") return "Entrer Fabrication pas encore fait";
    return undefined;
  };

  // Fabrication : bouton "Diviser" (un code coupe en 2, le nouveau code prend une partie du vrac). Propose seulement tant que le code n'est pas
  // commence : aucune saisie (vrac, cartons, emballage), pas de Besoin valide ni de Fin programme, aucun code vrac choisi au Conditionnement
  // (le serveur controle aussi tout ca).
  const ETAPES_DU_CODE: CodeTermineStage[] = ["vrac", "carton", "emballage", "pesage", "salle_conditionnement"];
  const codeDivisible = (row: CodeRow) => {
    if (!peutDiviserCodes || !row.ligne.groupe_id) return false;
    if (row.code === "-" || row.vracPrevuIsNull || !(row.vracPrevu > 0)) return false;
    const ligneId = row.ligne.id;
    const saisies = [...(vracByLigne.get(ligneId) ?? []), ...(cartonByLigne.get(ligneId) ?? []), ...(emballageByLigne.get(ligneId) ?? [])];
    if (saisies.some((entry) => entry.code === row.code || entry.code === "")) return false;
    if (ETAPES_DU_CODE.some((etape) => terminatedCodes.has(`${ligneId}::${row.code}::${etape}`))) return false;
    return choixDeLaLigne(ligneId, row.code).length === 0;
  };

  return {
    choixDeLaLigne,
    aDesCartons,
    classeEntrer,
    titreEntrer,
    classeEntrerConditionnement,
    classeParLigne,
    titreEntrerConditionnement,
    codeDivisible,
  };
}

export type EtatsBoutons = ReturnType<typeof creerEtatsBoutons>;
