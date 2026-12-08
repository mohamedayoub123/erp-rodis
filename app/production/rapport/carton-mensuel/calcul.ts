import {
  fetchAllCartonEntries,
  fetchAllCodeTermineRows,
  fetchAllProgrammeLignes,
} from "../../suivi/data";
import { groupCartonEntriesByLigne } from "../../suivi/calcul";
import { cartonParCode, clesCodesTermines, statutEtape } from "@/lib/repartition-par-code";

// Rapport Carton mensuel : par mois (date programme), total carton commande vs total carton reellement fabrique, et
// le % de programmes (codes) termines ce mois-la. Calcul partage par la page du rapport et par la diapositive KPI
// "% temps d'arret et production realisee" des trimestres.
const MOIS_NOMS = [
  "Janvier", "Fevrier", "Mars", "Avril", "Mai", "Juin",
  "Juillet", "Aout", "Septembre", "Octobre", "Novembre", "Decembre",
];

function moisLabel(key: string) {
  const [year, month] = key.split("-");
  const index = Number(month) - 1;
  return `${MOIS_NOMS[index] ?? month} ${year}`;
}

export async function calculerCartonMensuel() {
  const [{ rows: lignes }, cartonEntries] = await Promise.all([
    fetchAllProgrammeLignes(),
    fetchAllCartonEntries(),
  ]);

  const codeTermineRows = await fetchAllCodeTermineRows(lignes.map((ligne) => ligne.id));
  const terminatedCodes = clesCodesTermines(codeTermineRows);

  const cartonByLigne = groupCartonEntriesByLigne(cartonEntries);

  const lignesWithLot = lignes.filter((ligne) => ligne.numero_lot);

  const allRows = lignesWithLot.flatMap((ligne) => {
    const { codes, demandeParCode: cartonDemandeByCode, fabriqueParCode: cartonFabriqueByCode } = cartonParCode(
      ligne,
      (cartonByLigne.get(ligne.id) ?? []) as { code: string; quantite: number }[]
    );

    return codes.map((code) => {
      const cartonDemande = cartonDemandeByCode.get(code) ?? 0;
      const cartonFabrique = cartonFabriqueByCode.get(code) ?? 0;

      const cartonManuel = Boolean(
        ligne.programme_termine || ligne.carton_termine || terminatedCodes.has(`${ligne.id}::${code}::carton`)
      );
      const cartonNaturel = cartonDemande <= 0 || cartonFabrique >= cartonDemande;
      const hasStarted = cartonFabrique > 0;
      const statut = statutEtape(cartonManuel, cartonNaturel, hasStarted);

      return {
        mois: (ligne.date_jour || "").slice(0, 7),
        cartonDemande,
        cartonFabrique,
        statut,
      };
    });
  });

  // Codes sans rien a comparer (jamais rien commande ni fabrique) - meme
  // garde-fou que Rapport Carton, sinon un code 0/0 fausse a la fois le
  // total et le % de programme fait.
  const rows = allRows.filter((row) => !(row.cartonDemande <= 0 && row.cartonFabrique <= 0) && row.mois);

  const byMonth = new Map<
    string,
    { totalCommande: number; totalFabrique: number; nbTotal: number; nbTermines: number }
  >();

  for (const row of rows) {
    const current = byMonth.get(row.mois) ?? {
      totalCommande: 0,
      totalFabrique: 0,
      nbTotal: 0,
      nbTermines: 0,
    };
    current.totalCommande += row.cartonDemande;
    current.totalFabrique += row.cartonFabrique;
    current.nbTotal += 1;
    if (row.statut === "Termine" || row.statut === "Termine Manuel") current.nbTermines += 1;
    byMonth.set(row.mois, current);
  }

  const monthRows = [...byMonth.entries()]
    .map(([mois, stats]) => ({
      mois,
      moisLabel: moisLabel(mois),
      totalCommande: stats.totalCommande,
      totalFabrique: stats.totalFabrique,
      ecart: stats.totalFabrique - stats.totalCommande,
      nbTotal: stats.nbTotal,
      nbTermines: stats.nbTermines,
      pct: stats.nbTotal > 0 ? (stats.nbTermines / stats.nbTotal) * 100 : 0,
    }))
    .sort((a, b) => b.mois.localeCompare(a.mois));

  return monthRows;
}
