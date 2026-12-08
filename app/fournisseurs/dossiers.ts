// Regroupe les receptions d'un fournisseur par dossier d'import : une ligne par dossier (numero ERP, sinon 4D,
// sinon un seul groupe « Sans dossier »), jamais une ligne par lot.
import type { LotRecu } from "./lectures";

type DossierGroup = {
  key: string;
  nDossErp: string | null;
  nDoss4d: string | null;
  date: string | null;
  articleIds: Set<number>;
  lotIds: number[];
};

function dossierLabel(nDossErp: string | null, nDoss4d: string | null) {
  if (nDossErp && nDoss4d) return `${nDossErp} (ERP) / ${nDoss4d} (4D)`;
  if (nDossErp) return nDossErp;
  if (nDoss4d) return nDoss4d;
  return "Sans dossier";
}

export function regrouperParDossier(
  lots: LotRecu[],
  articleNameById: Map<number, string>,
  acheteByLotId: Map<number, number>
) {
  const groupsByKey = new Map<string, DossierGroup>();
  for (const lot of lots) {
    const key = lot.n_doss_erp || lot.n_doss_4d || "__SANS_DOSSIER__";
    const group = groupsByKey.get(key) ?? {
      key,
      nDossErp: lot.n_doss_erp,
      nDoss4d: lot.n_doss_4d,
      date: null,
      articleIds: new Set<number>(),
      lotIds: [],
    };

    const lotDate = lot.date_reception || lot.date_jour;
    if (lotDate && (!group.date || lotDate > group.date)) {
      group.date = lotDate;
    }
    if (lot.article_id) group.articleIds.add(lot.article_id);
    group.lotIds.push(lot.id);

    groupsByKey.set(key, group);
  }

  return [...groupsByKey.values()]
    .map((group) => ({
      key: group.key,
      label: dossierLabel(group.nDossErp, group.nDoss4d),
      date: group.date,
      articles: [...group.articleIds]
        .map((articleId) => articleNameById.get(articleId))
        .filter((name): name is string => Boolean(name))
        .join(", "),
      montant: group.lotIds.reduce((sum, lotId) => sum + (acheteByLotId.get(lotId) ?? 0), 0),
    }))
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
}
