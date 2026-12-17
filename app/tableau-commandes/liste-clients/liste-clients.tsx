import type { ChampDateListe } from "@/lib/commandes";
import { compterParStatut, type LigneAffichee, type StatutListe } from "@/lib/liste-clients-commandes";
import { BoutonLivrer } from "./bouton-livrer";
import { CaseChargement } from "./case-chargement";
import { CaseListe } from "./case-liste";
import { DateListe } from "./date-liste";
import { SigneCamion, SigneDeclaration } from "./signes";

// Nom de la colonne de date : c'est la date ecrite dans la ligne "Note" en haut de chaque client du Tableau de commande (production terminee, marchandise prete)
export const LIBELLE_DATE = "Date de mise à disposition";

// Couleurs du Tableau de commande : BL transforme = vert, En cours = jaune, Stand = orange
const STATUTS: Record<StatutListe, { libelle: string; ligne: string; pastille: string; compteur: string }> = {
  BL_TRANSFORME: {
    libelle: "BL transformé",
    ligne: "bg-green-200 border-l-green-600",
    pastille: "bg-[#16a34a] text-white",
    compteur: "border-green-600 bg-green-100 text-green-900",
  },
  EN_COURS: {
    libelle: "En cours",
    ligne: "bg-yellow-200 border-l-yellow-500",
    pastille: "bg-[#fff200] text-slate-900 ring-1 ring-yellow-500",
    compteur: "border-yellow-500 bg-yellow-100 text-yellow-900",
  },
  STAND: {
    libelle: "Stand",
    ligne: "bg-orange-200 border-l-orange-500",
    pastille: "bg-[#f59e0b] text-slate-950",
    compteur: "border-orange-500 bg-orange-100 text-orange-900",
  },
};

const ORDRE: StatutListe[] = ["BL_TRANSFORME", "EN_COURS", "STAND"];

// Les deux cases a cocher de chaque camion
const CASES = [
  { champ: "camionOk", titre: "Camion", Signe: SigneCamion },
  { champ: "declaration", titre: "Déclaration", Signe: SigneDeclaration },
] as const;

// Les deux dates qui s'ecrivent directement sur la page
const DATES_A_ECRIRE = [
  { champ: "planification", titre: "Planification chargement" },
  { champ: "camion", titre: "Disponibilité camion" },
] as const;

// "2026-12-11" -> "11/12/2026"
function jourAffiche(iso: string | null) {
  const morceaux = String(iso ?? "").split("-");
  return morceaux.length === 3 ? `${morceaux[2]}/${morceaux[1]}/${morceaux[0]}` : "";
}

// peutLivrer : David et les admins voient une colonne "Livraison" avec le bouton Livrer. peutCocher : ils voient aussi la case "Chargement aujourd'hui" a
// cote du proforma. modeLivres : on affiche les lignes deja livrees (gris), avec "Remettre dans la liste". datesModifiables : quelles dates ce compte
// peut ecrire, "Planification chargement" et "Disponibilite camion" (sinon il les lit seulement). casesModifiables : ce compte peut cocher "Camion" et
// "Declaration" (sinon il voit seulement OK / NOK et le signe).
export function ListeClients({
  lignes,
  peutLivrer = false,
  peutCocher = false,
  modeLivres = false,
  datesModifiables = { planification: false, camion: false },
  casesModifiables = false,
  dispositionModifiable = false,
}: {
  lignes: LigneAffichee[];
  peutLivrer?: boolean;
  peutCocher?: boolean;
  modeLivres?: boolean;
  datesModifiables?: Record<ChampDateListe, boolean>;
  casesModifiables?: boolean;
  // Ecrire la date de mise a disposition (elle change la Note du Tableau de commande)
  dispositionModifiable?: boolean;
}) {
  const totaux = compterParStatut(lignes);
  const chargementsAujourdhui = lignes.filter((ligne) => ligne.chargeAujourdhui).length;

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <span className="rounded-full border border-slate-300 bg-white px-4 py-1.5 text-sm font-bold text-slate-900">
          {lignes.length} ligne{lignes.length > 1 ? "s" : ""}{modeLivres ? (lignes.length > 1 ? " livrées" : " livrée") : ""}
        </span>
        {ORDRE.map((statut) => (
          <span key={statut} className={`rounded-full border px-4 py-1.5 text-sm font-bold ${STATUTS[statut].compteur}`}>
            {STATUTS[statut].libelle} : {totaux[statut]}
          </span>
        ))}
        {!modeLivres && chargementsAujourdhui > 0 ? (
          <span className="rounded-full border border-slate-900 bg-slate-900 px-4 py-1.5 text-sm font-bold text-white">
            Chargement aujourd&apos;hui : {chargementsAujourdhui}
          </span>
        ) : null}
      </div>

      {lignes.length === 0 ? (
        <p className="rounded-2xl bg-slate-50 px-4 py-6 text-center text-sm font-semibold text-slate-600">
          {modeLivres ? "Aucune ligne livrée pour le moment." : "Aucune commande non livrée."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-300">
          {/* Telephone : chaque ligne devient une petite carte (client + proforma, bouton Livrer dessous) ; ordinateur : tableau normal */}
          <table className="block w-full border-collapse text-left sm:table sm:min-w-[64rem]">
            <thead className="hidden sm:table-header-group">
              <tr className="bg-slate-900 text-white">
                <th className="hidden w-10 px-3 sm:px-1.5 py-3 text-center text-sm font-bold sm:text-xs 2xl:text-sm sm:table-cell">N°</th>
                <th className="px-3 sm:px-1.5 py-3 text-sm font-bold sm:text-xs 2xl:text-sm">
                  N° proforma
                  {peutCocher ? <span className="block text-[11px] font-medium text-slate-300">case = chargement aujourd&apos;hui</span> : null}
                </th>
                <th className="px-3 sm:px-1.5 py-3 text-sm font-bold sm:text-xs 2xl:text-sm">Client</th>
                <th className="hidden px-3 sm:px-1.5 py-3 text-sm font-bold sm:text-xs 2xl:text-sm sm:table-cell">État</th>
                <th className="hidden px-3 sm:px-1.5 py-3 text-sm font-bold sm:text-xs 2xl:text-sm sm:table-cell">
                  N° BL
                  <span className="block text-[11px] font-medium text-slate-300">date du passage en BL</span>
                </th>
                <th className="hidden px-3 sm:px-1.5 py-3 text-sm font-bold sm:text-xs 2xl:text-sm sm:table-cell">
                  {LIBELLE_DATE}
                  <span className="block text-[11px] font-medium text-slate-300">production terminée, prêt</span>
                </th>
                <th className="hidden px-3 sm:px-1.5 py-3 text-sm font-bold sm:text-xs 2xl:text-sm sm:table-cell">Planification chargement</th>
                <th className="hidden px-3 sm:px-1.5 py-3 text-sm font-bold sm:text-xs 2xl:text-sm sm:table-cell">Disponibilité camion</th>
                {CASES.map(({ champ, titre }) => (
                  <th key={champ} className="hidden px-3 sm:px-1 py-3 text-center text-sm font-bold sm:text-xs 2xl:text-sm sm:table-cell">
                    {titre}
                  </th>
                ))}
                {peutLivrer ? <th className="px-3 sm:px-1.5 py-3 text-sm font-bold sm:text-xs 2xl:text-sm">Livraison</th> : null}
              </tr>
            </thead>
            <tbody className="block sm:table-row-group">
              {lignes.map((ligne, rang) => {
                const style = STATUTS[ligne.statut];
                return (
                  <tr
                    key={ligne.cle}
                    className={`flex flex-wrap items-center justify-between gap-x-3 border-b border-white/70 border-l-8 sm:table-row ${modeLivres ? "border-l-slate-400 bg-slate-200 text-slate-600" : style.ligne}`}
                  >
                    <td className="hidden px-3 sm:px-1.5 py-2.5 text-center text-sm font-semibold text-slate-700 sm:table-cell">{rang + 1}</td>
                    <td className="px-3 sm:px-1.5 py-2.5 text-base font-bold tabular-nums text-slate-900 sm:table-cell">
                      <div className="flex items-center gap-2.5 sm:gap-2">
                        {peutCocher && !modeLivres ? (
                          <CaseChargement cle={ligne.cle} libelle={`${ligne.client} ${ligne.numeroProforma}`.trim()} coche={ligne.chargeAujourdhui} />
                        ) : null}
                        <span>
                          <span className="whitespace-nowrap">{ligne.numeroProforma ? `#${ligne.numeroProforma}` : "-"}</span>
                          {ligne.camion ? (
                            <span className="ml-2 whitespace-nowrap text-xs font-semibold text-slate-600 sm:ml-0 sm:block" title={`Camion ${ligne.camion.rang} sur ${ligne.camion.total}`}>
                              ({ligne.camion.rang}/{ligne.camion.total})
                            </span>
                          ) : null}
                        </span>
                      </div>
                    </td>
                    <td className="min-w-0 flex-1 px-3 sm:px-1.5 py-2.5 text-base font-bold text-slate-950 sm:table-cell">
                      {ligne.client}
                      {ligne.chargeAujourdhui ? (
                        <span className="mt-1 block w-fit rounded-full bg-slate-900 px-3 py-0.5 text-xs font-black text-white">Chargement aujourd&apos;hui</span>
                      ) : null}
                      {modeLivres && ligne.livreAuto ? (
                        <span className="mt-1 block text-xs font-semibold text-slate-600">Livré automatiquement (chargé le {jourAffiche(ligne.chargeLe)})</span>
                      ) : null}
                      {/* Sur telephone : l'etat et la date passent sous le nom du client (les colonnes Etat et Date sont cachees) */}
                      <span className="mt-0.5 block text-xs font-semibold text-slate-700 sm:hidden">
                        {style.libelle}
                        {ligne.dateAffichee ? ` · ${ligne.dateAffichee}` : " · pas de date"}
                      </span>
                      {ligne.numeroBl || ligne.dateBl ? (
                        <span className="block text-xs font-semibold text-slate-700 sm:hidden">
                          BL {ligne.numeroBl || "sans numéro"}
                          {ligne.dateBl ? ` · ${ligne.dateBl}` : ""}
                        </span>
                      ) : null}
                    </td>
                    <td className="hidden px-3 sm:px-1.5 py-2.5 sm:table-cell">
                      <span className={`inline-block rounded-full px-3 py-1 text-xs font-black uppercase tracking-wide sm:px-2 sm:tracking-normal ${style.pastille}`}>{style.libelle}</span>
                    </td>
                    <td className="hidden px-3 sm:px-1.5 py-2.5 tabular-nums sm:table-cell">
                      <span className="block text-base font-bold text-slate-950">{ligne.numeroBl || "-"}</span>
                      {ligne.dateBl ? <span className="block text-xs font-semibold text-slate-700">{ligne.dateBl}</span> : null}
                    </td>
                    <td
                      className={
                        dispositionModifiable && !modeLivres
                          ? "flex w-full flex-col items-start gap-1 px-3 pb-2 sm:table-cell sm:w-auto sm:px-1.5 sm:py-2.5"
                          : "hidden px-3 sm:px-1.5 py-2.5 text-base tabular-nums sm:table-cell sm:text-sm 2xl:text-base"
                      }
                      title={ligne.note || undefined}
                    >
                      {dispositionModifiable && !modeLivres ? (
                        <>
                          <span className="text-xs font-bold text-slate-700 sm:hidden">{LIBELLE_DATE}</span>
                          <DateListe
                            cle={ligne.cle}
                            champ="disposition"
                            valeur={ligne.dateIso ?? ""}
                            libelle={`${LIBELLE_DATE} : ${ligne.client} ${ligne.numeroProforma}`.trim()}
                            // La liste est rangee par date : on attend un peu pour que la ligne ne change pas de place pendant la frappe
                            delai={2500}
                          />
                          {!ligne.dateIso && ligne.dateAffichee ? <span className="block text-xs font-semibold text-slate-700">{ligne.dateAffichee}</span> : null}
                        </>
                      ) : ligne.dateIso ? (
                        <span className="font-black text-slate-950">{ligne.dateAffichee}</span>
                      ) : ligne.dateAffichee ? (
                        <span className="text-sm font-semibold text-slate-700">{ligne.dateAffichee}</span>
                      ) : (
                        <span className="text-sm font-medium text-slate-500">Pas de date</span>
                      )}
                    </td>
                    {DATES_A_ECRIRE.map(({ champ, titre }) => {
                      const valeur = champ === "planification" ? ligne.planifChargement : ligne.dispoCamion;
                      return (
                        <td key={champ} className="flex w-full flex-col items-start gap-1 px-3 pb-2 sm:table-cell sm:w-auto sm:px-1.5 sm:py-2.5">
                          {/* Sur telephone : pas d'en-tete de colonne, le nom est au-dessus de la date */}
                          <span className="text-xs font-bold text-slate-700 sm:hidden">{titre}</span>
                          {datesModifiables[champ] && !modeLivres ? (
                            <DateListe
                              cle={ligne.cle}
                              champ={champ}
                              valeur={valeur}
                              libelle={`${titre} : ${ligne.client} ${ligne.numeroProforma}`.trim()}
                              confirmer={champ === "camion"}
                            />
                          ) : (
                            <span className="text-base font-black tabular-nums text-slate-950 sm:text-sm 2xl:text-base">{jourAffiche(valeur) || "-"}</span>
                          )}
                        </td>
                      );
                    })}
                    {CASES.map(({ champ, titre, Signe }) => (
                      <td key={champ} className="flex grow basis-[45%] flex-col items-start gap-1 px-3 pb-2 sm:table-cell sm:px-1 sm:py-2.5 sm:text-center">
                        <span className="text-xs font-bold text-slate-700 sm:hidden">{titre}</span>
                        {casesModifiables && !modeLivres ? (
                          <CaseListe
                            cle={ligne.cle}
                            champ={champ}
                            coche={ligne[champ]}
                            libelle={`${titre} : ${ligne.client} ${ligne.numeroProforma}`.trim()}
                          />
                        ) : (
                          <Signe ok={ligne[champ]} />
                        )}
                      </td>
                    ))}
                    {peutLivrer ? (
                      <td className="w-full px-3 sm:px-1.5 pb-3 pt-0 sm:table-cell sm:w-auto sm:py-2.5">
                        <BoutonLivrer cle={ligne.cle} client={ligne.client} remettre={modeLivres} />
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
