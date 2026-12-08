import { ADMIN_SECTION_LABELS, ADMIN_SECTION_ORDER } from "@/lib/page-registry";
import { CaseDroit, Chevron, type CompteAdmin } from "./briques";
import type { GroupesPages } from "./groupes-pages";
import { ModuleViewToggle } from "./module-view-toggle";
import { TableauPages } from "./tableau-pages";

// Les autorisations en plus, montrees sous le tableau de leur groupe : [nom de la case, libelle].
const DROITS_DU_GROUPE = new Map<
  string,
  [
    (
      | "inventaireMpDemarrer"
      | "inventaireMpCompter"
      | "inventaireMpRegulariser"
      | "inventairePfDemarrer"
      | "inventairePfCompter"
      | "inventairePfRegulariser"
      | "qualiteLabOverwriteLot"
    ),
    string,
  ][]
>([
  [
    "Inventaire (Matiere Premiere)",
    [
      ["inventaireMpDemarrer", "Demarrer/annuler"],
      ["inventaireMpCompter", "Compter (stock physique)"],
      ["inventaireMpRegulariser", "Regulariser le stock"],
    ],
  ],
  ["Qualite Lab", [["qualiteLabOverwriteLot", "Modifier un code deja rempli"]]],
  [
    "Inventaire (Produit Fini)",
    [
      ["inventairePfDemarrer", "Demarrer/annuler"],
      ["inventairePfCompter", "Compter (stock physique)"],
      ["inventairePfRegulariser", "Regulariser le stock"],
    ],
  ],
]);

// Les autorisations page par page d'un compte, rangees par section puis par groupe.
export function PermissionsPages({ user, groupes }: { user: CompteAdmin; groupes: GroupesPages }) {
  const { groupsBySection, groupLabelForSection, pagesForGroupInSection } = groupes;

  return (
    <>
      {ADMIN_SECTION_ORDER.filter(
        (section) => (groupsBySection.get(section) ?? []).length > 0
      ).map((section) => {
        const groupsInSection = groupsBySection.get(section) ?? [];
        const sectionHasAnyView = groupsInSection.some((groupKey) =>
          pagesForGroupInSection(groupKey, section).some(
            (page) => user.permissions.pages[page.key]?.view
          )
        );

        return (
          <details
            key={section}
            className="group rounded-2xl border border-slate-300 bg-slate-50"
          >
            <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl px-4 py-3 text-sm font-bold uppercase tracking-wide text-slate-900">
              {!user.isAdmin ? (
                <ModuleViewToggle defaultChecked={sectionHasAnyView} />
              ) : null}
              <span className="flex-1">{ADMIN_SECTION_LABELS[section]}</span>
              <Chevron />
            </summary>

            <div className="space-y-2 border-t border-slate-200 p-3">
              {groupsInSection.map((groupKey) => {
                const pages = pagesForGroupInSection(groupKey, section);
                const moduleHasAnyView = pages.some(
                  (page) => user.permissions.pages[page.key]?.view
                );
                const droitsDuGroupe = DROITS_DU_GROUPE.get(groupKey);

                return (
                  <details
                    key={`${section}-${groupKey}`}
                    // Un seul groupe dans cette section (Entrepot/Produit/Charges
                    // Usine) : ouvert par defaut pour donner l'acces en un clic
                    // (celui de la section), sans sous-menu a ouvrir en plus.
                    open={groupsInSection.length === 1}
                    className="group rounded-2xl border border-slate-200 bg-white"
                  >
                    <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl px-4 py-3 text-sm font-semibold text-slate-800">
                      {!user.isAdmin ? (
                        <ModuleViewToggle defaultChecked={moduleHasAnyView} />
                      ) : null}
                      <span className="flex-1">{groupLabelForSection(groupKey, section)}</span>
                      <Chevron />
                    </summary>

                    <TableauPages user={user} groupKey={groupKey} pages={pages} />

                    {droitsDuGroupe ? (
                      <div className="space-y-2 border-t border-slate-200 p-3">
                        {droitsDuGroupe.map(([nom, libelle]) => (
                          <CaseDroit
                            key={nom}
                            ton="vert"
                            libelle={libelle}
                            nom={nom}
                            coche={user.permissions[nom]}
                            verrouille={user.isAdmin}
                          />
                        ))}
                      </div>
                    ) : null}
                  </details>
                );
              })}
            </div>
          </details>
        );
      })}
    </>
  );
}
