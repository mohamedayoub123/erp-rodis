import type { ComponentProps, ReactNode } from "react";
import {
  uploadClientsWorkbookAction,
  uploadCommandeWorkbookAction,
  uploadDataWorkbookAction,
  uploadEntrerWorkbookAction,
} from "./actions";
import { ErreurImport, FormulaireFichier, MAUVAIS_TYPE_DE_FICHIER, Message } from "./briques";

type Import = {
  // debut du code de retour dans l'adresse : "<code>-ok", "<code>-error"...
  code: string;
  titre: string;
  description: ReactNode;
  reussi: string;
  vide: string;
  sansFeuille?: string;
  echec: string;
  action: ComponentProps<"form">["action"];
  libelleBouton: string;
  classeCarte: string;
  classeTitre: string;
  classeBouton: string;
};

const IMPORTS: Import[] = [
  {
    code: "data",
    titre: "Import Data",
    description: (
      <>
        Envoie ici un fichier qui contient la feuille <span className="font-semibold">Data</span>.
      </>
    ),
    reussi: "La feuille Data a ete importee avec succes.",
    vide: "Choisis un fichier pour Data.",
    sansFeuille: "Le fichier n'a pas la feuille Data.",
    echec: "L'import Data a echoue.",
    action: uploadDataWorkbookAction,
    libelleBouton: "Envoyer Data",
    classeCarte: "rounded-[2rem] border border-violet-200 bg-white p-6 shadow-[0_18px_40px_rgba(139,92,246,0.08)]",
    classeTitre: "text-xl font-bold text-violet-950",
    classeBouton: "rounded-full bg-violet-700 px-5 py-3 text-sm font-semibold text-white transition hover:bg-violet-600",
  },
  {
    code: "entrer",
    titre: "Import Entrer",
    description: (
      <>
        Envoie ici un fichier qui contient la feuille <span className="font-semibold">entrer</span>.
      </>
    ),
    reussi: "La feuille entrer a ete importee avec succes.",
    vide: "Choisis un fichier pour entrer.",
    sansFeuille: "Le fichier n'a pas la feuille entrer.",
    echec: "L'import entrer a echoue.",
    action: uploadEntrerWorkbookAction,
    libelleBouton: "Envoyer Entrer",
    classeCarte: "rounded-[2rem] border border-emerald-200 bg-white p-6 shadow-[0_18px_40px_rgba(16,185,129,0.08)]",
    classeTitre: "text-xl font-bold text-emerald-950",
    classeBouton: "rounded-full bg-emerald-700 px-5 py-3 text-sm font-semibold text-white transition hover:bg-emerald-600",
  },
  {
    code: "commande",
    titre: "Import Commande",
    description: (
      <>
        Envoie ici le fichier des commandes Excel. Si la <span className="font-semibold">proforma</span> existe deja, elle sera remplacee.
      </>
    ),
    reussi: "Les commandes ont ete importees avec succes.",
    vide: "Choisis un fichier pour les commandes.",
    echec: "L'import commandes a echoue.",
    action: uploadCommandeWorkbookAction,
    libelleBouton: "Envoyer Commande",
    classeCarte: "rounded-[2rem] border border-sky-200 bg-white p-6 shadow-[0_18px_40px_rgba(14,165,233,0.08)]",
    classeTitre: "text-xl font-bold text-sky-950",
    classeBouton: "rounded-full bg-sky-700 px-5 py-3 text-sm font-semibold text-white transition hover:bg-sky-600",
  },
  {
    code: "clients",
    titre: "Import Clients",
    description: "Envoie ici le fichier des clients (Client / Pays / type). Si le client existe deja, il sera mis a jour.",
    reussi: "Les clients ont ete importes avec succes.",
    vide: "Choisis un fichier pour les clients.",
    echec: "L'import clients a echoue.",
    action: uploadClientsWorkbookAction,
    libelleBouton: "Envoyer Clients",
    classeCarte: "rounded-[2rem] border border-lime-200 bg-white p-6 shadow-[0_18px_40px_rgba(101,163,13,0.08)]",
    classeTitre: "text-xl font-bold text-lime-950",
    classeBouton: "rounded-full bg-lime-700 px-5 py-3 text-sm font-semibold text-white transition hover:bg-lime-600",
  },
];

export function ImportsExcel({ uploadState, uploadDetail }: { uploadState: string; uploadDetail: string }) {
  return (
    <section className="grid gap-6 lg:grid-cols-3">
      {IMPORTS.map((imp) => (
        <article key={imp.code} className={imp.classeCarte}>
          <h2 className={imp.classeTitre}>{imp.titre}</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">{imp.description}</p>

          {uploadState === `${imp.code}-ok` ? <Message ton="ok">{imp.reussi}</Message> : null}
          {uploadState === `${imp.code}-empty` ? <Message ton="refus">{imp.vide}</Message> : null}
          {uploadState === `${imp.code}-badtype` ? <Message ton="refus">{MAUVAIS_TYPE_DE_FICHIER}</Message> : null}
          {imp.sansFeuille && uploadState === `${imp.code}-sheet` ? (
            <Message ton="refus">{imp.sansFeuille}</Message>
          ) : null}
          {uploadState === `${imp.code}-error` ? <ErreurImport titre={imp.echec} detail={uploadDetail} /> : null}

          <FormulaireFichier action={imp.action} classeBouton={imp.classeBouton} libelle={imp.libelleBouton} />
        </article>
      ))}
    </section>
  );
}
