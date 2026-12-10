import { compterParStatut, type LigneListeClients, type StatutListe } from "@/lib/liste-clients-commandes";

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

export function ListeClients({ lignes }: { lignes: LigneListeClients[] }) {
  const totaux = compterParStatut(lignes);

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <span className="rounded-full border border-slate-300 bg-white px-4 py-1.5 text-sm font-bold text-slate-900">
          {lignes.length} client{lignes.length > 1 ? "s" : ""} / proforma
        </span>
        {ORDRE.map((statut) => (
          <span key={statut} className={`rounded-full border px-4 py-1.5 text-sm font-bold ${STATUTS[statut].compteur}`}>
            {STATUTS[statut].libelle} : {totaux[statut]}
          </span>
        ))}
      </div>

      {lignes.length === 0 ? (
        <p className="rounded-2xl bg-slate-50 px-4 py-6 text-center text-sm font-semibold text-slate-600">Aucune commande non livrée.</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-300">
          <table className="w-full min-w-[34rem] border-collapse text-left">
            <thead>
              <tr className="bg-slate-900 text-white">
                <th className="w-12 px-3 py-3 text-center text-sm font-bold">N°</th>
                <th className="px-3 py-3 text-sm font-bold">Client</th>
                <th className="px-3 py-3 text-sm font-bold">N° proforma</th>
                <th className="px-3 py-3 text-sm font-bold">État</th>
                <th className="px-3 py-3 text-sm font-bold">
                  {LIBELLE_DATE}
                  <span className="block text-[11px] font-medium text-slate-300">production terminée, prêt</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lignes.map((ligne, rang) => {
                const style = STATUTS[ligne.statut];
                return (
                  <tr key={ligne.cle} className={`border-b border-white/70 border-l-8 ${style.ligne}`}>
                    <td className="px-3 py-2.5 text-center text-sm font-semibold text-slate-700">{rang + 1}</td>
                    <td className="px-3 py-2.5 text-base font-bold text-slate-950">{ligne.client}</td>
                    <td className="px-3 py-2.5 text-base font-bold tabular-nums text-slate-900">{ligne.numeroProforma ? `#${ligne.numeroProforma}` : "-"}</td>
                    <td className="px-3 py-2.5">
                      <span className={`inline-block rounded-full px-3 py-1 text-xs font-black uppercase tracking-wide ${style.pastille}`}>{style.libelle}</span>
                    </td>
                    <td className="px-3 py-2.5 text-base tabular-nums" title={ligne.note || undefined}>
                      {ligne.dateIso ? (
                        <span className="font-black text-slate-950">{ligne.dateAffichee}</span>
                      ) : ligne.dateAffichee ? (
                        <span className="text-sm font-semibold text-slate-700">{ligne.dateAffichee}</span>
                      ) : (
                        <span className="text-sm font-medium text-slate-500">Pas de date</span>
                      )}
                    </td>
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
