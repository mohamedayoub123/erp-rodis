// La liste des clients telle qu'elle sort en PDF (bouton "Télécharger en PDF") : invisible a l'ecran, A4 vertical.
// Le titre et les compteurs en haut de la 1ere page, puis tout de suite la liste : une ligne par camion, dans l'ordre et les couleurs de
// l'ecran. Les pages sont decoupees ici : une page trop longue serait reduite par le PDF.

import { compterParStatut, type LigneAffichee, type StatutListe } from "@/lib/liste-clients-commandes";
import { SigneCamion, SigneDeclaration } from "./signes";

const STATUTS: Record<StatutListe, { libelle: string; fort: string; clair: string; texte: string }> = {
  BL_TRANSFORME: { libelle: "BL transformé", fort: "#16a34a", clair: "#dcfce7", texte: "#14532d" },
  EN_COURS: { libelle: "En cours", fort: "#eab308", clair: "#fef9c3", texte: "#713f12" },
  STAND: { libelle: "Stand", fort: "#f97316", clair: "#ffedd5", texte: "#7c2d12" },
};

const ORDRE: StatutListe[] = ["BL_TRANSFORME", "EN_COURS", "STAND"];

// "2026-12-11" -> "11/12/2026"
const jourEcrit = (iso: string) => (iso ? iso.split("-").reverse().join("/") : "-");
// Place d'une page de la liste, en hauteurs de ligne simple
const PLACE = 33;
// La 1ere page porte aussi le titre et les compteurs : moins de lignes
const PLACE_PAGE_1 = 26;
const PLACE_TITRE = 1.3;
const PLACE_LIGNE_DOUBLE = 1.5;
// Au-dela, le nom du client ou le numero de BL passe sur une ligne de plus
const NOM_PAR_LIGNE = 22;
const BL_PAR_LIGNE = 12;

type Rangee = { titre: StatutListe; suite: boolean } | { ligne: LigneAffichee; numero: number };

// Les pages de la liste : un titre a chaque couleur, repris "(suite)" en haut de page, jamais seul en bas de page
function pagesDeLaListe(lignes: LigneAffichee[]) {
  const pages: Rangee[][] = [];
  let page: Rangee[] = [];
  let place = 0;
  let courant: StatutListe | null = null;

  lignes.forEach((ligne, index) => {
    const nouveau = ligne.statut !== courant;
    // Deux lignes de texte ou plus : nom long, chargement aujourd'hui sous le client, date sous le numero de BL
    const lignesDuClient = Math.max(1, Math.ceil(ligne.client.length / NOM_PAR_LIGNE)) + (ligne.chargeAujourdhui ? 1 : 0);
    const lignesDuBl = Math.ceil(ligne.numeroBl.length / BL_PAR_LIGNE) + (ligne.dateBl ? 1 : 0);
    const hauteur = 1 + (Math.max(lignesDuClient, lignesDuBl, 1) - 1) * (PLACE_LIGNE_DOUBLE - 1);
    if (page.length && place + hauteur + (nouveau ? PLACE_TITRE : 0) > (pages.length ? PLACE : PLACE_PAGE_1)) {
      pages.push(page);
      page = [];
      place = 0;
    }
    if (nouveau || !page.length) {
      page.push({ titre: ligne.statut, suite: !nouveau });
      place += PLACE_TITRE;
    }
    courant = ligne.statut;
    page.push({ ligne, numero: index + 1 });
    place += hauteur;
  });
  if (page.length || !pages.length) pages.push(page);
  return pages;
}

const camions = (nombre: number) => `camion${nombre > 1 ? "s" : ""}`;

const STYLE = `
@media print {
  @page { size: A4 portrait; margin: 0; }
  html { zoom: 1 !important; }
  html, body { background: #fff !important; }
  body { padding: 0 !important; margin: 0 !important; min-height: 0 !important; }
  div:has(.liste-pdf) { display: block !important; min-height: 0 !important; }
}
.liste-pdf { color: #0f172a; font-size: 11.5px; line-height: 1.35; }
.liste-pdf, .liste-pdf * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.liste-pdf .lp-page { display: flex; flex-direction: column; min-height: 99vh; padding: 10mm 5mm 7mm; break-after: page; box-sizing: border-box; }
.liste-pdf .lp-page:last-child { break-after: auto; }
.liste-pdf .lp-bandeau { display: flex; justify-content: space-between; align-items: flex-end; gap: 8mm; background: #0f172a; color: #fff; border-radius: 4mm; padding: 5mm 7mm; }
.liste-pdf .lp-marque { font-size: 10px; font-weight: 700; letter-spacing: 0.2em; text-transform: uppercase; color: #fdba74; }
.liste-pdf .lp-grand-titre { font-size: 27px; font-weight: 900; line-height: 1.15; margin-top: 1mm; }
.liste-pdf .lp-sous-titre { color: #cbd5e1; font-size: 11px; margin-top: 1mm; }
.liste-pdf .lp-date { text-align: right; white-space: nowrap; }
.liste-pdf .lp-date span { display: block; color: #cbd5e1; font-size: 10px; }
.liste-pdf .lp-date strong { font-size: 16px; }
.liste-pdf .lp-cartes { display: grid; grid-template-columns: repeat(4, 1fr); gap: 3.5mm; margin: 4mm 0; }
.liste-pdf .lp-carte { border-radius: 3mm; border-top: 4px solid; padding: 2.5mm 4mm 3mm; }
.liste-pdf .lp-carte p { font-size: 10.5px; font-weight: 700; }
.liste-pdf .lp-carte strong { display: inline-block; font-size: 30px; font-weight: 900; line-height: 1.1; margin-right: 1.5mm; }
.liste-pdf .lp-carte span { font-size: 10px; }
.liste-pdf .lp-entete { display: flex; justify-content: space-between; align-items: baseline; gap: 6mm; border-bottom: 2px solid #0f172a; padding-bottom: 2.5mm; margin-bottom: 4mm; }
.liste-pdf .lp-entete strong { font-size: 18px; font-weight: 900; }
.liste-pdf .lp-entete span { color: #64748b; font-size: 10px; white-space: nowrap; }
.liste-pdf table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 11px; }
.liste-pdf th { background: #0f172a; color: #fff; font-size: 9px; font-weight: 700; text-align: left; padding: 2mm 1.2mm; vertical-align: bottom; }
.liste-pdf td { padding: 1.4mm 1.5mm; border-bottom: 1px solid #fff; vertical-align: middle; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.liste-pdf .lp-centre { text-align: center; }
.liste-pdf th.lp-centre, .liste-pdf td.lp-centre { padding-left: 0.5mm; padding-right: 0.5mm; }
.liste-pdf td.lp-entier { white-space: normal; overflow-wrap: anywhere; }
.liste-pdf .lp-nom { font-weight: 800; }
.liste-pdf td.lp-d { padding-left: 1mm; padding-right: 0; font-size: 10.5px; }
.liste-pdf .lp-date-bl { font-size: 10px; white-space: nowrap; }
.liste-pdf .lp-titre-couleur td { color: #fff; font-weight: 900; font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; padding-top: 1.8mm; padding-bottom: 1.8mm; }
.liste-pdf .lp-camion { font-size: 9.5px; font-weight: 600; color: #475569; margin-left: 1.5mm; }
.liste-pdf .lp-aujourdhui { display: block; width: fit-content; margin-top: 0.6mm; border-radius: 3mm; background: #0f172a; color: #fff; font-size: 9px; font-weight: 800; padding: 0 2mm; }
.liste-pdf .lp-note { font-weight: 500; color: #475569; font-size: 10px; }
.liste-pdf .lp-etat { font-size: 9px; font-weight: 800; }
.liste-pdf .lp-bl { display: block; }
.liste-pdf td .lp-bl { font-size: 10px; }
.liste-pdf .lp-pied { display: flex; justify-content: space-between; margin-top: auto; padding-top: 3mm; color: #94a3b8; font-size: 9px; }
`;

export function ListePdf({ titre, editeLe, lignes }: { titre: string; editeLe: string; lignes: LigneAffichee[] }) {
  const totaux = compterParStatut(lignes);
  const liste = pagesDeLaListe(lignes);
  const nombreDePages = liste.length;

  const pied = (page: number) => (
    <div className="lp-pied">
      <span>ERP Rodis · {titre} · {editeLe}</span>
      <span>
        Page {page} / {nombreDePages}
      </span>
    </div>
  );

  return (
    <div className="print-only liste-pdf">
      <style>{STYLE}</style>

      {liste.map((rangees, index) => (
        <div key={`liste-${index}`} className="lp-page">
          {index === 0 ? (
            <>
              <div className="lp-bandeau">
                <div>
                  <p className="lp-marque">ERP Rodis</p>
                  <p className="lp-grand-titre">{titre}</p>
                  <p className="lp-sous-titre">Tableau de commande · une ligne par camion</p>
                </div>
                <div className="lp-date">
                  <span>Édité le</span>
                  <strong>{editeLe}</strong>
                </div>
              </div>

              <div className="lp-cartes">
                <div className="lp-carte" style={{ background: "#f1f5f9", borderColor: "#0f172a" }}>
                  <p>Total</p>
                  <strong>{lignes.length}</strong>
                  <span>{camions(lignes.length)}</span>
                </div>
                {ORDRE.map((statut) => (
                  <div key={statut} className="lp-carte" style={{ background: STATUTS[statut].clair, borderColor: STATUTS[statut].fort, color: STATUTS[statut].texte }}>
                    <p>{STATUTS[statut].libelle}</p>
                    <strong>{totaux[statut]}</strong>
                    <span>{camions(totaux[statut])}</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="lp-entete">
              <strong>{titre}</strong>
              <span>
                {lignes.length} {camions(lignes.length)} · édité le {editeLe}
              </span>
            </div>
          )}

          <table>
            <colgroup>
              <col style={{ width: "8mm" }} />
              <col style={{ width: "27mm" }} />
              <col />
              <col style={{ width: "21mm" }} />
              <col style={{ width: "19mm" }} />
              <col style={{ width: "21mm" }} />
              <col style={{ width: "21mm" }} />
              <col style={{ width: "21mm" }} />
              <col style={{ width: "11mm" }} />
              <col style={{ width: "15mm" }} />
            </colgroup>
            <thead>
              <tr>
                <th className="lp-centre">N°</th>
                <th>N° proforma</th>
                <th>Client</th>
                <th>État</th>
                <th>
                  N° BL<span className="lp-bl">Date BL</span>
                </th>
                <th>Mise à disposition</th>
                <th>Planification chargement</th>
                <th>Disponibilité camion</th>
                <th className="lp-centre">Camion</th>
                <th className="lp-centre">Déclaration</th>
              </tr>
            </thead>
            <tbody>
              {rangees.map((rangee) => {
                if ("titre" in rangee) {
                  const couleur = STATUTS[rangee.titre];
                  return (
                    <tr key={`titre-${rangee.titre}`} className="lp-titre-couleur">
                      <td colSpan={10} style={{ background: couleur.fort }}>
                        {couleur.libelle} · {totaux[rangee.titre]} {camions(totaux[rangee.titre])}
                        {rangee.suite ? " (suite)" : ""}
                      </td>
                    </tr>
                  );
                }
                const { ligne, numero } = rangee;
                const fond = { background: STATUTS[ligne.statut].clair };
                return (
                  <tr key={ligne.cle}>
                    <td className="lp-centre" style={{ ...fond, borderLeft: `4px solid ${STATUTS[ligne.statut].fort}` }}>
                      {numero}
                    </td>
                    <td className="lp-nom" style={fond}>
                      {ligne.numeroProforma ? `#${ligne.numeroProforma}` : "-"}
                      {ligne.camion ? (
                        <span className="lp-camion">
                          ({ligne.camion.rang}/{ligne.camion.total})
                        </span>
                      ) : null}
                    </td>
                    <td className="lp-nom lp-entier" style={fond}>
                      {ligne.client}
                      {ligne.chargeAujourdhui ? <span className="lp-aujourdhui">Chargement aujourd&apos;hui</span> : null}
                    </td>
                    <td className="lp-etat" style={{ ...fond, color: STATUTS[ligne.statut].texte }}>
                      {STATUTS[ligne.statut].libelle}
                    </td>
                    <td className="lp-entier" style={fond}>
                      {ligne.numeroBl ? <span className="lp-nom lp-bl">{ligne.numeroBl}</span> : null}
                      <span className="lp-date-bl">{ligne.dateBl || (ligne.numeroBl ? "" : "-")}</span>
                    </td>
                    <td className="lp-d" style={fond}>
                      {ligne.dateIso ? <span className="lp-nom">{ligne.dateAffichee}</span> : <span className="lp-note">{ligne.dateAffichee || "Pas de date"}</span>}
                    </td>
                    <td className="lp-nom lp-d" style={fond}>
                      {jourEcrit(ligne.planifChargement)}
                    </td>
                    <td className="lp-nom lp-d" style={fond}>
                      {jourEcrit(ligne.dispoCamion)}
                    </td>
                    <td className="lp-centre" style={fond}>
                      <SigneCamion ok={ligne.camionOk} />
                    </td>
                    <td className="lp-centre" style={fond}>
                      <SigneDeclaration ok={ligne.declaration} taille={14} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {pied(index + 1)}
        </div>
      ))}
    </div>
  );
}
