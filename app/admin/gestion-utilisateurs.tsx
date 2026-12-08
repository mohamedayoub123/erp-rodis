import { SubmitButton } from "@/app/_components/submit-button";
import { createUserAction } from "./actions";
import { Message, type CompteAdmin, type Ton } from "./briques";
import { CarteUtilisateur } from "./carte-utilisateur";
import type { GroupesPages } from "./groupes-pages";
import { QuiEstConnecte } from "./qui-est-connecte";

const MESSAGES = new Map<string, [Ton, string]>([
  ["ok", ["ok", "Nouvel utilisateur cree avec succes."]],
  ["empty", ["refus", "Ecris un nom utilisateur."]],
  ["short", ["refus", "Ecris au moins 1 caractere pour le mot de passe."]],
  ["confirm", ["refus", "La confirmation du mot de passe ne correspond pas."]],
  ["exists", ["refus", "Cet utilisateur existe deja."]],
  ["delete-ok", ["ok", "Utilisateur supprime avec succes."]],
  ["delete-error", ["refus", "Suppression impossible pour cet utilisateur."]],
  ["perm-ok", ["ok", "Permissions utilisateur mises a jour."]],
  ["perm-error", ["refus", "Impossible de mettre a jour les permissions."]],
  ["logout-ok", ["ok", "Utilisateur deconnecte. Il peut se reconnecter ailleurs."]],
  ["logout-error", ["refus", "Impossible de deconnecter cet utilisateur."]],
  ["reset-ok", ["ok", "Mot de passe change avec succes."]],
  ["reset-empty", ["refus", "Utilisateur manquant."]],
  ["reset-short", ["refus", "Ecris au moins 1 caractere pour le nouveau mot de passe."]],
  ["reset-confirm", ["refus", "La confirmation du mot de passe ne correspond pas."]],
  ["reset-error", ["refus", "Impossible de changer le mot de passe de cet utilisateur."]],
]);

export function GestionUtilisateurs({
  userState,
  stockUsers,
  groupes,
  distinctProcessus,
}: {
  userState: string;
  stockUsers: CompteAdmin[];
  groupes: GroupesPages;
  distinctProcessus: string[];
}) {
  const message = MESSAGES.get(userState);

  return (
    <section>
      <article className="rounded-[2rem] border border-amber-200 bg-white p-6 shadow-[0_18px_40px_rgba(245,158,11,0.08)]">
        <h2 className="text-xl font-bold text-slate-900">Gestion utilisateurs</h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          Ici, <span className="font-semibold">mayoub</span> peut creer de nouveaux
          utilisateurs pour ouvrir le systeme.
        </p>

        {message ? <Message ton={message[0]}>{message[1]}</Message> : null}

        <QuiEstConnecte stockUsers={stockUsers} />

        <form action={createUserAction} className="mt-5 grid gap-4 md:grid-cols-3">
          <input
            type="text"
            name="username"
            placeholder="Utilisateur"
            className="rounded-2xl border border-slate-200 px-4 py-3 text-sm"
            required
          />
          <input
            type="password"
            name="password"
            placeholder="Mot de passe"
            className="rounded-2xl border border-slate-200 px-4 py-3 text-sm"
            required
          />
          <input
            type="password"
            name="confirmPassword"
            placeholder="Confirmer mot de passe"
            className="rounded-2xl border border-slate-200 px-4 py-3 text-sm"
            required
          />
          <div className="md:col-span-3">
            <SubmitButton
              pendingLabel="Creation..."
              className="rounded-full bg-amber-500 px-5 py-3 text-sm font-semibold text-white transition hover:bg-amber-400"
            >
              Creer utilisateur
            </SubmitButton>
          </div>
        </form>

        <div className="mt-6 space-y-4 rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <p className="text-sm font-semibold text-slate-900">Utilisateurs actuels</p>
          <div className="space-y-4">
            {stockUsers.map((user) => (
              <CarteUtilisateur
                key={user.username}
                user={user}
                groupes={groupes}
                distinctProcessus={distinctProcessus}
              />
            ))}
          </div>
        </div>
      </article>
    </section>
  );
}
