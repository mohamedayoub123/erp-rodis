// Prix d'1 litre d'eau pour le resume : celui de la fiche Cout > Eau ("Eau - Prix 1 litre").
// Seuls les mois ou les consommables ont ete saisis sur la fiche comptent : un mois sans saisie n'a que les elements automatiques
// et l'electricite, son prix serait trop bas. Aucun mois saisi dans la periode : le dernier mois saisi.

import { lireCoutDuLitre, lireMoisAvecSaisies } from "@/app/cout/consommation-eau/data";
import { libelleMois } from "@/lib/cout-eau";

export type PrixEau = {
  prixLitre: number | null;
  // Mois de la fiche utilises
  mois: { annee: number; mois: number; libelle: string }[];
  // false : aucun mois saisi dans la periode, c'est le dernier mois saisi
  dansLaPeriode: boolean;
  // Ce que la fiche signale pour ces mois (le prix est alors incomplet)
  alertes: string[];
  erreur: string | null;
};

type MoisFiche = { annee: number; mois: number };

const cleMois = ({ annee, mois }: MoisFiche) => `${annee}-${String(mois).padStart(2, "0")}`;

async function lireMoisAvecUnPrix(liste: MoisFiche[]) {
  const lus = await Promise.all(liste.map(async (m) => ({ ...m, cout: await lireCoutDuLitre(m.annee, m.mois) })));
  return lus.flatMap((m) =>
    m.cout.litres && m.cout.coutLitre ? [{ ...m, litres: m.cout.litres, coutLitre: m.cout.coutLitre }] : []
  );
}

export async function lirePrixEau(dateDebut: string, dateFin: string): Promise<PrixEau> {
  const aucun: PrixEau = { prixLitre: null, mois: [], dansLaPeriode: false, alertes: [], erreur: null };
  try {
    // Le plus recent d'abord
    const saisis = await lireMoisAvecSaisies();
    const debut = dateDebut.slice(0, 7);
    const fin = dateFin.slice(0, 7);

    let retenus = await lireMoisAvecUnPrix(saisis.filter((m) => cleMois(m) >= debut && cleMois(m) <= fin));
    const dansLaPeriode = retenus.length > 0;
    for (let rang = 0; retenus.length === 0 && rang < saisis.length; rang += 1) {
      retenus = await lireMoisAvecUnPrix([saisis[rang]]);
    }
    if (retenus.length === 0) return { ...aucun, erreur: "aucun mois de la fiche coût eau n'a de prix" };

    retenus.sort((a, b) => cleMois(a).localeCompare(cleMois(b)));
    const litres = retenus.reduce((somme, m) => somme + m.litres, 0);
    const cout = retenus.reduce((somme, m) => somme + m.coutLitre * m.litres, 0);

    const alertes = retenus.flatMap((m) => {
      const signale = [
        m.cout.erreur,
        m.cout.consommablesSansPrix > 0 ? `${m.cout.consommablesSansPrix} consommable(s) sans prix` : null,
        m.cout.electriciteIncomplete ? "électricité pas complète" : null,
      ].filter(Boolean);
      return signale.length > 0 ? [`${libelleMois(m.annee, m.mois)} : ${signale.join(" ; ")}`] : [];
    });

    return {
      prixLitre: cout / litres,
      mois: retenus.map((m) => ({ annee: m.annee, mois: m.mois, libelle: libelleMois(m.annee, m.mois) })),
      dansLaPeriode,
      alertes,
      erreur: null,
    };
  } catch (erreur) {
    return { ...aucun, erreur: erreur instanceof Error ? erreur.message : "lecture impossible" };
  }
}
