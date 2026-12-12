// Le rapport tel qu'il sort en PDF : invisible a l'ecran, seul imprime (la page a l'ecran est marquee .no-print).
// 4 pages A4 : la synthese, le detail des couts, le vrac par type de produit, le conditionnement. Memes calculs que l'ecran.

import { repartir } from "@/lib/composition-vrac";
import type { LigneTypeVrac } from "@/lib/composition-vrac-donnees";
import { estPlastique, type PoidsPrix } from "@/lib/conditionnement-poids-prix";
import type { ConditionnementUtilise } from "@/lib/conditionnement-utilise";
import {
  detailDesCharges,
  groupesDuResume,
  lignesDuResume,
  manquesDuResume,
  prixMpDuType,
  totalDuResume,
  type DonneesResume,
  type GroupeResume,
  type LigneResume,
  type Prix100Kg,
} from "@/lib/resume-couts";

const nombre = (valeur: number, decimales = 0) => valeur.toLocaleString("fr-FR", { maximumFractionDigits: decimales });

// 542 892 425 -> "542,9 millions" ; 1 250 000 000 -> "1,25 milliard" ; en dessous d'un million : le nombre entier.
// En toutes lettres : "M" et "Md" ne se comprennent pas.
function court(valeur: number): string {
  const enLettres = (quantite: number, mot: string) => `${nombre(quantite, mot === "milliard" ? 2 : 1)} ${mot}${quantite >= 2 ? "s" : ""}`;
  if (valeur >= 1_000_000_000) return enLettres(valeur / 1_000_000_000, "milliard");
  if (valeur >= 1_000_000) return enLettres(valeur / 1_000_000, "million");
  return nombre(valeur);
}

const pourcent = (partie: number, total: number) => (total > 0 ? `${nombre((partie / total) * 100, (partie / total) * 100 < 10 ? 1 : 0)} %` : "-");

const COULEURS: Record<GroupeResume, string> = { matieres: "#257de0", energie: "#f47230", salaires: "#00b894" };
const COMPOSITION = { eau: "#a8cbf3", base: "#5a93d8", mp: "#1d4f8f" };

const STYLE = `
@media print {
  @page { size: A4 portrait; margin: 0; }
  html { zoom: 1 !important; }
  html, body { background: #fff !important; }
  body { padding: 0 !important; margin: 0 !important; min-height: 0 !important; }
  div:has(.rapport-pdf) { display: block !important; min-height: 0 !important; }
}
.rapport-pdf { color: #0f172a; font-size: 11px; line-height: 1.35; }
.rapport-pdf, .rapport-pdf * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.rapport-pdf .rp-page { display: flex; flex-direction: column; min-height: 99vh; padding: 11mm 12mm 7mm; break-after: page; box-sizing: border-box; }
.rapport-pdf .rp-page:last-child { break-after: auto; }
.rapport-pdf .rp-bandeau { display: flex; justify-content: space-between; align-items: flex-end; gap: 8mm; background: #0b3b5c; color: #fff; border-radius: 4mm; padding: 6mm 7mm; }
.rapport-pdf .rp-marque { font-size: 10px; font-weight: 700; letter-spacing: 0.18em; text-transform: uppercase; color: #9fd0f5; }
.rapport-pdf .rp-grand-titre { font-size: 27px; font-weight: 900; line-height: 1.15; margin-top: 1mm; }
.rapport-pdf .rp-sous-titre { font-size: 11px; color: #cfe6f8; margin-top: 1mm; }
.rapport-pdf .rp-periode { text-align: right; white-space: nowrap; }
.rapport-pdf .rp-periode strong { display: block; font-size: 15px; }
.rapport-pdf .rp-periode span { color: #cfe6f8; font-size: 10px; }
.rapport-pdf .rp-entete { display: flex; justify-content: space-between; align-items: baseline; gap: 6mm; border-bottom: 2px solid #0b3b5c; padding-bottom: 2.5mm; }
.rapport-pdf .rp-entete .rp-titre-page { font-size: 18px; font-weight: 900; color: #0b3b5c; }
.rapport-pdf .rp-entete span { color: #64748b; font-size: 10px; white-space: nowrap; }
.rapport-pdf .rp-section { margin-top: 6mm; break-inside: avoid; }
.rapport-pdf .rp-titre { font-size: 13px; font-weight: 800; color: #0b3b5c; margin-bottom: 2.5mm; }
.rapport-pdf .rp-total { display: flex; justify-content: space-between; align-items: center; gap: 6mm; margin-top: 5mm; border: 2px solid #0b3b5c; border-radius: 4mm; padding: 4mm 7mm; }
.rapport-pdf .rp-total .rp-etiquette { font-size: 12px; font-weight: 700; color: #475569; text-transform: uppercase; letter-spacing: 0.08em; }
.rapport-pdf .rp-total .rp-valeur { font-size: 31px; font-weight: 900; color: #0b3b5c; white-space: nowrap; }
.rapport-pdf .rp-total .rp-aide { font-size: 10px; color: #64748b; }
.rapport-pdf .rp-alerte { margin-top: 3mm; border-radius: 2.5mm; background: #fff3e6; color: #9a3412; padding: 2.5mm 4mm; font-weight: 600; }
.rapport-pdf .rp-cartes { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4mm; margin-top: 4mm; }
.rapport-pdf .rp-carte { border: 1px solid #e2e8f0; border-top-width: 4px; border-radius: 3mm; padding: 3mm 4mm; }
.rapport-pdf .rp-carte p:first-child { font-size: 10px; font-weight: 700; color: #475569; }
.rapport-pdf .rp-carte .rp-valeur { font-size: 19px; font-weight: 900; margin-top: 1mm; white-space: nowrap; }
.rapport-pdf .rp-carte .rp-aide { font-size: 10px; color: #64748b; }
.rapport-pdf .rp-barre { display: grid; grid-template-columns: 56mm 1fr 28mm 13mm; align-items: center; gap: 3mm; height: 6.6mm; }
.rapport-pdf .rp-barre .rp-piste { height: 3.6mm; }
.rapport-pdf .rp-barre .rp-marque-barre { display: block; height: 100%; border-radius: 0 1.4mm 1.4mm 0; min-width: 1px; }
.rapport-pdf .rp-barre b { text-align: right; white-space: nowrap; }
.rapport-pdf .rp-barre .rp-part { text-align: right; color: #64748b; white-space: nowrap; }
.rapport-pdf .rp-legende { display: flex; flex-wrap: wrap; gap: 6mm; margin-top: 2.5mm; color: #334155; }
.rapport-pdf .rp-pastille { display: inline-block; width: 3mm; height: 3mm; border-radius: 0.8mm; margin-right: 1.5mm; vertical-align: -0.4mm; }
.rapport-pdf .rp-empile { display: flex; gap: 2px; height: 7mm; border-radius: 2mm; overflow: hidden; }
.rapport-pdf .rp-reperes { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4mm; margin-top: 5mm; }
.rapport-pdf .rp-repere { background: #f1f5f9; border-radius: 3mm; padding: 3mm 4mm; }
.rapport-pdf .rp-repere p:first-child { font-size: 10px; color: #475569; }
.rapport-pdf .rp-repere p:last-child { font-size: 16px; font-weight: 800; }
.rapport-pdf table { width: 100%; border-collapse: collapse; }
.rapport-pdf th { background: #e8f1fa; color: #0b3b5c; font-weight: 700; text-align: right; padding: 2mm 2.2mm; font-size: 10px; vertical-align: bottom; }
.rapport-pdf td { border-bottom: 1px solid #e2e8f0; padding: 1.7mm 2.2mm; text-align: right; white-space: nowrap; vertical-align: top; }
.rapport-pdf th:first-child, .rapport-pdf td:first-child { text-align: left; white-space: normal; }
.rapport-pdf tbody tr:nth-child(even) td { background: #f8fafc; }
.rapport-pdf td small { display: block; color: #64748b; font-size: 9px; white-space: normal; }
.rapport-pdf tr.rp-groupe td { background: #fff !important; font-weight: 800; font-size: 11.5px; border-bottom: 2px solid #0b3b5c; padding-top: 3mm; }
.rapport-pdf table.rp-detail td { padding-top: 1.2mm; padding-bottom: 1.2mm; }
.rapport-pdf table.rp-detail tr.rp-groupe td { padding-top: 2.2mm; }
.rapport-pdf tfoot td { background: #0b3b5c; color: #fff; font-weight: 800; border: none; padding: 2.4mm 2.2mm; }
.rapport-pdf table.rp-vrac-prix th, .rapport-pdf table.rp-vrac-prix td { padding-left: 1.3mm; padding-right: 1.3mm; font-size: 9.5px; }
.rapport-pdf .rp-note { margin-top: 2.5mm; color: #64748b; font-size: 9.5px; }
.rapport-pdf thead tr { background: #e8f1fa; }
.rapport-pdf tfoot tr { background: #0b3b5c; }
.rapport-pdf .rp-pied { display: flex; justify-content: space-between; margin-top: auto; padding-top: 3mm; color: #94a3b8; font-size: 9px; }
`;

export function RapportPdf({
  periode,
  editeLe,
  donnees,
  types,
  conditionnement,
  poidsPrix,
  prix100,
  sourceVrac,
  livraison = false,
}: {
  // Bouton Livraison : cartons et vrac viennent des livraisons aux clients
  livraison?: boolean;
  periode: string;
  editeLe: string;
  // Prix enregistres (ceux de l'ecran apres "Enregistrer")
  donnees: DonneesResume;
  types: LigneTypeVrac[];
  conditionnement: ConditionnementUtilise | null;
  poidsPrix: PoidsPrix;
  // Prix 100 kg enregistre de chaque type (vide sans le droit "voir les prix")
  prix100: Prix100Kg;
  sourceVrac: string;
}) {
  const { voirPrix, vrac } = donnees;
  const lignes = lignesDuResume(donnees);
  const groupes = groupesDuResume(lignes);
  const total = totalDuResume(lignes);
  const manques = manquesDuResume(donnees);
  const titre = livraison
    ? voirPrix
      ? "Coût des livraisons"
      : "Consommation des livraisons"
    : voirPrix
      ? "Coût de production"
      : "Consommation de production";
  const sujets = donnees.charges ? "Eau · Base · MP · Conditionnement · Énergie · Salaires" : "Eau · Base · MP · Conditionnement";

  const postes = lignes
    .filter((l): l is LigneResume & { cout: number } => l.cout !== null && l.cout > 0)
    .sort((a, b) => b.cout - a.cout);
  const plusGrand = postes[0]?.cout ?? 0;

  const composition = [
    { nom: "Eau", kg: vrac.eauKg, couleur: COMPOSITION.eau },
    { nom: "Base", kg: vrac.baseKg, couleur: COMPOSITION.base },
    { nom: "MP", kg: vrac.mpKg, couleur: COMPOSITION.mp },
  ];
  const vracReparti = vrac.eauKg + vrac.baseKg + vrac.mpKg;
  const vracTotal = vracReparti + vrac.sansPctKg;

  const typesProduits = types.filter((t) => t.kg > 0).sort((a, b) => b.kg - a.kg);
  const plusGrosType = typesProduits[0]?.kg ?? 0;

  const articles = (conditionnement?.lignes ?? []).map((ligne) => {
    const plastique = estPlastique(ligne.cle);
    const poids = poidsPrix.poids[ligne.cle];
    const prixKg = poidsPrix.prixKg[ligne.cle];
    const prix = poidsPrix.prix[ligne.cle];
    const kg = plastique && poids !== undefined ? (ligne.quantite * poids) / 1000 : null;
    const cout = plastique
      ? kg !== null && prixKg !== undefined
        ? kg * prixKg
        : null
      : prix !== undefined
        ? ligne.quantite * prix
        : null;
    return { ...ligne, plastique, poids, prixKg, prix, kg, cout };
  });
  const plastiques = articles.filter((a) => a.plastique);
  const cosmetiques = articles.filter((a) => !a.plastique);
  const somme = (valeurs: (number | null)[]) =>
    valeurs.some((v) => v !== null) ? valeurs.reduce<number>((total, v) => total + (v ?? 0), 0) : null;
  const ouTiret = (valeur: number | null | undefined, decimales = 0) => (valeur === null || valeur === undefined ? "—" : nombre(valeur, decimales));

  const nombreDePages = 4;
  const pied = (page: number) => (
    <div className="rp-pied">
      <span>
        ERP Rodis · {titre} · {periode}
      </span>
      <span>
        Page {page} / {nombreDePages}
      </span>
    </div>
  );
  const entete = (nom: string) => (
    <div className="rp-entete">
      <p className="rp-titre-page">{nom}</p>
      <span>{periode}</span>
    </div>
  );

  const prixDeLaLigne = (ligne: LigneResume) => {
    if (ligne.prix === null) return "—";
    const unite = ligne.cle === "base" || ligne.cle === "mp" ? "kg" : "litre";
    return `${nombre(ligne.prix, ligne.cle === "eau" ? 2 : 0)} / ${unite}`;
  };

  return (
    <div className="print-only rapport-pdf">
      <style>{STYLE}</style>

      {/* Page 1 : la synthese */}
      <div className="rp-page">
        <div className="rp-bandeau">
          <div>
            <p className="rp-marque">ERP Rodis</p>
            <p className="rp-grand-titre">{titre}</p>
            <p className="rp-sous-titre">{sujets}</p>
          </div>
          <div className="rp-periode">
            <strong>{periode}</strong>
            <span>Édité le {editeLe}</span>
          </div>
        </div>

        {voirPrix ? (
          <>
            <div className="rp-total">
              <div>
                <p className="rp-etiquette">Coût total de la période</p>
                <p className="rp-aide">{total === null || total < 1_000_000 ? "" : `soit ${court(total)} de FCFA`}</p>
              </div>
              <p className="rp-valeur">{total === null ? "—" : `${nombre(total)} FCFA`}</p>
            </div>
            {manques.length > 0 ? <p className="rp-alerte">Total incomplet : tout n&apos;est pas encore saisi.</p> : null}

            <div className="rp-cartes">
              {groupes.map((groupe) => (
                <div key={groupe.cle} className="rp-carte" style={{ borderTopColor: COULEURS[groupe.cle] }}>
                  <p>{groupe.titre}</p>
                  <p className="rp-valeur">{groupe.total === null ? "—" : court(groupe.total)}</p>
                  <p className="rp-aide">{groupe.total === null || total === null ? "pas encore saisi" : `FCFA · ${pourcent(groupe.total, total)} du total`}</p>
                </div>
              ))}
            </div>

            <div className="rp-section">
              <p className="rp-titre">Où va l&apos;argent (du plus cher au moins cher, en FCFA)</p>
              {postes.map((poste) => (
                <div key={poste.cle} className="rp-barre">
                  <span>{poste.poste}</span>
                  <span className="rp-piste">
                    <span className="rp-marque-barre" style={{ width: `${(poste.cout / plusGrand) * 100}%`, background: COULEURS[poste.groupe] }} />
                  </span>
                  <b>{court(poste.cout)}</b>
                  <span className="rp-part">{pourcent(poste.cout, total ?? 0)}</span>
                </div>
              ))}
              <div className="rp-legende">
                {groupes.map((groupe) => (
                  <span key={groupe.cle}>
                    <span className="rp-pastille" style={{ background: COULEURS[groupe.cle] }} />
                    {groupe.titre}
                  </span>
                ))}
              </div>
            </div>
          </>
        ) : null}

        <div className="rp-section">
          <p className="rp-titre">De quoi est fait le vrac</p>
          <div className="rp-empile">
            {composition.map((part) =>
              part.kg > 0 ? <span key={part.nom} style={{ width: `${(part.kg / vracReparti) * 100}%`, background: part.couleur }} /> : null
            )}
          </div>
          <div className="rp-legende">
            {composition.map((part) => (
              <span key={part.nom}>
                <span className="rp-pastille" style={{ background: part.couleur }} />
                <b>{part.nom}</b> {nombre(part.kg)} kg ({pourcent(part.kg, vracReparti)})
              </span>
            ))}
          </div>
        </div>

        <div className="rp-reperes">
          <div className="rp-repere">
            <p>Vrac ({sourceVrac})</p>
            <p>{nombre(vracTotal)} kg</p>
          </div>
          <div className="rp-repere">
            <p>{livraison ? "Cartons livrés" : "Cartons fabriqués"}</p>
            <p>{conditionnement ? nombre(conditionnement.cartons) : "—"}</p>
          </div>
          <div className="rp-repere">
            <p>Articles de conditionnement utilisés</p>
            <p>{conditionnement ? `${nombre(conditionnement.total)} pièces` : "—"}</p>
          </div>
        </div>
        {pied(1)}
      </div>

      {/* Page 2 : le detail des couts */}
      <div className="rp-page">
        {entete(voirPrix ? "Détail des coûts" : "Détail des consommations")}
        <div className="rp-section">
          <table>
            <thead>
              <tr>
                <th>Poste</th>
                <th>Consommation</th>
                {voirPrix ? (
                  <>
                    <th>Prix (FCFA)</th>
                    <th>Coût (FCFA)</th>
                    <th>Part</th>
                  </>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {lignes.map((ligne) => (
                <tr key={ligne.cle}>
                  <td>
                    <span className="rp-pastille" style={{ background: COULEURS[ligne.groupe] }} />
                    {ligne.poste}
                    {ligne.detail ? <small>{ligne.detail}</small> : null}
                  </td>
                  <td>{ligne.quantite === null ? "—" : `${nombre(ligne.quantite)} ${ligne.unite}`}</td>
                  {voirPrix ? (
                    <>
                      <td>{prixDeLaLigne(ligne)}</td>
                      <td>
                        <b>{ouTiret(ligne.cout)}</b>
                      </td>
                      <td>{ligne.cout === null ? "—" : pourcent(ligne.cout, total ?? 0)}</td>
                    </>
                  ) : null}
                </tr>
              ))}
            </tbody>
            {voirPrix ? (
              <tfoot>
                <tr>
                  <td colSpan={3}>TOTAL{manques.length > 0 ? " (incomplet)" : ""}</td>
                  <td>{ouTiret(total)}</td>
                  <td>{total === null ? "—" : "100 %"}</td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>

        {donnees.charges ? (
          <div className="rp-section">
            <p className="rp-titre">Détail de l&apos;énergie et des salaires</p>
            <table className="rp-detail">
              <thead>
                <tr>
                  <th>Poste</th>
                  <th>Quantité</th>
                  <th>Prix du litre (FCFA)</th>
                  <th>Coût (FCFA)</th>
                </tr>
              </thead>
              {detailDesCharges(donnees.charges).map((groupe) => (
                <tbody key={groupe.cle}>
                  <tr className="rp-groupe">
                    <td colSpan={3}>
                      <span className="rp-pastille" style={{ background: COULEURS[groupe.cle] }} />
                      {groupe.titre}
                    </td>
                    <td>{ouTiret(groupe.total)}</td>
                  </tr>
                  {groupe.lignes.map((ligne) => (
                    <tr key={ligne.cle}>
                      <td>
                        {ligne.poste}
                        {ligne.precision ? <small>{ligne.precision}</small> : null}
                      </td>
                      <td>{ligne.litres === null ? "—" : `${nombre(ligne.litres)} litres`}</td>
                      <td>{ouTiret(ligne.prix)}</td>
                      <td>
                        <b>{ouTiret(ligne.cout)}</b>
                      </td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        ) : null}

        {pied(2)}
      </div>

      {/* Page 3 : le vrac par type de produit */}
      <div className="rp-page">
        {entete("Vrac par type de produit")}
        <div className="rp-section">
          <table className={voirPrix ? "rp-vrac-prix" : undefined}>
            <thead>
              <tr>
                <th>Type de produit</th>
                <th>Vrac (kg)</th>
                {/* Avec les prix, la barre laisse sa place aux 3 colonnes de prix (la page est verticale) */}
                {voirPrix ? null : <th style={{ textAlign: "left", width: "28mm" }}>Poids dans le vrac</th>}
                <th>% eau</th>
                <th>% base</th>
                <th>% MP</th>
                <th>Eau (kg)</th>
                <th>Base (kg)</th>
                <th>MP (kg)</th>
                {voirPrix ? (
                  <>
                    <th>Prix 100 kg (FCFA)</th>
                    <th>Prix 1 kg de MP (FCFA)</th>
                    <th>Coût MP (FCFA)</th>
                  </>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {typesProduits.map((type) => {
                const r = repartir(type.kg, type.pourcentages);
                const mp = prixMpDuType(r, prix100[type.cle]);
                return (
                  <tr key={type.cle}>
                    <td>{type.libelle}</td>
                    <td>
                      <b>{nombre(type.kg)}</b>
                    </td>
                    {voirPrix ? null : (
                      <td style={{ textAlign: "left" }}>
                        <span
                          style={{ display: "inline-block", height: "2.6mm", width: `${(type.kg / plusGrosType) * 24}mm`, minWidth: "1px", background: "#257de0", borderRadius: "0 1mm 1mm 0" }}
                        />
                      </td>
                    )}
                    <td>{ouTiret(r?.eauPct, 2)}</td>
                    <td>{ouTiret(r?.basePct, 2)}</td>
                    <td>{ouTiret(r?.mpPct, 2)}</td>
                    <td>{ouTiret(r?.eauKg)}</td>
                    <td>{ouTiret(r?.baseKg)}</td>
                    <td>{ouTiret(r?.mpKg)}</td>
                    {voirPrix ? (
                      <>
                        <td>{ouTiret(prix100[type.cle], 2)}</td>
                        <td>{ouTiret(mp.prixKg, 2)}</td>
                        <td>
                          <b>{r && r.mpKg > 1e-9 ? ouTiret(mp.cout) : "—"}</b>
                        </td>
                      </>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td>TOTAL</td>
                <td>{nombre(vracTotal)}</td>
                {voirPrix ? null : <td />}
                <td>{pourcent(vrac.eauKg, vracReparti)}</td>
                <td>{pourcent(vrac.baseKg, vracReparti)}</td>
                <td>{pourcent(vrac.mpKg, vracReparti)}</td>
                <td>{nombre(vrac.eauKg)}</td>
                <td>{nombre(vrac.baseKg)}</td>
                <td>{nombre(vrac.mpKg)}</td>
                {voirPrix ? (
                  <>
                    <td />
                    <td />
                    <td>{ouTiret(donnees.coutMp.cout)}</td>
                  </>
                ) : null}
              </tr>
            </tfoot>
          </table>
          {voirPrix ? (
            <>
              <p className="rp-note">
                Prix 100 kg : ce que coûte la MP pour faire 100 kg de vrac du type (sans l&apos;eau ni la base). Prix 1 kg de MP = Prix 100 kg ÷ % MP.
              </p>
              {donnees.coutMp.typesSansPrix.length > 0 ? (
                <p className="rp-alerte">Coût MP incomplet : pas encore de Prix 100 kg pour {donnees.coutMp.typesSansPrix.join(", ")}.</p>
              ) : null}
            </>
          ) : null}
        </div>
        {typesProduits.length === 0 ? <p className="rp-alerte">Aucun vrac sur cette période.</p> : null}
        {pied(3)}
      </div>

      {/* Page 4 : le conditionnement */}
      <div className="rp-page">
        {entete("Articles de conditionnement")}
        {conditionnement ? (
          <>
            <div className="rp-section">
              <p className="rp-titre">Articles de conditionnement plastique</p>
              <table>
                <thead>
                  <tr>
                    <th>Article</th>
                    <th>Quantité (pièces)</th>
                    <th>Poids d&apos;une pièce (g)</th>
                    <th>Matière (kg)</th>
                    {voirPrix ? (
                      <>
                        <th>Prix du kg (FCFA)</th>
                        <th>Coût (FCFA)</th>
                      </>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {plastiques.map((a) => (
                    <tr key={a.cle}>
                      <td>{a.libelle}</td>
                      <td>{nombre(a.quantite)}</td>
                      <td>{ouTiret(a.poids, 3)}</td>
                      <td>{ouTiret(a.kg)}</td>
                      {voirPrix ? (
                        <>
                          <td>{ouTiret(a.prixKg, 3)}</td>
                          <td>
                            <b>{ouTiret(a.cout)}</b>
                          </td>
                        </>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td>TOTAL plastique</td>
                    <td>{nombre(plastiques.reduce((t, a) => t + a.quantite, 0))}</td>
                    <td />
                    <td>{ouTiret(somme(plastiques.map((a) => a.kg)))}</td>
                    {voirPrix ? (
                      <>
                        <td />
                        <td>{ouTiret(somme(plastiques.map((a) => a.cout)))}</td>
                      </>
                    ) : null}
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="rp-section">
              <p className="rp-titre">Articles de conditionnement cosmétique</p>
              <table>
                <thead>
                  <tr>
                    <th>Article</th>
                    <th>Quantité (pièces)</th>
                    {voirPrix ? (
                      <>
                        <th>Prix d&apos;une pièce (FCFA)</th>
                        <th>Coût (FCFA)</th>
                      </>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {cosmetiques.map((a) => (
                    <tr key={a.cle}>
                      <td>{a.libelle}</td>
                      <td>{nombre(a.quantite)}</td>
                      {voirPrix ? (
                        <>
                          <td>{ouTiret(a.prix, 3)}</td>
                          <td>
                            <b>{ouTiret(a.cout)}</b>
                          </td>
                        </>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td>TOTAL cosmétique</td>
                    <td>{nombre(cosmetiques.reduce((t, a) => t + a.quantite, 0))}</td>
                    {voirPrix ? (
                      <>
                        <td />
                        <td>{ouTiret(somme(cosmetiques.map((a) => a.cout)))}</td>
                      </>
                    ) : null}
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        ) : (
          <p className="rp-alerte">Les articles de conditionnement n&apos;ont pas pu être calculés : recharge la page puis refais le PDF.</p>
        )}
        {pied(4)}
      </div>
    </div>
  );
}
