// Le tableau d'une zone du Dispatcher, commun au Ravitailleur par ligne et au Dispatch d'un programme : les
// colonnes de gauche propres a l'ecran, puis CODE / QT CARTON / QT VRAC modifiables, puis les besoins
// d'emballage. Une colonne de besoin entierement vide pour la zone est retiree (ecran ET impression).
import type { ComponentType, ReactNode } from "react";
import type { DispatcherRowEditorProps } from "./dispatcher-cellules";

export type ArticleProductionInfo = {
  piece_par_carton: number | null;
  dispenseur_pcs_carton: number | null;
  besoin_pot_flacon: boolean | null;
  besoin_capsule: boolean | null;
  besoin_sleeve: boolean | null;
  besoin_carton: boolean | null;
  besoin_etiquette: boolean | null;
  besoin_etui: boolean | null;
  besoin_dispenseur: boolean | null;
};

type LigneTableau = {
  id: number;
  article_id: number | null;
  code: string | null;
  qt_carton: number | null;
  qt_vrac: number | null;
};

// Nb total de pieces = cartons x pieces par carton (parametre de l'article).
function computePieces(qtCarton: number | null, piecePerCarton: number | null | undefined) {
  if (!qtCarton || !piecePerCarton) return null;
  return qtCarton * piecePerCarton;
}

// Dispenseur : cartons x dispenseurs par carton (pas via le nombre de pieces).
function computeDispenseur(qtCarton: number | null, dispenseurPcsCarton: number | null | undefined) {
  if (!qtCarton || !dispenseurPcsCarton) return null;
  return qtCarton * dispenseurPcsCarton;
}

function formatCell(value: number | null) {
  if (value === null) return "";
  return Math.round(value).toLocaleString("fr-FR");
}

type ColonneBesoin = {
  titre: string;
  besoin: keyof ArticleProductionInfo;
  quantite: (ligne: LigneTableau, article: ArticleProductionInfo) => number | null;
};

const pieces: ColonneBesoin["quantite"] = (ligne, article) => computePieces(ligne.qt_carton, article.piece_par_carton);

const COLONNES_BESOIN: ColonneBesoin[] = [
  { titre: "FLACON/POT", besoin: "besoin_pot_flacon", quantite: pieces },
  { titre: "CAPSULE/POMPE", besoin: "besoin_capsule", quantite: pieces },
  { titre: "SLEEVE", besoin: "besoin_sleeve", quantite: pieces },
  { titre: "CARTON", besoin: "besoin_carton", quantite: (ligne) => ligne.qt_carton },
  { titre: "ETIQUETE", besoin: "besoin_etiquette", quantite: pieces },
  { titre: "NB ETUIT", besoin: "besoin_etui", quantite: pieces },
  {
    titre: "DISPENSEUR",
    besoin: "besoin_dispenseur",
    quantite: (ligne, article) => computeDispenseur(ligne.qt_carton, article.dispenseur_pcs_carton),
  },
];

export type ColonneDeTete<L> = { titre: string; valeur: (ligne: L) => ReactNode; gras?: boolean };

export function TableauDispatcher<L extends LigneTableau>({
  zone,
  lignes,
  articlesInfo,
  colonnesDeTete,
  Editeur,
  canEdit,
  largeurs,
  messageVide,
}: {
  zone: string;
  lignes: L[];
  articlesInfo: Map<number, ArticleProductionInfo>;
  colonnesDeTete: ColonneDeTete<L>[];
  Editeur: ComponentType<DispatcherRowEditorProps>;
  canEdit: boolean;
  largeurs?: Record<string, string>;
  messageVide?: string;
}) {
  const articleDe = (ligne: L) => (ligne.article_id ? articlesInfo.get(ligne.article_id) : undefined);
  const besoins = COLONNES_BESOIN.filter((colonne) => lignes.some((ligne) => articleDe(ligne)?.[colonne.besoin]));
  const titres = [
    ...colonnesDeTete.map((colonne) => colonne.titre),
    "CODE",
    "QT CARTON",
    "QT VRAC",
    ...besoins.map((colonne) => colonne.titre),
  ];

  return (
    <div className="overflow-x-auto">
      <table className="min-w-full border-collapse text-left text-sm">
        {largeurs ? (
          <colgroup>
            {titres.map((titre) => (
              <col key={titre} style={{ width: largeurs[titre] }} />
            ))}
          </colgroup>
        ) : null}
        <thead>
          <tr>
            <th
              colSpan={titres.length}
              className="border border-slate-300 bg-slate-300 px-3 py-2 text-center font-bold text-slate-900"
            >
              {zone}
            </th>
          </tr>
          <tr>
            {titres.map((titre) => (
              <th key={titre} className="border border-slate-300 bg-slate-200 px-3 py-2 text-center font-bold text-slate-900">
                {titre}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {messageVide && lignes.length === 0 ? (
            <tr>
              <td colSpan={titres.length} className="border border-slate-300 bg-white px-3 py-4 text-center text-slate-400">
                {messageVide}
              </td>
            </tr>
          ) : (
            lignes.map((ligne) => {
              const article = articleDe(ligne);

              return (
                <tr key={ligne.id}>
                  {colonnesDeTete.map((colonne) => (
                    <td
                      key={colonne.titre}
                      className={`border border-slate-300 bg-white px-3 py-3${colonne.gras ? " font-semibold" : ""}`}
                    >
                      {colonne.valeur(ligne)}
                    </td>
                  ))}
                  <Editeur
                    id={ligne.id}
                    initialCode={ligne.code || ""}
                    initialQtCarton={ligne.qt_carton}
                    initialQtVrac={ligne.qt_vrac}
                    canEdit={canEdit}
                  />
                  {besoins.map((colonne) => (
                    <td key={colonne.titre} className="border border-slate-300 bg-white px-3 py-3">
                      {article?.[colonne.besoin] ? formatCell(colonne.quantite(ligne, article)) : ""}
                    </td>
                  ))}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
