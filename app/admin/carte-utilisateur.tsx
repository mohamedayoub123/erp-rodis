import { DeleteIconButton } from "@/app/_components/delete-icon-button";
import { SubmitButton } from "@/app/_components/submit-button";
import { PAGE_REGISTRY } from "@/lib/page-registry";
import { deleteUserAction, resetUserPasswordAction, updateUserPermissionsAction } from "./actions";
import { Chevron, type CompteAdmin } from "./briques";
import type { GroupesPages } from "./groupes-pages";
import { PermissionsPages } from "./permissions-pages";
import { PermissionsSpeciales } from "./permissions-speciales";

function ChangerMotDePasse({ username }: { username: string }) {
  return (
    <details className="group rounded-2xl border border-slate-200 bg-slate-50">
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl px-4 py-2.5 text-xs font-bold text-slate-700">
        <span className="flex-1">Changer le mot de passe</span>
        <Chevron />
      </summary>
      <form
        action={resetUserPasswordAction}
        className="grid gap-3 border-t border-slate-200 p-3 md:grid-cols-3"
      >
        <input type="hidden" name="username" value={username} />
        <input
          type="password"
          name="password"
          placeholder="Nouveau mot de passe"
          className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm"
          required
        />
        <input
          type="password"
          name="confirmPassword"
          placeholder="Confirmer"
          className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm"
          required
        />
        <button
          type="submit"
          className="rounded-full bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800"
        >
          Changer
        </button>
      </form>
    </details>
  );
}

// Un compte : effacer, changer le mot de passe, voir et modifier ses autorisations.
export function CarteUtilisateur({
  user,
  groupes,
  distinctProcessus,
}: {
  user: CompteAdmin;
  groupes: GroupesPages;
  distinctProcessus: string[];
}) {
  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <p className="text-lg font-bold text-slate-900">
            {user.username} {user.isAdmin ? "- admin principal" : ""}
          </p>
          <p className="text-sm text-slate-500">
            Voire quoi et modifier quoi pour cet utilisateur.
          </p>
        </div>

        {!user.isAdmin ? (
          <form action={deleteUserAction}>
            <input type="hidden" name="username" value={user.username} />
            <DeleteIconButton label="Effacer utilisateur" />
          </form>
        ) : null}
      </div>

      <details className="mt-3 group rounded-2xl border border-slate-200 bg-slate-50">
        <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl px-4 py-3 text-sm font-bold text-slate-800">
          <span className="flex-1">Voir / modifier les autorisations</span>
          <Chevron />
        </summary>
        <div className="border-t border-slate-200 p-3">
          <ChangerMotDePasse username={user.username} />

          <form action={updateUserPermissionsAction} className="mt-4 space-y-3">
            <input type="hidden" name="username" value={user.username} />
            <input
              type="hidden"
              name="known_page_keys"
              value={PAGE_REGISTRY.map((page) => page.key).join(",")}
            />

            <div className="space-y-3">
              <PermissionsPages user={user} groupes={groupes} />
              <PermissionsSpeciales user={user} distinctProcessus={distinctProcessus} />
            </div>

            {!user.isAdmin ? (
              <SubmitButton
                pendingLabel="Enregistrement..."
                className="rounded-full bg-slate-950 px-5 py-3 text-sm font-semibold text-white transition hover:bg-slate-800"
              >
                Enregistrer permissions
              </SubmitButton>
            ) : (
              <p className="text-sm font-medium text-emerald-700">
                Mayoub garde tous les droits.
              </p>
            )}
          </form>
        </div>
      </details>
    </article>
  );
}
