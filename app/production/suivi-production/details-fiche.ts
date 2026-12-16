// Les saisies de Conditionnement et d'Emballage faites avant le 21/08/2026 n'ont que leur quantite : les noms, l'equipe et les temps
// n'etaient ecrits que sur la fiche du code (production_rapports). On les relit de la fiche pour l'affichage, seulement quand on sait que
// c'est bien la meme saisie. Fonction pure.
import type { RapportRow, StageEntry } from "./types-liste";

const ETAPES = {
  conditionnement: {
    dateSaisie: "date_saisie_conditionnement",
    champs: [
      "chef_zone", "chef_ligne", "ravitailleur", "tireur", "cadence", "poids_reel", "dechet_sleeve", "dechet_capsule", "dechet_pompe",
      "dechet_flacon", "dechet_pot", "dechet_etiquette", "arret_depot", "arret_consommable_non_livre", "arret_manque_conditionnement",
      "arret_manque_vrac", "arret_technique", "arret_coupure_courant", "arret_raclage_vrac", "arret_changement_lot", "arret_flacons_nc",
      "arret_autre", "temps_demarage_lot", "temps_arret_batch", "utilisateur_conditionnement", "date_saisie_conditionnement",
    ],
  },
  emballage: {
    dateSaisie: "date_saisie_emballage",
    champs: [
      "emballage_machine", "emballage_operateur", "emballage_scotcheuse", "emballage_temps_demarrer", "emballage_temps_arret",
      "emballage_arret_changement_bobine", "emballage_arret_technique", "emballage_arret_reglage", "emballage_arret_coupure",
      "emballage_arret_autre", "utilisateur_emballage", "date_saisie_emballage",
    ],
  },
} as const;

// La fiche garde la derniere saisie : c'est la meme que l'entree quand elles ont ete enregistrees ensemble
const ECART_MEME_SAISIE_MS = 5 * 60 * 1000;

const rempli = (valeur: unknown) => valeur !== null && valeur !== undefined && valeur !== "";

export function completerDepuisLaFiche(
  entree: StageEntry | null,
  fiche: RapportRow | null,
  etape: keyof typeof ETAPES,
  seuleSaisie: boolean,
): StageEntry | null {
  if (!entree || !fiche) return entree;
  const { champs, dateSaisie } = ETAPES[etape];
  const valeurs = entree as unknown as Record<string, unknown>;
  if (champs.some((champ) => rempli(valeurs[champ]))) return entree;

  const source = fiche as unknown as Record<string, unknown>;
  const enregistree = Date.parse(String(source[dateSaisie] ?? ""));
  const ecart = Math.abs(enregistree - Date.parse(entree.created_at ?? ""));
  if (!seuleSaisie && !(ecart <= ECART_MEME_SAISIE_MS)) return entree;

  return { ...entree, ...Object.fromEntries(champs.filter((champ) => rempli(source[champ])).map((champ) => [champ, source[champ]])) };
}
