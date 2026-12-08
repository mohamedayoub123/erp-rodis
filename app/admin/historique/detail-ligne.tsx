// Historique : le detail d'une ligne (ce qui a ete cree, modifie ou supprime).

export type AuditRow = {
  id: number;
  created_at: string;
  utilisateur: string | null;
  module: string;
  action: "creation" | "modification" | "suppression";
  cible: string | null;
  resume: string;
  donnees_avant: Record<string, unknown> | null;
  donnees_apres: Record<string, unknown> | null;
  restaure: boolean;
};

const FIELD_LABELS: Record<string, string> = {
  numero_proforma: "N proforma",
  client: "Client",
  mode_chargement: "Mode chargement",
  type_tc: "Nb camions",
  statut: "Statut",
  lignes: "Lignes",
  numero_lot: "Numero lot",
  date_fabrication: "Date fabrication",
  qte_entree: "Qte entree",
  qte_sortie: "Qte sortie",
  chambre: "Chambre",
  code_pays: "Code pays",
  note: "Note",
  numero_bl: "Numero BL",
  remarque: "Remarque",
  quantite: "Quantite",
  nom_article: "Article",
  categorie: "Categorie",
  sous_famille: "Sous-famille",
  unite: "Unite",
  gamme: "Gamme",
  gamme_statistique: "Gamme statistique",
  utilisation: "Utilisation",
  min_stock: "Stock min",
  max_stock: "Stock max",
  depot_id: "Depot (id)",
  contenance: "Contenance",
  conditionnement: "Conditionnement",
};

function fieldLabel(key: string) {
  return FIELD_LABELS[key] || key;
}

function formatFieldValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "-";

  if (Array.isArray(value)) {
    if (value.length === 0) return "(aucune)";
    return value
      .map((item) => {
        if (item && typeof item === "object" && "article" in item && "quantite" in item) {
          const typed = item as { article: unknown; quantite: unknown };
          return `${typed.article} x ${typed.quantite}`;
        }
        return String(item);
      })
      .join(", ");
  }

  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

// Compare champ par champ (avant vs apres) et n'affiche que ce qui a
// vraiment change - repond au besoin de voir "la modification, c'est quoi
// exactement", pas juste "modifie".
function ModificationDiff({
  avant,
  apres,
}: {
  avant: Record<string, unknown> | null;
  apres: Record<string, unknown> | null;
}) {
  if (!avant || !apres) {
    return <p className="text-sm text-slate-500">Aucun detail enregistre pour cette entree.</p>;
  }

  const keys = [...new Set([...Object.keys(avant), ...Object.keys(apres)])];
  const changed = keys.filter((key) => JSON.stringify(avant[key]) !== JSON.stringify(apres[key]));

  if (changed.length === 0) {
    return <p className="text-sm text-slate-500">Aucun changement detecte.</p>;
  }

  return (
    <div className="grid gap-2">
      {changed.map((key) => (
        <div key={key} className="grid grid-cols-[9rem_1fr_1.5rem_1fr] items-start gap-2 text-sm">
          <p className="font-semibold text-slate-600">{fieldLabel(key)}</p>
          <p className="text-red-700 line-through">{formatFieldValue(avant[key])}</p>
          <span className="text-center text-slate-400">-&gt;</span>
          <p className="font-medium text-emerald-700">{formatFieldValue(apres[key])}</p>
        </div>
      ))}
    </div>
  );
}

function CreationDetail({ apres }: { apres: Record<string, unknown> | null }) {
  if (!apres) return <p className="text-sm text-slate-500">Aucun detail enregistre pour cette entree.</p>;

  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {Object.keys(apres).map((key) => (
        <div key={key}>
          <p className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-400">{fieldLabel(key)}</p>
          <p className="text-sm text-slate-800">{formatFieldValue(apres[key])}</p>
        </div>
      ))}
    </div>
  );
}

type CommandeSnapshot = { commande: Record<string, unknown>; lignes: Record<string, unknown>[] };

function SuppressionDetail({ row }: { row: AuditRow }) {
  if (!row.donnees_avant) {
    return <p className="text-sm text-slate-500">Aucun detail sauvegarde pour cette suppression.</p>;
  }

  if (row.module === "Commandes") {
    const commandes = (row.donnees_avant.commandes as CommandeSnapshot[] | undefined) ?? [];
    return (
      <div className="grid gap-3">
        {commandes.map(({ commande, lignes }, index) => (
          <div key={index} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-sm font-semibold text-slate-800">
              {String(commande.numero_proforma ?? "")} - {String(commande.client ?? "")}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Statut : {String(commande.statut ?? "-")} - {lignes.length} ligne{lignes.length > 1 ? "s" : ""}
            </p>
            {lignes.length > 0 ? (
              <p className="mt-2 text-sm text-slate-700">
                {lignes
                  .map((ligne) => `article #${ligne.article_id} x ${ligne.quantite_demandee}`)
                  .join(", ")}
              </p>
            ) : null}
          </div>
        ))}
      </div>
    );
  }

  if (row.module === "Stock" || row.module === "StockMP") {
    const lots = (row.donnees_avant.lots as Record<string, unknown>[] | undefined) ?? [];
    return (
      <div className="grid gap-3">
        {lots.map((lot, index) => (
          <div key={index} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-sm font-semibold text-slate-800">
              {String(lot.numero_lot ?? lot.code_normalise ?? "")}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Entree {String(lot.qte_entree ?? 0)} - Sortie {String(lot.qte_sortie ?? 0)} - Fabrication{" "}
              {String(lot.date_fabrication ?? lot.date_reception ?? "-")}
            </p>
          </div>
        ))}
      </div>
    );
  }

  if (row.module === "TransferOrder") {
    const to = row.donnees_avant.transferOrder as Record<string, unknown> | undefined;
    const lignes = (row.donnees_avant.lignes as Record<string, unknown>[] | undefined) ?? [];
    return (
      <div className="grid gap-3">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
          <p className="text-sm font-semibold text-slate-800">
            {to ? `Depot #${to.depot_source_id} -> Depot #${to.depot_destination_id}` : "-"}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Statut {String(to?.statut ?? "-")} - {String(to?.date_jour ?? "-")}
            {to?.remarque ? ` - ${String(to.remarque)}` : ""}
          </p>
        </div>
        {lignes.length > 0 ? (
          <p className="text-sm text-slate-700">
            {lignes
              .map((l) => `${String(l.article_type ?? "")} #${l.article_id} x ${l.quantite_demandee}`)
              .join(", ")}
          </p>
        ) : null}
      </div>
    );
  }

  if (row.module === "InvoiceOrder") {
    const io = row.donnees_avant.invoiceOrder as Record<string, unknown> | undefined;
    const lignes = (row.donnees_avant.lignes as Record<string, unknown>[] | undefined) ?? [];
    return (
      <div className="grid gap-3">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
          <p className="text-sm font-semibold text-slate-800">Transfer Order #{String(io?.transfer_order_id ?? "-")}</p>
          <p className="mt-1 text-xs text-slate-500">Statut {String(io?.statut ?? "-")}</p>
        </div>
        {lignes.length > 0 ? (
          <p className="text-sm text-slate-700">
            {lignes.map((l) => `lot ${l.numero_lot ?? "-"} x ${l.quantite}`).join(", ")}
          </p>
        ) : null}
      </div>
    );
  }

  if (row.module === "ProgrammeLignes") {
    const lignes = (row.donnees_avant.lignes as Record<string, unknown>[] | undefined) ?? [];
    return (
      <div className="grid gap-3">
        {lignes.map((ligne, index) => (
          <div key={index} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-sm font-semibold text-slate-800">
              {String(ligne.produit ?? "")} - {String(ligne.zone ?? "")} / {String(ligne.chaine ?? "")}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Lot {String(ligne.numero_lot ?? "-")} - {String(ligne.qt_carton ?? 0)} carton(s) - vrac{" "}
              {String(ligne.vrac_a_fabriquer ?? 0)} - {String(ligne.date_jour ?? "-")}
            </p>
          </div>
        ))}
      </div>
    );
  }

  if (row.module === "ProductionCartonEntries") {
    const entries = (row.donnees_avant.entries as Record<string, unknown>[] | undefined) ?? [];
    return (
      <div className="grid gap-3">
        {entries.map((entry, index) => (
          <div key={index} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-sm font-semibold text-slate-800">{String(entry.code ?? "")}</p>
            <p className="mt-1 text-xs text-slate-500">
              {String(entry.quantite ?? 0)} carton(s) - {String(entry.date_jour ?? "-")} - chef zone{" "}
              {String(entry.chef_zone ?? "-")}
            </p>
          </div>
        ))}
      </div>
    );
  }

  if (row.module === "ProgrammeDispatcherLignes") {
    const lignes = (row.donnees_avant.lignes as Record<string, unknown>[] | undefined) ?? [];
    return (
      <div className="grid gap-3">
        {lignes.map((ligne, index) => (
          <div key={index} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-sm font-semibold text-slate-800">
              {String(ligne.produit ?? "")} - {String(ligne.zone ?? "")} / {String(ligne.chaine ?? "")}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Code {String(ligne.code ?? "-")} - {String(ligne.qt_carton ?? 0)} carton(s) - vrac{" "}
              {String(ligne.qt_vrac ?? 0)}
            </p>
          </div>
        ))}
      </div>
    );
  }

  if (row.module === "ProgrammeDispatcherHistory") {
    const historyLignes = (row.donnees_avant.historyLignes as Record<string, unknown>[] | undefined) ?? [];
    return (
      <div className="grid gap-3">
        {historyLignes.map((ligne, index) => (
          <div key={index} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-sm font-semibold text-slate-800">
              {String(ligne.produit ?? "")} - {String(ligne.zone ?? "")} / {String(ligne.chaine ?? "")}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Code {String(ligne.code ?? "-")} - {String(ligne.qt_carton ?? 0)} carton(s) - vrac{" "}
              {String(ligne.qt_vrac ?? 0)}
            </p>
          </div>
        ))}
      </div>
    );
  }

  return <p className="text-sm text-slate-500">Detail non disponible pour ce module.</p>;
}

// Article MP : la ligne complete est sauvegardee, on n'affiche pas ses champs techniques (id, nom normalise).
function sansChampsTechniques(donnees: Record<string, unknown> | null) {
  if (!donnees) return null;
  return Object.fromEntries(Object.entries(donnees).filter(([cle]) => cle !== "id" && cle !== "article_normalise"));
}

export function RowDetail({ row }: { row: AuditRow }) {
  if (row.module === "ArticlesMp") {
    const avant = sansChampsTechniques(row.donnees_avant);
    const apres = sansChampsTechniques(row.donnees_apres);
    if (row.action === "creation") return <CreationDetail apres={apres} />;
    if (row.action === "suppression") return <CreationDetail apres={avant} />;
    return <ModificationDiff avant={avant} apres={apres} />;
  }

  if (row.action === "creation") return <CreationDetail apres={row.donnees_apres} />;
  if (row.action === "suppression") return <SuppressionDetail row={row} />;
  return <ModificationDiff avant={row.donnees_avant} apres={row.donnees_apres} />;
}
