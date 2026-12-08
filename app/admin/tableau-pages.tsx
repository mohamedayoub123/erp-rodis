import type { PageDefinition } from "@/lib/page-registry";
import type { CompteAdmin } from "./briques";

// Le tableau Voir / Modifier / Supprimer d'un groupe de pages. Les Commandes
// ont en plus leurs deux cases a part (supprimer, changer le statut).
export function TableauPages({
  user,
  groupKey,
  pages,
}: {
  user: CompteAdmin;
  groupKey: string;
  pages: PageDefinition[];
}) {
  return (
    <div className="overflow-x-auto border-t border-slate-200">
      <table className="min-w-full text-sm">
        <thead className="bg-slate-100 text-slate-700">
          <tr>
            <th className="px-4 py-2 text-left font-semibold">Page</th>
            <th className="px-4 py-2 text-center font-semibold">Voir</th>
            <th className="px-4 py-2 text-center font-semibold">Modifier</th>
            <th className="px-4 py-2 text-center font-semibold">Supprimer</th>
            {groupKey === "Commandes" ? (
              <th className="px-4 py-2 text-center font-semibold">Changer statut</th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {pages.map((page) => (
            <tr
              key={page.key}
              className={`border-t border-slate-200 ${
                page.defaultView === false ? "bg-amber-50/60" : ""
              }`}
            >
              <td className="px-4 py-2 font-medium text-slate-800">
                {page.label}
                {page.defaultView === false ? (
                  <span className="ml-2 rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-900">
                    Reserve
                  </span>
                ) : null}
              </td>
              <td className="px-4 py-2 text-center">
                <input
                  type="checkbox"
                  name={`page__${page.key}__view`}
                  defaultChecked={user.permissions.pages[page.key]?.view ?? false}
                  disabled={user.isAdmin}
                  className="perm-checkbox h-4 w-4 rounded border-slate-300"
                />
              </td>
              <td className="px-4 py-2 text-center">
                {page.hasWrite === false ? (
                  "-"
                ) : (
                  <input
                    type="checkbox"
                    name={`page__${page.key}__write`}
                    defaultChecked={user.permissions.pages[page.key]?.write ?? false}
                    disabled={user.isAdmin}
                    className="perm-checkbox h-4 w-4 rounded border-slate-300"
                  />
                )}
              </td>
              <td className="px-4 py-2 text-center">
                {groupKey === "Commandes" ? (
                  page.key === "commandesDetail" ? (
                    <input
                      type="checkbox"
                      name="deleteCommandes"
                      defaultChecked={user.permissions.deleteCommandes}
                      disabled={user.isAdmin}
                      className="perm-checkbox h-4 w-4 rounded border-slate-300"
                    />
                  ) : (
                    "-"
                  )
                ) : page.hasWrite === false ? (
                  "-"
                ) : (
                  <input
                    type="checkbox"
                    name={`page__${page.key}__delete`}
                    defaultChecked={user.permissions.pages[page.key]?.delete ?? false}
                    disabled={user.isAdmin}
                    className="perm-checkbox h-4 w-4 rounded border-slate-300"
                  />
                )}
              </td>
              {groupKey === "Commandes" ? (
                <td className="px-4 py-2 text-center">
                  {page.key === "commandesDetail" ? (
                    <input
                      type="checkbox"
                      name="changeStatusCommandes"
                      defaultChecked={user.permissions.changeStatusCommandes}
                      disabled={user.isAdmin}
                      className="perm-checkbox h-4 w-4 rounded border-slate-300"
                    />
                  ) : (
                    "-"
                  )}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
