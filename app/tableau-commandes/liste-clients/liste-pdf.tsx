// La liste des clients telle qu'elle sort en PDF (bouton "Télécharger en PDF") : invisible a l'ecran, A4 vertical.
// Page 1 : la synthese (compteurs, chargements du jour, camions par client). Ensuite la liste : une ligne par camion, dans l'ordre et les
// couleurs de l'ecran. Les pages sont decoupees ici : une page trop longue serait reduite par le PDF.

import { compterParStatut, type LigneAffichee, type StatutListe } from "@/lib/liste-clients-commandes";

const STATUTS: Record<StatutListe, { libelle: string; fort: string; clair: string; texte: string }> = {
  BL_TRANSFORME: { libelle: "BL transformé", fort: "#16a34a", clair: "#dcfce7", texte: "#14532d" },
  EN_COURS: { libelle: "En cours", fort: "#eab308", clair: "#fef9c3", texte: "#713f12" },
  STAND: { libelle: "Stand", fort: "#f97316", clair: "#ffedd5", texte: "#7c2d12" },
};

const ORDRE: StatutListe[] = ["BL_TRANSFORME", "EN_COURS", "STAND"];

// Clients par page dans la synthese (la 1ere page porte aussi les compteurs)
const CLIENTS_PAGE_1 = 30;
const CLIENTS_SUITE = 40;
// Camions nommes au plus dans le bandeau "Chargement aujourd'hui" (ils sont tous marques dans la liste)
const CHARGEMENTS_NOMMES = 12;
// Place d'une page de la liste, en hauteurs de ligne simple
const PLACE = 34;
const PLACE_TITRE = 1.3;
const PLACE_LIGNE_CHARGEE = 1.6;

type Client = {
  nom: string;
  total: number;
  parStatut: Record<StatutListe, number>;
  dateIso: string | null;
  dateAffichee: string;
};

// Camions par client, le plus gros d'abord ; la date est la plus ancienne de ses lignes
function camionsParClient(lignes: LigneAffichee[]) {
  const clients = new Map<string, Client>();
  for (const ligne of lignes) {
    const cle = ligne.client.toLocaleLowerCase("fr");
    const client = clients.get(cle) ?? { nom: ligne.client, total: 0, parStatut: { BL_TRANSFORME: 0, EN_COURS: 0, STAND: 0 }, dateIso: null, dateAffichee: "" };
    client.total += 1;
    client.parStatut[ligne.statut] += 1;
    if (ligne.dateIso && (!client.dateIso || ligne.dateIso < client.dateIso)) {
      client.dateIso = ligne.dateIso;
      client.dateAffichee = ligne.dateAffichee;
    }
    clients.set(cle, client);
  }
  return [...clients.values()].sort((a, b) => b.total - a.total || a.nom.localeCompare(b.nom, "fr", { sensitivity: "base" }));
}

type Rangee = { titre: StatutListe; suite: boolean } | { ligne: LigneAffichee; numero: number };

// Les pages de la liste : un titre a chaque couleur, repris "(suite)" en haut de page, jamais seul en bas de page
function pagesDeLaListe(lignes: LigneAffichee[]) {
  const pages: Rangee[][] = [];
  let page: Rangee[] = [];
  let place = 0;
  let courant: StatutListe | null = null;

  lignes.forEach((ligne, index) => {
    const nouveau = ligne.statut !== courant;
    const hauteur = ligne.chargeAujourdhui ? PLACE_LIGNE_CHARGEE : 1;
    if (page.length && place + hauteur + (nouveau ? PLACE_TITRE : 0) > PLACE) {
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
  if (page.length) pages.push(page);
  return pages;
}

function paquets<T>(elements: T[], premier: number, suivants: number) {
  const resultat: T[][] = [elements.slice(0, premier)];
  for (let debut = premier; debut < elements.length; debut += suivants) resultat.push(elements.slice(debut, debut + suivants));
  return resultat;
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
.liste-pdf .lp-page { display: flex; flex-direction: column; min-height: 99vh; padding: 10mm 11mm 7mm; break-after: page; box-sizing: border-box; }
.liste-pdf .lp-page:last-child { break-after: auto; }
.liste-pdf .lp-bandeau { display: flex; justify-content: space-between; align-items: flex-end; gap: 8mm; background: #0f172a; color: #fff; border-radius: 4mm; padding: 5mm 7mm; }
.liste-pdf .lp-marque { font-size: 10px; font-weight: 700; letter-spacing: 0.2em; text-transform: uppercase; color: #fdba74; }
.liste-pdf .lp-grand-titre { font-size: 27px; font-weight: 900; line-height: 1.15; margin-top: 1mm; }
.liste-pdf .lp-sous-titre { color: #cbd5e1; font-size: 11px; margin-top: 1mm; }
.liste-pdf .lp-date { text-align: right; white-space: nowrap; }
.liste-pdf .lp-date span { display: block; color: #cbd5e1; font-size: 10px; }
.liste-pdf .lp-date strong { font-size: 16px; }
.liste-pdf .lp-cartes { display: grid; grid-template-columns: repeat(4, 1fr); gap: 3.5mm; margin-top: 4mm; }
.liste-pdf .lp-carte { border-radius: 3mm; border-top: 4px solid; padding: 2.5mm 4mm 3mm; }
.liste-pdf .lp-carte p { font-size: 10.5px; font-weight: 700; }
.liste-pdf .lp-carte strong { display: inline-block; font-size: 30px; font-weight: 900; line-height: 1.1; margin-right: 1.5mm; }
.liste-pdf .lp-carte span { font-size: 10px; }
.liste-pdf .lp-charge { margin-top: 3.5mm; border-radius: 3mm; background: #0f172a; color: #fff; padding: 2.5mm 4mm; font-weight: 700; }
.liste-pdf .lp-section { font-size: 13px; font-weight: 800; margin: 5mm 0 2mm; }
.liste-pdf .lp-entete { display: flex; justify-content: space-between; align-items: baseline; gap: 6mm; border-bottom: 2px solid #0f172a; padding-bottom: 2.5mm; margin-bottom: 4mm; }
.liste-pdf .lp-entete strong { font-size: 18px; font-weight: 900; }
.liste-pdf .lp-entete span { color: #64748b; font-size: 10px; white-space: nowrap; }
.liste-pdf table { width: 100%; border-collapse: collapse; table-layout: fixed; }
.liste-pdf th { background: #0f172a; color: #fff; font-size: 10px; font-weight: 700; text-align: left; padding: 2mm 2mm; vertical-align: bottom; }
.liste-pdf td { padding: 1.4mm 2mm; border-bottom: 1px solid #fff; vertical-align: middle; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.liste-pdf .lp-centre { text-align: center; }
.liste-pdf .lp-clients td { border-bottom: 1px solid #e2e8f0; padding-top: 1.2mm; padding-bottom: 1.2mm; }
.liste-pdf .lp-clients tbody tr:nth-child(even) td { background: #f8fafc; }
.liste-pdf .lp-nom { font-weight: 800; }
.liste-pdf .lp-pastille { display: inline-block; min-width: 8mm; border-radius: 3mm; padding: 0 2mm; text-align: center; font-weight: 800; }
.liste-pdf .lp-titre-couleur td { color: #fff; font-weight: 900; font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; padding-top: 1.8mm; padding-bottom: 1.8mm; }
.liste-pdf .lp-camion { font-size: 9.5px; font-weight: 600; color: #475569; margin-left: 1.5mm; }
.liste-pdf .lp-aujourdhui { display: block; width: fit-content; margin-top: 0.6mm; border-radius: 3mm; background: #0f172a; color: #fff; font-size: 9px; font-weight: 800; padding: 0 2mm; }
.liste-pdf .lp-note { font-weight: 500; color: #475569; font-size: 10px; }
.liste-pdf .lp-pied { display: flex; justify-content: space-between; margin-top: auto; padding-top: 3mm; color: #94a3b8; font-size: 9px; }
`;

export function ListePdf({ titre, editeLe, lignes }: { titre: string; editeLe: string; lignes: LigneAffichee[] }) {
  const totaux = compterParStatut(lignes);
  const clients = camionsParClient(lignes);
  const chargees = lignes.filter((ligne) => ligne.chargeAujourdhui);
  const nommees = chargees.slice(0, CHARGEMENTS_NOMMES);
  // Le bandeau des chargements du jour prend la place de quelques clients sur la 1ere page
  const synthese = paquets(clients, CLIENTS_PAGE_1 - (chargees.length ? 2 + Math.ceil(nommees.length / 3) : 0), CLIENTS_SUITE);
  const liste = pagesDeLaListe(lignes);
  const nombreDePages = synthese.length + liste.length;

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

      {synthese.map((paquet, index) => (
        <div key={`synthese-${index}`} className="lp-page">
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

              {chargees.length > 0 ? (
                <p className="lp-charge">
                  Chargement aujourd&apos;hui ({chargees.length}) :{" "}
                  {nommees.map((ligne) => `${ligne.client}${ligne.numeroProforma ? ` #${ligne.numeroProforma}` : ""}`).join("  ·  ")}
                  {chargees.length > nommees.length ? `  … et ${chargees.length - nommees.length} autres, marqués dans la liste` : ""}
                </p>
              ) : null}
              <p className="lp-section">Camions par client ({clients.length} client{clients.length > 1 ? "s" : ""})</p>
            </>
          ) : (
            <div className="lp-entete">
              <strong>Camions par client (suite)</strong>
              <span>{titre}</span>
            </div>
          )}

          <table className="lp-clients">
            <colgroup>
              <col />
              <col style={{ width: "27mm" }} />
              <col style={{ width: "22mm" }} />
              <col style={{ width: "20mm" }} />
              <col style={{ width: "18mm" }} />
              <col style={{ width: "30mm" }} />
            </colgroup>
            <thead>
              <tr>
                <th>Client</th>
                {ORDRE.map((statut) => (
                  <th key={statut} className="lp-centre">
                    {STATUTS[statut].libelle}
                  </th>
                ))}
                <th className="lp-centre">Total</th>
                <th>Première date</th>
              </tr>
            </thead>
            <tbody>
              {paquet.map((client) => (
                <tr key={client.nom}>
                  <td className="lp-nom">{client.nom}</td>
                  {ORDRE.map((statut) => (
                    <td key={statut} className="lp-centre">
                      {client.parStatut[statut] > 0 ? (
                        <span className="lp-pastille" style={{ background: STATUTS[statut].clair, color: STATUTS[statut].texte }}>
                          {client.parStatut[statut]}
                        </span>
                      ) : (
                        "-"
                      )}
                    </td>
                  ))}
                  <td className="lp-centre lp-nom">{client.total}</td>
                  <td>{client.dateAffichee || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {pied(index + 1)}
        </div>
      ))}

      {liste.map((rangees, index) => (
        <div key={`liste-${index}`} className="lp-page">
          <div className="lp-entete">
            <strong>{titre}</strong>
            <span>
              {lignes.length} {camions(lignes.length)} · édité le {editeLe}
            </span>
          </div>

          <table>
            <colgroup>
              <col style={{ width: "10mm" }} />
              <col />
              <col style={{ width: "32mm" }} />
              <col style={{ width: "30mm" }} />
              <col style={{ width: "25mm" }} />
              <col style={{ width: "33mm" }} />
            </colgroup>
            <thead>
              <tr>
                <th className="lp-centre">N°</th>
                <th>Client</th>
                <th>N° proforma</th>
                <th>N° BL</th>
                <th>Date BL</th>
                <th>Mise à disposition</th>
              </tr>
            </thead>
            <tbody>
              {rangees.map((rangee) => {
                if ("titre" in rangee) {
                  const couleur = STATUTS[rangee.titre];
                  return (
                    <tr key={`titre-${rangee.titre}`} className="lp-titre-couleur">
                      <td colSpan={6} style={{ background: couleur.fort }}>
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
                      {ligne.client}
                      {ligne.chargeAujourdhui ? <span className="lp-aujourdhui">Chargement aujourd&apos;hui</span> : null}
                    </td>
                    <td className="lp-nom" style={fond}>
                      {ligne.numeroProforma ? `#${ligne.numeroProforma}` : "-"}
                      {ligne.camion ? (
                        <span className="lp-camion">
                          ({ligne.camion.rang}/{ligne.camion.total})
                        </span>
                      ) : null}
                    </td>
                    <td className="lp-nom" style={fond}>
                      {ligne.numeroBl || "-"}
                    </td>
                    <td style={fond}>{ligne.dateBl || "-"}</td>
                    <td style={fond}>
                      {ligne.dateIso ? <span className="lp-nom">{ligne.dateAffichee}</span> : <span className="lp-note">{ligne.dateAffichee || "Pas de date"}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {pied(synthese.length + index + 1)}
        </div>
      ))}
    </div>
  );
}
