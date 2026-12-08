import type { ComponentProps, ReactNode } from "react";
import { SubmitButton } from "@/app/_components/submit-button";
import type { listStockUsers } from "@/lib/stock-auth";

// Les petits morceaux d'affichage repetes sur l'ecran Admin.

export type CompteAdmin = Awaited<ReturnType<typeof listStockUsers>>[number];

export const MAUVAIS_TYPE_DE_FICHIER = "Utilise un fichier `.xlsm` ou `.xlsx`.";

const TONS = {
  ok: "mt-4 rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700",
  refus: "mt-4 rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700",
  info: "mt-4 rounded-2xl bg-sky-50 px-4 py-3 text-sm font-medium text-sky-800",
  attention: "mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800",
};

export type Ton = keyof typeof TONS;

export function Message({ ton, children }: { ton: Ton; children: ReactNode }) {
  return <p className={TONS[ton]}>{children}</p>;
}

export function ErreurImport({ titre, detail }: { titre: string; detail: string }) {
  return (
    <div className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
      <p>{titre}</p>
      {detail ? (
        <p className="mt-2 whitespace-pre-wrap break-words text-xs text-red-800">
          Detail : {detail}
        </p>
      ) : null}
    </div>
  );
}

export function FormulaireFichier({
  action,
  classeBouton,
  libelle,
}: {
  action: ComponentProps<"form">["action"];
  classeBouton: string;
  libelle: string;
}) {
  return (
    <form action={action} className="mt-5 space-y-4">
      <input
        type="file"
        name="workbook"
        accept=".xlsm,.xlsx"
        className="block w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm"
      />
      <SubmitButton pendingLabel="Envoi..." className={classeBouton}>
        {libelle}
      </SubmitButton>
    </form>
  );
}

// La petite fleche des volets qui s'ouvrent.
export function Chevron() {
  return (
    <span aria-hidden="true" className="text-slate-400 transition-transform group-open:rotate-90">
      &#9656;
    </span>
  );
}

const CADRES_DROIT = {
  vert: "flex items-center justify-between rounded-2xl border border-emerald-200 bg-emerald-50/40 px-4 py-3",
  ambre: "flex items-center justify-between rounded-2xl border border-amber-200 bg-amber-50/40 px-4 py-3",
};

// Une autorisation hors du tableau des pages : un libelle et sa case.
export function CaseDroit({
  ton,
  libelle,
  nom,
  coche,
  verrouille,
}: {
  ton: keyof typeof CADRES_DROIT;
  libelle: string;
  nom: string;
  coche: boolean;
  verrouille: boolean;
}) {
  return (
    <div className={CADRES_DROIT[ton]}>
      <p className="text-sm font-semibold text-slate-800">{libelle}</p>
      <input
        type="checkbox"
        name={nom}
        defaultChecked={coche}
        disabled={verrouille}
        className="h-4 w-4 rounded border-slate-300"
      />
    </div>
  );
}
