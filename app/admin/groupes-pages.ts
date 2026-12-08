import {
  MODULE_LABELS,
  PAGE_REGISTRY,
  sectionForPage,
  type AdminSection,
  type ModuleKey,
  type PageDefinition,
} from "@/lib/page-registry";

// Comment les pages sont rangees sur l'ecran des autorisations : par section
// admin, puis par groupe.
export function grouperPages() {
  // Groupe d'affichage Admin : adminGroup si defini (sous-decoupe plus fine
  // qu'un ModuleKey, ex: "Rapport (Matiere Premiere)"), sinon le ModuleKey
  // brut (comportement d'avant, inchange pour les modules qui n'ont pas
  // besoin d'etre sous-decoupes).
  function adminGroupKey(page: PageDefinition): string {
    return page.adminGroup ?? page.module;
  }

  const pagesByGroup = new Map<string, typeof PAGE_REGISTRY>();
  for (const page of PAGE_REGISTRY) {
    const key = adminGroupKey(page);
    const list = pagesByGroup.get(key) ?? [];
    list.push(page);
    pagesByGroup.set(key, list);
  }

  // Groupes regroupes par section admin (Gestion Stock PF / Gestion Stock
  // MP / Production / Autre) - une page "matiere premiere" peut faire
  // basculer tout son module dans une section differente de celle des
  // autres pages du meme module (ex: Articles a des pages en PF et en MP).
  const groupsBySection = new Map<AdminSection, string[]>();
  for (const page of PAGE_REGISTRY) {
    const section = sectionForPage(page);
    const groups = groupsBySection.get(section) ?? [];
    const key = adminGroupKey(page);
    if (!groups.includes(key)) groups.push(key);
    groupsBySection.set(section, groups);
  }

  // Modules (ModuleKey bruts, pas les adminGroup deja qualifies) qui
  // apparaissent dans plusieurs sections (Stock/Articles/Mouvements ont
  // chacun des pages PF et des pages MP) - sans suffixe, ces modules
  // s'affichaient deux fois avec exactement le meme nom "Stock", "Articles"
  // ou "Mouvements" sous deux titres differents, ce qui a fait cocher la
  // mauvaise case a l'utilisateur (Stock MP au lieu de Stock PF).
  const modulesInMultipleSections = new Set<ModuleKey>();
  for (const modules of groupsBySection.values()) {
    for (const groupKey of modules) {
      if (!(groupKey in MODULE_LABELS)) continue;
      const moduleKey = groupKey as ModuleKey;
      let sectionsForModule = 0;
      for (const otherModules of groupsBySection.values()) {
        if (otherModules.includes(moduleKey)) sectionsForModule += 1;
      }
      if (sectionsForModule > 1) modulesInMultipleSections.add(moduleKey);
    }
  }

  // Un adminGroup (ex: "Rapport (Matiere Premiere)") est deja un libelle
  // final, pret a afficher. Une cle qui matche un ModuleKey brut (ex:
  // "Stock", "Articles") passe par le meme suffixage qu'avant.
  function groupLabelForSection(groupKey: string, section: AdminSection) {
    if (!(groupKey in MODULE_LABELS)) return groupKey;
    const moduleKey = groupKey as ModuleKey;
    if (!modulesInMultipleSections.has(moduleKey)) return MODULE_LABELS[moduleKey];
    const suffix = section === "GestionStockMp" ? "Matiere Premiere" : "Produit Fini";
    return `${MODULE_LABELS[moduleKey]} (${suffix})`;
  }

  // Un groupe peut apparaitre dans plusieurs sections (ex: "Articles" a des
  // pages en Gestion Stock PF et d'autres en Gestion Stock MP) - on ne
  // montre, dans chaque section, que les pages qui appartiennent vraiment a
  // cette section, pas tout le groupe. Les pages "reservees" (defaultView
  // false - Entrepot/Produit/Charges Usine...) remontent en tete de liste,
  // sinon elles se perdent dans un groupe de 30+ pages (demande explicite,
  // l'admin ne les trouvait pas).
  function pagesForGroupInSection(groupKey: string, section: AdminSection) {
    return (pagesByGroup.get(groupKey) ?? [])
      .filter((page) => sectionForPage(page) === section)
      .sort((a, b) => Number(a.defaultView === false ? 0 : 1) - Number(b.defaultView === false ? 0 : 1));
  }

  return { groupsBySection, groupLabelForSection, pagesForGroupInSection };
}

export type GroupesPages = ReturnType<typeof grouperPages>;
