// Petits elements du tableau de bord.
import Link from "next/link";
import { SubmitButton } from "@/app/_components/submit-button";

export function RestantBadge({ restant, prevuIsNull }: { restant: number; prevuIsNull?: boolean }) {
  // Une ligne confirmee dont la quantite prevue n'a jamais ete saisie
  // (vrac_a_fabriquer/qt_carton null, pas juste 0) affichait "Complet" -
  // trompeur, puisque rien n'a en realite ete prevu ni fait (bug reel
  // signale : la ligne disparaissait meme entierement du Dashboard, voir
  // le filtre dans calcul-dashboard.ts ; une fois rendue visible, le badge doit dire
  // clairement qu'il manque la quantite, pas qu'il n'y a rien a faire).
  if (prevuIsNull) {
    return (
      <span className="rounded-full bg-violet-100 px-3 py-1 text-xs font-semibold text-violet-800">
        Quantite non definie
      </span>
    );
  }
  if (restant > 0) {
    return (
      <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">
        Reste {Math.round(restant)}
      </span>
    );
  }
  if (restant < 0) {
    return (
      <span className="rounded-full bg-sky-100 px-3 py-1 text-xs font-semibold text-sky-800">
        Depasse de {Math.round(-restant)}
      </span>
    );
  }
  return (
    <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
      Complet
    </span>
  );
}

export function FinProgrammeButton({
  ligneId,
  code,
  action,
  confirmation,
}: {
  ligneId: number;
  code: string;
  action: (formData: FormData) => void | Promise<void>;
  confirmation?: string;
}) {
  return (
    <form action={action}>
      <input type="hidden" name="ligne_id" value={ligneId} />
      <input type="hidden" name="code" value={code} />
      <SubmitButton
        confirmation={confirmation}
        pendingLabel="Finalisation..."
        className="rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
      >
        Fin programme
      </SubmitButton>
    </form>
  );
}

export function TronquePar({
  affiche,
  total,
  href,
}: {
  affiche: number;
  total: number;
  href: string;
}) {
  if (affiche >= total) return null;
  return (
    <div className="flex items-center justify-between gap-3 border-t border-slate-100 bg-slate-50 px-4 py-3 text-xs text-slate-600">
      <span>
        {affiche} plus recents affiches sur {total}.
      </span>
      <Link href={href} className="font-semibold text-sky-700 underline">
        Voir tout ({total})
      </Link>
    </div>
  );
}
