// Lignes de programme dont il ne reste plus rien a faire : elles ont quitte les colonnes Fabrication, Conditionnement et
// Emballage du Dashboard (meme calcul, aucune regle a part). Utilise par le Calendrier pour poser le tampon "Termine".
import { construireColonnes, lireFiltres } from "./calcul-dashboard";
import { fetchDashboardData } from "./dashboard-data";

// null = lecture impossible : on ne sait pas ce qui est termine
export async function lireLignesTerminees(): Promise<Set<number> | null> {
  const { data } = await fetchDashboardData();
  if (!data) return null;
  const { vracRows, cartonRows, emballageRows } = construireColonnes(data, lireFiltres({}), () => [], new Map());
  const aFaire = new Set([...vracRows, ...cartonRows, ...emballageRows].map((row) => row.ligne.id));
  return new Set(data.lignes.filter((ligne) => !aFaire.has(ligne.id)).map((ligne) => ligne.id));
}
