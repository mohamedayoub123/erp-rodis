import { unstable_noStore as noStore } from "next/cache";
import { supabaseServer } from "@/lib/supabase-server";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { fetchWebMouvementSourceRows } from "../../shared";
import { EntreeProductionBoard, type EntreeDateGroup, type EntreeDateGroupLigne } from "./entree-production-board";
import { cleChoix, lireTousLesChoix } from "@/lib/conditionnement-codes-vrac";
import { repartirQuantite } from "@/lib/repartition-codes-vrac";
import { lireRepartitionsEmballage } from "@/lib/emballage-par-code-vrac-lecture";
import {
  cleCodePays,
  codesPaysDistincts,
  lireCodesPaysConditionnement,
  type SaisieCodePays,
} from "@/lib/conditionnement-vrac-code-pays";

type EmballageEntryRow = {
  id: number;
  programme_ligne_id: number;
  code: string;
  quantite: number;
  date_jour: string;
  created_at: string;
};

type LigneInfo = {
  id: number;
  produit: string | null;
  numero_lot: string | null;
  article_id: number | null;
};

type RapportInfo = {
  programme_ligne_id: number;
  date_fabrication_conditionnement: string | null;
  date_peremption: string | null;
};

type DateGroupLigne = EntreeDateGroupLigne;

type DateGroup = {
  date: string;
  datesEntree: string[];
  previewNumber: number;
  lignes: DateGroupLigne[];
  lignesByKey: Map<string, DateGroupLigne>;
};

async function fetchPendingEmballageEntries(): Promise<EmballageEntryRow[]> {
  const rows: EmballageEntryRow[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("production_emballage_entries")
      .select("id, programme_ligne_id, code, quantite, date_jour, created_at")
      .eq("transfere_stock", false)
      .order("created_at", { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) break;

    const chunk = (data ?? []) as EmballageEntryRow[];
    rows.push(...chunk);

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

async function fetchLignesInfo(ligneIds: number[]): Promise<Map<number, LigneInfo>> {
  const map = new Map<number, LigneInfo>();
  if (ligneIds.length === 0) return map;

  const { data } = await supabaseServer
    .from("programme_lignes")
    .select("id, produit, numero_lot, article_id")
    .in("id", ligneIds);

  for (const row of (data as LigneInfo[] | null) ?? []) {
    map.set(row.id, row);
  }

  return map;
}

// Le rapport Conditionnement porte deja "date de fabrication" et "date de
// peremption" saisies a la main - reutilisees ici comme valeurs par defaut
// (modifiables) au lieu de les redemander depuis zero.
async function fetchRapportsInfo(ligneIds: number[]): Promise<Map<number, RapportInfo>> {
  const map = new Map<number, RapportInfo>();
  if (ligneIds.length === 0) return map;

  const { data } = await supabaseServer
    .from("production_rapports")
    .select("programme_ligne_id, date_fabrication_conditionnement, date_peremption")
    .in("programme_ligne_id", ligneIds);

  for (const row of (data as RapportInfo[] | null) ?? []) {
    map.set(row.programme_ligne_id, row);
  }

  return map;
}

async function countExistingEntreeProductionGroups(): Promise<number> {
  const rows = await fetchWebMouvementSourceRows();
  const groupIds = new Set(
    rows.filter((row) => row.source_import === "web:entree-production").map((row) => row.mouvement_groupe_id)
  );
  return groupIds.size;
}

// Options pour ExtraLignesField ("Ajouter une ligne" a la main sur un
// groupe) - meme table que le reste de l'appli pour un article produit fini.
async function fetchArticleOptions(): Promise<{ id: number; label: string }[]> {
  const options: { id: number; label: string }[] = [];
  let from = 0;
  const pageSize = 1000;

  while (true) {
    const { data, error } = await supabaseServer
      .from("articles")
      .select("id, nom_article")
      .order("nom_article", { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) break;

    const chunk = (data ?? []) as { id: number; nom_article: string }[];
    options.push(...chunk.map((row) => ({ id: row.id, label: row.nom_article })));

    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return options;
}

export default async function EntreeProductionPage() {
  noStore();

  const [pendingEntries, existingCount, articleOptions] = await Promise.all([
    fetchPendingEmballageEntries(),
    countExistingEntreeProductionGroups(),
    fetchArticleOptions(),
  ]);

  const ligneIds = [...new Set(pendingEntries.map((entry) => entry.programme_ligne_id))];
  const [ligneById, rapportById, resultatChoix, codesPaysParLigneCode] = await Promise.all([
    fetchLignesInfo(ligneIds),
    fetchRapportsInfo(ligneIds),
    lireTousLesChoix(),
    lireCodesPaysConditionnement(ligneIds),
  ]);
  // Codes pays saisis au Conditionnement (Entree par ligne), reunis par ligne affichee : proposes dans la case "Code Ouganda"
  const saisiesParLigneAffichee = new Map<DateGroupLigne, SaisieCodePays[]>();
  // Codes vrac choisis au Conditionnement (Dashboard) : le lot du produit fini est le code vrac CHOISI, pas le code du programme. Table absente
  // (script SQL pas lance) : aucun choix, tout se passe comme avant.
  const choixParLigneCode = resultatChoix.ok ? resultatChoix.parLigneCode : new Map();

  // Libelle affiche = nom de l'ARTICLE lie a la ligne (celui sur lequel le stock est enregistre a la validation), pas le texte
  // libre "produit" de la ligne de programme qui peut etre un ancien libelle ("Creme Skin Light Rgl" pour CREME SKIN LIGHT RGL 125ML).
  const nomArticleParId = new Map(articleOptions.map((option) => [option.id, option.label]));

  const groupsByDate = new Map<string, DateGroup>();

  // Lignes a plusieurs codes vrac : chaque saisie d'emballage va au code vrac que montre le Dashboard (lib/emballage-par-code-vrac.ts)
  const repartitionsEmballage = await lireRepartitionsEmballage(
    [...choixParLigneCode.values()]
      .filter((liste) => liste.length > 1 && ligneById.has(liste[0].ligneId))
      .map(([choix]) => ({ ligneId: choix.ligneId, code: choix.code })),
  );

  for (const entry of pendingEntries) {
    const ligne = ligneById.get(entry.programme_ligne_id);
    const rapport = rapportById.get(entry.programme_ligne_id);
    // Regroupe par date de SAISIE (created_at, le jour reel ou l'emballage a
    // ete entre) ET par "date d'entrer" (date_jour, la date programme saisie
    // a la main sur le formulaire Emballage) combinees - jamais date_jour
    // seul (des entrees faites le meme jour pour des programmes de dates
    // differentes se retrouveraient a tort dans le meme lot "Entree
    // Production"), mais jamais created_at seul non plus : demande
    // explicite - "si le jour d'entrer change, il faut faire 2 entrees, pas
    // 1" - 2 entrees saisies le meme jour reel pour 2 date_jour differentes
    // doivent desormais donner 2 "Entree Production" distinctes.
    const date = String(entry.created_at).slice(0, 10);
    const entryDate = String(entry.date_jour).slice(0, 10);
    const groupKey = `${date}::${entryDate}`;

    let group = groupsByDate.get(groupKey);
    if (!group) {
      group = { date, datesEntree: [], previewNumber: 0, lignes: [], lignesByKey: new Map() };
      groupsByDate.set(groupKey, group);
    }

    // "Date d'entrer" = date_jour, la date saisie a la main sur le
    // formulaire Emballage pour CETTE production - affichee en resume dans
    // l'entete du groupe (toujours une seule valeur desormais, un groupe ne
    // melange plus 2 date_jour differentes).
    if (entryDate && !group.datesEntree.includes(entryDate)) {
      group.datesEntree.push(entryDate);
    }

    // Chaque entree Emballage porte desormais son propre code precis (voir
    // le suivi par code de Suivi Production) - une ligne decoupee en
    // plusieurs lots ("AA1, AA2, AA3") ne doit donc PAS afficher/transferer
    // les 3 codes combines sur chaque entree, seulement celui de CETTE
    // entree. Repli sur le numero_lot combine seulement pour une vieille
    // entree jamais resaisie depuis ce changement ET une ligne qui n'a
    // jamais ete decoupee en plusieurs codes (aucune ambiguite dans ce cas).
    const ligneCodes = (ligne?.numero_lot || "").split(",").map((c) => c.trim()).filter(Boolean);
    const codeProgramme = entry.code || (ligneCodes.length <= 1 ? ligne?.numero_lot || "" : "");
    const choixLigne = codeProgramme ? choixParLigneCode.get(cleChoix(entry.programme_ligne_id, codeProgramme)) ?? [] : [];
    // Code pays de cette ligne + ce code (une ancienne fournee sans code ne compte que pour une ligne a un seul code)
    const saisiesCodePays = [
      ...(codesPaysParLigneCode.get(cleCodePays(entry.programme_ligne_id, codeProgramme)) ?? []),
      ...(codeProgramme && ligneCodes.length <= 1
        ? codesPaysParLigneCode.get(cleCodePays(entry.programme_ligne_id, "")) ?? []
        : []),
    ];

    // Plusieurs codes vrac choisis : les codes vrac de CETTE saisie (sans la colonne en base : les cartons repartis selon les kg choisis).
    // Plusieurs codes = UNE ligne de stock par code, jamais fusionnee avec d'autres entrees (toutes les lignes soeurs se valident ensemble,
    // voir partageDe) ; un seul code = comme une ligne a un seul code vrac, plus bas.
    const morceaux =
      choixLigne.length >= 2
        ? repartitionsEmballage.get(cleChoix(entry.programme_ligne_id, codeProgramme))?.parSaisie.get(entry.id) ??
          repartirQuantite(Number(entry.quantite), choixLigne)
        : [];
    if (morceaux.length >= 2) {
      morceaux.forEach((part, rang) => {
        const ligneRepartie: DateGroupLigne = {
          cle: `${entry.id}~${rang}`,
          partageDe: entry.id,
          entryIds: [entry.id],
          produit: (ligne?.article_id ? nomArticleParId.get(ligne.article_id) : null) || ligne?.produit || "-",
          numeroLot: part.codeVrac,
          quantite: part.quantite,
          dateFabrication: entryDate,
          datePeremption: rapport?.date_peremption || "",
          codesPays: [],
          hasArticle: Boolean(ligne?.article_id),
        };
        saisiesParLigneAffichee.set(ligneRepartie, saisiesCodePays);
        group.lignes.push(ligneRepartie);
      });
      continue;
    }
    // Un seul code vrac choisi : c'est le lot du produit fini
    const resolvedCode = morceaux[0]?.codeVrac ?? (choixLigne.length === 1 ? choixLigne[0].codeVrac : codeProgramme);

    // Plusieurs entrees emballage (des saisies "Entrer" separees) peuvent
    // porter le meme article + code dans la meme date de saisie - fusionne
    // en une seule ligne avec la quantite totale, au lieu d'une ligne par
    // saisie individuelle (qui aurait aussi cree plusieurs lots_stock
    // separes avec le meme code une fois validee).
    const mergeKey = `${ligne?.article_id ?? "none"}::${resolvedCode || "none"}`;
    const existingLigne = group.lignesByKey.get(mergeKey);

    if (existingLigne) {
      existingLigne.entryIds.push(entry.id);
      existingLigne.quantite += Number(entry.quantite);
      saisiesParLigneAffichee.set(existingLigne, [
        ...(saisiesParLigneAffichee.get(existingLigne) ?? []),
        ...saisiesCodePays,
      ]);
    } else {
      const nouvelleLigne: DateGroupLigne = {
        cle: String(entry.id),
        partageDe: null,
        entryIds: [entry.id],
        produit: (ligne?.article_id ? nomArticleParId.get(ligne.article_id) : null) || ligne?.produit || "-",
        numeroLot: resolvedCode || "-",
        quantite: Number(entry.quantite),
        // Par defaut, la date de fabrication proposee est la date d'entree
        // (date_jour, saisie a la main sur le formulaire Emballage) - pas la
        // date du rapport Conditionnement, qui peut dater d'avant l'emballage
        // reel. Reste modifiable a l'ecran avant de valider.
        dateFabrication: entryDate,
        datePeremption: rapport?.date_peremption || "",
        codesPays: [],
        // Le code peut manquer (ligne decoupee en plusieurs lots, entree pas
        // encore resaisie depuis l'ajout du suivi par code) mais reste
        // modifiable a l'ecran juste avant de valider - seul l'article
        // (jamais modifiable ici) bloque vraiment la validation.
        hasArticle: Boolean(ligne?.article_id),
      };
      group.lignesByKey.set(mergeKey, nouvelleLigne);
      group.lignes.push(nouvelleLigne);
      saisiesParLigneAffichee.set(nouvelleLigne, saisiesCodePays);
    }
  }

  for (const [ligneAffichee, saisies] of saisiesParLigneAffichee) {
    ligneAffichee.codesPays = codesPaysDistincts(saisies);
  }

  // Tri par jour reel de saisie (date) puis par date d'entrer - plusieurs
  // groupes peuvent maintenant partager le meme "date" (jour reel) tout en
  // ayant chacun leur propre date d'entrer.
  const dateGroups = [...groupsByDate.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || (a.datesEntree[0] ?? "").localeCompare(b.datesEntree[0] ?? "")
  );
  dateGroups.forEach((group, index) => {
    group.previewNumber = existingCount + index + 1;
    group.datesEntree.sort();
  });

  const groupsForClient: EntreeDateGroup[] = dateGroups.map((group) => ({
    date: group.date,
    datesEntree: group.datesEntree,
    previewNumber: group.previewNumber,
    lignes: group.lignes,
  }));

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#edf8ff_0%,#f8fcff_48%,#ffffff_100%)] px-4 py-6 text-slate-900 lg:px-8">
      <div className="mx-auto w-full space-y-6">
        <section className="rounded-[1.75rem] border border-black/5 bg-white p-5 shadow-[0_18px_40px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">
                ERP Rodis
              </p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900">
                Entree Production
              </h1>
              <p className="mt-2 text-sm text-slate-600">
                Lignes pretes depuis Suivi Production (Emballage), regroupees par date. Quantite et
                dates sont modifiables avant de valider.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <BackButton href="/mouvements/produit-fini" />
              <RefreshButton />
            </div>
          </div>
        </section>

        <EntreeProductionBoard dateGroups={groupsForClient} articleOptions={articleOptions} />
      </div>
    </main>
  );
}
