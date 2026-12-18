// Les pages que la case de recherche de l'Accueil peut proposer a un utilisateur : celles du registre des pages
// (lib/page-registry.ts) qu'il a le droit de voir. Une page qu'il ne peut pas voir n'apparait jamais.
import { MODULE_LABELS, PAGE_REGISTRY, type PageDefinition } from "@/lib/page-registry";
import { isSectionVisible } from "@/lib/nav-sections";
import type { PageRecherche } from "@/lib/recherche-texte";

// Entrees du registre qui ne sont pas une page a ouvrir (fiche d'un seul document, ancienne page, doublon)
const SANS_PAGE_A_OUVRIR = new Set([
  "commandesDetail",
  "mouvementsEntreeDetail",
  "mouvementsSortieDetail",
  "mouvementsMatierePremiereEntreeDetail",
  "mouvementsMatierePremiereSortieDetail",
  "productionSuiviProductionFabrication",
  "productionSuiviProductionTestLabo",
  "productionSuiviProductionConditionnement",
  "productionSuiviProductionEmballage",
  "productionSuiviProductionLegacyDetail",
]);

// "Volume par lot MP (article + lot...)" -> titre "Volume par lot MP", le reste sert a la recherche
function titreEtDetail(libelle: string) {
  const sansReserve = libelle.replace(/\s+-\s+reserve admin pour le moment$/i, "");
  const titre = sansReserve.replace(/\s*\(.*$/, "").trim();
  return { titre, detail: sansReserve.slice(titre.length) };
}

export function pagesDeRecherche(pageViewMap: Record<string, boolean>, peutGererLesComptes: boolean): PageRecherche[] {
  const dejaVus = new Set<string>();
  const pages: PageRecherche[] = [];

  for (const page of PAGE_REGISTRY as PageDefinition[]) {
    const href = page.pathPrefixes[0];
    if (!href || SANS_PAGE_A_OUVRIR.has(page.key) || dejaVus.has(href) || !isSectionVisible(page.key, pageViewMap)) continue;
    dejaVus.add(href);
    pages.push({ href, module: MODULE_LABELS[page.module], ...titreEtDetail(page.label) });
  }

  // Admin n'est pas dans le registre : il suit le droit de gerer les comptes
  if (peutGererLesComptes) pages.push({ href: "/admin", titre: "Admin", detail: "utilisateurs droits permissions comptes", module: "Admin" });
  return pages;
}
