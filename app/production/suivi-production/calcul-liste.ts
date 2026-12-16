// Les lignes de la liste : une par code, avec les saisies des trois etapes (calculs seuls).

import type { LigneRow, EntryRow, StageEntry, RapportRow, DisplayRow } from "./types-liste";
import { completerDepuisLaFiche } from "./details-fiche";

// Une ligne "Programme par ligne" decoupee en plusieurs lots (voir
// buildDispatcherDraftRows) stocke ses codes joints dans numero_lot
// ("AA4140V, AA4141V, AA4142V") avec le total combine, et leur repartition
// qt_vrac/qt_carton figee au moment du Save dans numero_lot_detail (meme
// mecanisme que splitLigneIntoDisplayRows sur le Dashboard) - chaque code
// est un lot physique distinct, donc affiche ici sa PROPRE ligne au lieu
// des 3 codes empiles sur une seule ligne avec le total combine repete.
// Sans detail fige (ligne d'avant l'ajout de cette colonne, ou lot unique)
// on revient a l'affichage combine.
function splitLigneByCode(
  ligne: LigneRow
): { code: string; vrac: number | null; carton: number | null }[] {
  const codes = (ligne.numero_lot || "").split(",").map((code) => code.trim()).filter(Boolean);
  const detail = ligne.numero_lot_detail ?? [];

  // Un code peut apparaitre PLUSIEURS FOIS dans numero_lot_detail (ex:
  // KI0299 scinde en 2 lots physiques apres coup, 600 puis 200) - regroupe
  // par code (somme vrac/carton) plutot que d'exiger un nombre EXACT
  // d'entrees egal au nombre de codes. L'ancienne comparaison stricte
  // (detail.length !== codes.length) faisait retomber TOUTE la ligne sur
  // l'affichage combine "KI0298, KI0299" des qu'UN SEUL code avait ete
  // scinde plus tard - un code jamais retrouve par aucun rapport/entree
  // (qui restent eux scopes par code individuel), donc affiche vide meme
  // quand les vraies donnees existent (cas reel : ligne 7632).
  const byCode = new Map<string, { code: string; vrac: number | null; carton: number | null }>();
  for (const entry of detail) {
    const code = entry.code || "-";
    const existing = byCode.get(code);
    if (existing) {
      existing.vrac = (existing.vrac ?? 0) + (entry.qt_vrac ?? 0);
      existing.carton = (existing.carton ?? 0) + (entry.qt_carton ?? 0);
    } else {
      byCode.set(code, { code, vrac: entry.qt_vrac, carton: entry.qt_carton });
    }
  }

  const detailCouvreTousLesCodes = codes.length > 1 && codes.every((code) => byCode.has(code));

  if (!detailCouvreTousLesCodes) {
    return [{ code: ligne.numero_lot || "-", vrac: ligne.vrac_a_fabriquer, carton: ligne.qt_carton }];
  }

  return codes.map((code) => byCode.get(code)!);
}

function groupEntriesByLigne(entries: EntryRow[]): Map<number, EntryRow[]> {
  const map = new Map<number, EntryRow[]>();
  for (const entry of entries) {
    const list = map.get(entry.programme_ligne_id) ?? [];
    list.push(entry);
    map.set(entry.programme_ligne_id, list);
  }
  for (const list of map.values()) {
    list.sort((a, b) => a.date_jour.localeCompare(b.date_jour) || a.id - b.id);
  }
  return map;
}

// Les entrees d'une etape (vrac/carton/emballage) portent leur propre code
// depuis que chaque etape se saisit PAR CODE (voir upsertRapport) - une
// ligne decoupee en plusieurs lots doit donc apparier chaque entree au bon
// code au lieu de les zipper par position entre les 3 listes (ancien
// comportement) : une ligne a 2 codes avec par exemple 3 entrees vrac et 5
// entrees carton toutes-codes-confondues affichait des paires
// vrac/carton qui n'avaient jamais ete saisies ensemble, pour le mauvais
// code (voir AB1053V - lignes 7324/7325). Repli sur les anciennes entrees
// "code vide" seulement quand la ligne n'a qu'un seul lot (aucune
// ambiguite possible) ou qu'aucune entree de cette etape n'a encore ete
// scopee par code sur cette ligne (saisie d'avant ce decoupage, jamais
// retouchee depuis).
function entriesForSplit(ligneEntries: EntryRow[], code: string, isSingleCodeLigne: boolean): EntryRow[] {
  const explicit = ligneEntries.filter((entry) => entry.code === code);
  if (explicit.length > 0) return explicit;
  const hasAnyExplicitCode = ligneEntries.some((entry) => entry.code !== "");
  if (isSingleCodeLigne || !hasAnyExplicitCode) {
    return ligneEntries.filter((entry) => entry.code === "");
  }
  return [];
}

function toStageEntry(entry: EntryRow | undefined): StageEntry | null {
  if (!entry) return null;
  const { id, programme_ligne_id: _ligneId, code: _code, date_jour, ...rest } = entry;
  return { entryId: id, date: date_jour, ...rest };
}

// Une ligne affichee = un code. Fabrication/Conditionnement/Emballage
// partagent la MEME ligne meme si leurs dates different entre elles - une
// ligne supplementaire n'est creee que si une MEME etape a ete faite
// plusieurs fois pour ce code (ex: 2 passages d'emballage un jour different
// chacun) : la 2eme occurrence de cette etape va sur une ligne de plus,
// avec seulement les colonnes de cette etape remplies. Une ligne de
// programme avec un rapport mais aucune quantite encore saisie garde quand
// meme une ligne "generale", pour ne rien perdre de visible.

// Conditionnement/Emballage sont desormais saisis PAR CODE (voir
// upsertRapport) - une ligne decoupee en plusieurs lots a donc plusieurs
// lignes production_rapports (une par code), plus eventuellement l'ancienne
// ligne "partagee" (code "") utilisee par Fabrication (qui reste au niveau
// de la ligne entiere) ou laissee par une saisie d'avant ce decoupage. Le
// rapport affiche pour un code precis fusionne les 2 : priorite au rapport
// de CE code (Conditionnement/Emballage), complete par les champs du
// rapport partage (Fabrication, ou tout ce qui n'a jamais ete resaisi
// depuis par code).
function mergeRapports(codeSpecific: RapportRow | null, legacy: RapportRow | null): RapportRow | null {
  if (!codeSpecific) return legacy;
  if (!legacy) return codeSpecific;
  const merged = { ...codeSpecific };
  for (const key of Object.keys(legacy) as (keyof RapportRow)[]) {
    if (merged[key] === null || merged[key] === undefined) {
      (merged as Record<string, unknown>)[key] = legacy[key];
    }
  }
  return merged;
}

export function buildDisplayRows(
  lignes: LigneRow[],
  rapportRows: RapportRow[],
  vracEntries: EntryRow[],
  cartonEntries: EntryRow[],
  emballageEntries: EntryRow[]
): DisplayRow[] {
  const ligneById = new Map(lignes.map((ligne) => [ligne.id, ligne]));
  const vracByLigne = groupEntriesByLigne(vracEntries);
  const cartonByLigne = groupEntriesByLigne(cartonEntries);
  const emballageByLigne = groupEntriesByLigne(emballageEntries);

  const rapportByLigneAndCode = new Map<string, RapportRow>();
  const legacyRapportByLigne = new Map<number, RapportRow>();
  const anyRapportByLigne = new Map<number, RapportRow>();
  for (const rapport of rapportRows) {
    rapportByLigneAndCode.set(`${rapport.programme_ligne_id}::${rapport.code}`, rapport);
    if (!rapport.code) legacyRapportByLigne.set(rapport.programme_ligne_id, rapport);
    anyRapportByLigne.set(rapport.programme_ligne_id, rapport);
  }

  const allLigneIds = new Set<number>([
    ...vracByLigne.keys(),
    ...cartonByLigne.keys(),
    ...emballageByLigne.keys(),
    ...anyRapportByLigne.keys(),
  ]);

  const rows: DisplayRow[] = [];

  for (const ligneId of allLigneIds) {
    const ligne = ligneById.get(ligneId);
    if (!ligne) continue;

    const vracList = vracByLigne.get(ligneId) ?? [];
    const cartonList = cartonByLigne.get(ligneId) ?? [];
    const emballageList = emballageByLigne.get(ligneId) ?? [];

    if (vracList.length === 0 && cartonList.length === 0 && emballageList.length === 0) {
      const rapport = anyRapportByLigne.get(ligneId) ?? null;
      if (!rapport) continue;

      // Meme decoupage par code que plus bas (voir splitLigneByCode) - une
      // ligne a plusieurs lots doit rester scindee des sa creation, avant
      // meme la 1ere saisie de production, sinon les codes apparaissent
      // fusionnes sur une seule ligne tant qu'aucune entree n'existe encore
      // (voir AB1077V/AB1078V).
      const codeSplits = splitLigneByCode(ligne);
      const legacy = legacyRapportByLigne.get(ligne.id) ?? null;
      codeSplits.forEach((split, splitIndex) => {
        const codeSpecific = rapportByLigneAndCode.get(`${ligne.id}::${split.code}`) ?? null;
        const codeRapport = mergeRapports(codeSpecific, legacy) ?? rapport;

        rows.push({
          key: `gen-${ligneId}-code${splitIndex}`,
          ligne,
          rapport: codeRapport,
          fabrication: null,
          conditionnement: null,
          emballage: null,
          isGeneral: true,
          generalRapportId: codeRapport.id,
          displayCode: split.code,
          displayVrac: split.vrac,
          displayCarton: split.carton,
          conditionnementExtras: [],
          emballageExtras: [],
        });
      });
      continue;
    }

    // Une ligne dont le vrac a ete reparti sur plusieurs lots (voir
    // splitLigneByCode) devient plusieurs lignes d'affichage, une par code -
    // chaque etape (vrac/carton/emballage) apparie ses PROPRES entrees a ce
    // code (voir entriesForSplit) au lieu de zipper les 3 listes par
    // position entre elles, qui melangeait les quantites de codes
    // differents sur une meme ligne d'affichage.
    const codeSplits = splitLigneByCode(ligne);
    const isSingleCodeLigne = codeSplits.length <= 1;

    codeSplits.forEach((split, splitIndex) => {
      const vracForCode = entriesForSplit(vracList, split.code, isSingleCodeLigne);
      const cartonForCode = entriesForSplit(cartonList, split.code, isSingleCodeLigne);
      const emballageForCode = entriesForSplit(emballageList, split.code, isSingleCodeLigne);

      const codeSpecific = rapportByLigneAndCode.get(`${ligne.id}::${split.code}`) ?? null;
      const legacy = legacyRapportByLigne.get(ligne.id) ?? null;
      const rapport = mergeRapports(codeSpecific, legacy);

      // Un code n'apparait que si QUELQUE CHOSE a reellement ete rempli
      // pour LUI (vrac/carton/emballage/rapport) - avant, des qu'UN SEUL
      // code d'une chaine coupee en plusieurs lots avait ete travaille, TOUS
      // les autres codes de cette meme chaine (jamais touches) recevaient
      // quand meme une ligne vide (juste le vrac/carton demande, aucune
      // colonne de production reelle) - bug reel signale : "3 code sans
      // aucune information, comment c'est venu ?".
      const hasAnyDataForCode =
        vracForCode.length > 0 || cartonForCode.length > 0 || emballageForCode.length > 0 || Boolean(rapport);
      if (!hasAnyDataForCode) return;

      const keyPrefix = `ligne-${ligneId}-code${splitIndex}`;
      const cartonSaisi = (entry: EntryRow | undefined) =>
        completerDepuisLaFiche(toStageEntry(entry), rapport, "conditionnement", cartonForCode.length === 1);
      const emballageSaisi = (entry: EntryRow | undefined) =>
        completerDepuisLaFiche(toStageEntry(entry), rapport, "emballage", emballageForCode.length === 1);

      // Fabrication n'a jamais qu'UN SEUL evenement par (ligne, code) par
      // conception (voir upsertRapport/saveFabricationRapportAction) -
      // seule sa 1ere entree compte. Conditionnement/Emballage peuvent
      // avoir plusieurs "fournees" pour ce meme code (plusieurs passages a
      // des jours differents) : la 1ere va sur la ligne de base, les
      // suivantes deviennent des extras INDEPENDANTS par etape (repliees
      // par defaut, deployees separement au clic - voir
      // SuiviProductionTableBody), au lieu d'etre zippees par index sur des
      // lignes partagees comme avant (qui melangeait a tort le 2e passage
      // Conditionnement avec le 2e passage Emballage sur la meme ligne,
      // meme quand ce ne sont pas les memes evenements).
      const conditionnementExtras: DisplayRow[] = cartonForCode.slice(1).map((entry, i) => ({
        key: `${keyPrefix}-cond${i + 1}`,
        ligne,
        rapport,
        fabrication: null,
        conditionnement: cartonSaisi(entry),
        emballage: null,
        isGeneral: false,
        generalRapportId: null,
        displayCode: split.code,
        displayVrac: null,
        displayCarton: null,
        conditionnementExtras: [],
        emballageExtras: [],
      }));
      const emballageExtras: DisplayRow[] = emballageForCode.slice(1).map((entry, i) => ({
        key: `${keyPrefix}-emb${i + 1}`,
        ligne,
        rapport,
        fabrication: null,
        conditionnement: null,
        emballage: emballageSaisi(entry),
        isGeneral: false,
        generalRapportId: null,
        displayCode: split.code,
        displayVrac: null,
        displayCarton: null,
        conditionnementExtras: [],
        emballageExtras: [],
      }));

      rows.push({
        key: `${keyPrefix}-0`,
        ligne,
        rapport,
        fabrication: toStageEntry(vracForCode[0]),
        conditionnement: cartonSaisi(cartonForCode[0]),
        emballage: emballageSaisi(emballageForCode[0]),
        isGeneral: false,
        generalRapportId: null,
        displayCode: split.code,
        displayVrac: split.vrac,
        displayCarton: split.carton,
        conditionnementExtras,
        emballageExtras,
      });
    });
  }

  return trierLignes(rows);
}

// Du plus recent au plus ancien (utilise aussi apres le rangement par code vrac, ranger-par-code-vrac.ts)
export function trierLignes(rows: DisplayRow[]): DisplayRow[] {
  // Considere aussi les extras (fournees repliees) - un groupe reste trie a
  // la date/id la plus recente meme quand c'est une fournee repliee qui la
  // porte, pas seulement sa ligne de base.
  function allEntriesOf(row: DisplayRow): DisplayRow[] {
    return [row, ...row.conditionnementExtras, ...row.emballageExtras];
  }

  function rowRecencyId(row: DisplayRow): number {
    return Math.max(
      ...allEntriesOf(row).map((entry) =>
        Math.max(entry.fabrication?.entryId ?? 0, entry.conditionnement?.entryId ?? 0, entry.emballage?.entryId ?? 0)
      ),
      row.generalRapportId ?? 0
    );
  }

  // La 1ere ligne affichee doit etre celle avec la date la PLUS RECENTE
  // (date de l'etape saisie, pas l'id de creation de l'entree) - trier par
  // id placait a tort une ligne datee du 6/5 avant une datee du 10/5 des
  // que la saisie du 6/5 avait ete faite APRES celle du 10/5 (ex:
  // completer un jour manque a posteriori), ce qui melangeait l'ordre des
  // dates affichees au lieu de les montrer proprement du plus recent au
  // plus ancien. L'id ne sert plus que de departage entre 2 lignes de la
  // meme date.
  function rowSortDate(row: DisplayRow): string {
    const dates = allEntriesOf(row).flatMap((entry) =>
      [entry.fabrication?.date, entry.conditionnement?.date, entry.emballage?.date].filter(
        (date): date is string => Boolean(date)
      )
    );
    if (dates.length === 0) return row.ligne.date_jour || "";
    return dates.reduce((max, date) => (date > max ? date : max));
  }

  rows.sort((a, b) => {
    const dateCompare = rowSortDate(b).localeCompare(rowSortDate(a));
    if (dateCompare !== 0) return dateCompare;
    return rowRecencyId(b) - rowRecencyId(a);
  });

  return rows;
}
