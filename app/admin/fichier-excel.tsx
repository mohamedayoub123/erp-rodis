import type { ReactNode } from "react";
import type { readImportStatus } from "@/lib/import-status";
import { uploadWorkbookAction } from "./actions";
import { ErreurImport, FormulaireFichier, MAUVAIS_TYPE_DE_FICHIER, Message, type Ton } from "./briques";

const MESSAGES = new Map<string, [Ton, ReactNode]>([
  ["ok", ["ok", "Fichier Excel envoye avec succes."]],
  ["replaced", ["ok", "Stock remplace avec succes par le fichier Excel envoye."]],
  ["queued", ["info", "Fichier envoye. L'import tourne maintenant en arriere-plan."]],
  [
    "stockonly",
    [
      "attention",
      "Le stock a bien ete remplace avec le fichier Excel, mais la feuille Data est absente du fichier envoye.",
    ],
  ],
  ["empty", ["refus", "Choisis un fichier Excel avant d'envoyer."]],
  ["badtype", ["refus", MAUVAIS_TYPE_DE_FICHIER]],
  [
    "sheet",
    [
      "refus",
      <>
        Le fichier envoye n&apos;a pas la feuille <span className="font-semibold">entrer</span>.
        Ton fichier actuel contient d&apos;autres feuilles, donc il ne peut pas remplacer le stock.
      </>,
    ],
  ],
]);

export function FichierExcel({
  uploadState,
  uploadDetail,
  workbookSource,
  workbookPath,
  importStatus,
}: {
  uploadState: string;
  uploadDetail: string;
  workbookSource: string;
  workbookPath: string;
  importStatus: ReturnType<typeof readImportStatus>;
}) {
  const message = MESSAGES.get(uploadState);

  return (
    <section>
      <article className="rounded-[2rem] border border-slate-200 bg-white p-6 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
        <h2 className="text-xl font-bold text-slate-900">Fichier Excel de mise a jour</h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          Envoie ici ton fichier Excel principal. Ensuite le systeme prendra ce
          fichier pour recharger <span className="font-semibold">Data</span> et{" "}
          <span className="font-semibold">entrer</span>.
        </p>

        <div className="mt-4 rounded-2xl bg-slate-50 px-4 py-4 text-sm text-slate-700">
          <p>
            <span className="font-semibold text-slate-900">Source actuelle :</span>{" "}
            {workbookSource}
          </p>
          <p className="mt-2 break-all">
            <span className="font-semibold text-slate-900">Chemin utilise :</span>{" "}
            {workbookPath}
          </p>
        </div>

        {message ? <Message ton={message[0]}>{message[1]}</Message> : null}
        {uploadState === "error" ? (
          <ErreurImport titre="L'envoi du fichier a marche, mais l'import Excel a echoue." detail={uploadDetail} />
        ) : null}

        <FormulaireFichier
          action={uploadWorkbookAction}
          classeBouton="rounded-full bg-sky-700 px-5 py-3 text-sm font-semibold text-white transition hover:bg-sky-600"
          libelle="Envoyer le fichier Excel"
        />

        <div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-4 text-sm">
          <p className="font-semibold text-slate-900">Statut import</p>
          <p className="mt-2 text-slate-700">{importStatus.message}</p>
          {importStatus.updatedAt ? (
            <p className="mt-1 text-xs text-slate-500">Maj : {importStatus.updatedAt}</p>
          ) : null}
          {importStatus.details ? (
            <pre className="mt-3 whitespace-pre-wrap break-words rounded-xl bg-white px-3 py-3 text-xs text-slate-700">
              {importStatus.details}
            </pre>
          ) : null}
        </div>
      </article>
    </section>
  );
}
