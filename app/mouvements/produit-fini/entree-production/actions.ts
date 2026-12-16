"use server";

import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase-server";
import { canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { fetchCoutReelDepuisReservation, fetchCoutsParCartonProduitsFinis, type LotUtiliseInfo } from "@/lib/prix-revient";
import {
  COMPTE_EN_COURS_PRODUCTION,
  COMPTE_STOCK_MP,
  COMPTE_STOCK_PRODUIT_FINI,
  creerEcriture,
  enregistrerLotsUtilisesPourEcriture,
  supprimerEcriturePourSource,
} from "@/lib/comptabilite";
import { cascadeRenameProductionCode } from "@/app/production/suivi/renommer-code-partout";
import { cleChoix, lireChoixLigneCode } from "@/lib/conditionnement-codes-vrac";
import { lireRepartitionsEmballage } from "@/lib/emballage-par-code-vrac-lecture";

// Note d'un lot d'Entree Production dont le numero de lot est un code vrac choisi au Conditionnement : garde le code du programme et la ligne,
// pour retrouver le Besoin (cout reel) de la ligne.
const PREFIXE_NOTE_CODE_PROGRAMME = "Code programme ";
const MOTIF_NOTE_CODE_PROGRAMME = /^Code programme (.+) \(ligne (\d+)\)$/;

// Ecriture separee pour la consommation REELLE des articles de
// conditionnement (sleeve/capsule/carton/flacon...) d'un code precis - bug
// reel corrige : consommerCartonProportionnel
// (app/production/suivi-production/effets-conditionnement.ts) deduit deja ce stock
// physiquement (vraies sorties MP) a chaque fournee, mais aucune ecriture ne
// l'enregistrait jamais en comptabilite. Sans elle, l'ecriture
// "entree_production" credite l'En-cours du cout complet (vrac +
// conditionnement), alors que seul le vrac avait ete debite par
// "fabrication_vrac" - l'En-cours partait durablement negatif (cas reel :
// -787 600 FCFA sur AA4263V). Rejouable (efface + recree), meme convention
// de source_id que fabrication_vrac (ligneId-code) pour rester coherente et
// permettre le recalcul en cascade (voir lib/ecriture-recompute.ts).
export async function recalculerEcritureConditionnementMp(
  ligneId: number,
  code: string,
  currentUser: string | null
): Promise<void> {
  const sourceId = `${ligneId}-${code}`;
  await supprimerEcriturePourSource("conditionnement_mp", sourceId);

  const { data: termineData } = await supabaseServer
    .from("production_code_termine")
    .select("id")
    .eq("programme_ligne_id", ligneId)
    .eq("code", code)
    .eq("stage", "salle_conditionnement")
    .maybeSingle();
  const termine = termineData as { id: number } | null;
  if (!termine) return;

  const coutConditionnement = await fetchCoutReelDepuisReservation(termine.id);
  if (!coutConditionnement || coutConditionnement.coutFcfa <= 0) return;

  const ecritureId = await creerEcriture({
    dateEcriture: new Date().toISOString().slice(0, 10),
    pieceReference: code,
    libelle: `Conditionnement - ${code}`,
    sourceType: "conditionnement_mp",
    sourceId,
    createdBy: currentUser,
    lignes: [
      { compteCode: COMPTE_EN_COURS_PRODUCTION, debit: coutConditionnement.coutFcfa, credit: 0 },
      { compteCode: COMPTE_STOCK_MP, debit: 0, credit: coutConditionnement.coutFcfa },
    ],
  });
  await enregistrerLotsUtilisesPourEcriture(ecritureId, coutConditionnement.lotsUtilises);
}

// Recalcule (efface + recree si un cout est trouve) l'ecriture comptable
// "entree_production" d'un (groupeId, article) precis, a partir de ce qui
// est REELLEMENT dans lots_stock pour ce groupe - jamais depuis des
// valeurs de formulaire, pour pouvoir etre rappelee hors de l'action de
// transfert (voir lib/ecriture-recompute.ts, quand le prix d'un lot MP
// deja utilise ici est corrige apres coup).
export async function recalculerEcritureEntreeProduction(
  groupeId: number,
  articleId: number,
  currentUser: string | null,
  options?: { requireTrace?: boolean }
): Promise<void> {
  const sourceId = `${groupeId}-${articleId}`;
  await supprimerEcriturePourSource("entree_production", sourceId);

  const { data: lotsData } = await supabaseServer
    .from("lots_stock")
    .select("qte_entree, numero_lot, note")
    .eq("mouvement_groupe_id", groupeId)
    .eq("article_id", articleId);
  const lots = (lotsData as { qte_entree: number; numero_lot: string | null; note: string | null }[] | null) ?? [];
  if (lots.length === 0) return;

  const quantite = lots.reduce((sum, l) => sum + Number(l.qte_entree ?? 0), 0);
  if (quantite <= 0) return;
  const lotsLabels = [...new Set(lots.map((l) => l.numero_lot).filter(Boolean))].join(", ");

  const { data: articleData } = await supabaseServer
    .from("articles")
    .select("nom_article")
    .eq("id", articleId)
    .maybeSingle();
  const nomArticle = (articleData as { nom_article: string } | null)?.nom_article ?? `#${articleId}`;

  // Prefere le cout REEL des lots effectivement reserves/consommes pour ce
  // code (emballage en salle de conditionnement + vrac fabrique en salle de
  // pesage) - meme principe que recalculerEcritureFabricationVrac : trace
  // exacte via production_mp_reserve, jamais une estimation FEFO recalculee
  // sur le stock actuel, des que cette trace existe pour TOUS les codes de
  // ce groupe. Le "code" ici est celui tape a l'ecran Entree Production
  // (lots_stock.numero_lot), le meme code de dispatch que
  // production_code_termine dans le cas normal (non renomme depuis).
  // Un lot dont le numero est un code vrac choisi au Conditionnement (note "Code programme X (ligne N)") garde le cout reel du Besoin de SA ligne
  // (code du programme X) : le numero de lot n'est plus le code du Besoin. Une seule fois par (ligne, code) meme si la quantite est repartie
  // sur plusieurs lots : le cout d'un Besoin n'est jamais compte deux fois.
  const sourcesCout = new Map<string, { code: string; ligneId: number | null }>();
  for (const lot of lots) {
    if (!lot.numero_lot) continue;
    const depuisNote = MOTIF_NOTE_CODE_PROGRAMME.exec(lot.note ?? "");
    const code = depuisNote ? depuisNote[1] : lot.numero_lot;
    const ligneId = depuisNote ? Number(depuisNote[2]) : null;
    sourcesCout.set(`${ligneId ?? ""}::${code}`, { code, ligneId });
  }
  const codesUtilises = [...sourcesCout.values()];
  let coutReelTotal = 0;
  let lotsReelUtilises: LotUtiliseInfo[] = [];
  let coutReelDisponible = codesUtilises.length > 0;

  for (const { code, ligneId: ligneSource } of codesUtilises) {
    let requeteTermine = supabaseServer
      .from("production_code_termine")
      .select("id, programme_ligne_id")
      .eq("code", code)
      .eq("stage", "salle_conditionnement");
    if (ligneSource !== null) requeteTermine = requeteTermine.eq("programme_ligne_id", ligneSource);
    const { data: termineData } = await requeteTermine.maybeSingle();
    const termine = termineData as { id: number; programme_ligne_id: number } | null;
    if (!termine) {
      coutReelDisponible = false;
      break;
    }

    const [coutConditionnement, pesageTermineData] = await Promise.all([
      fetchCoutReelDepuisReservation(termine.id),
      supabaseServer
        .from("production_code_termine")
        .select("id")
        .eq("programme_ligne_id", termine.programme_ligne_id)
        .eq("code", code)
        .eq("stage", "pesage")
        .maybeSingle(),
    ]);
    const pesage = (pesageTermineData.data as { id: number } | null) ?? null;
    const coutVrac = pesage ? await fetchCoutReelDepuisReservation(pesage.id) : null;

    if (!coutConditionnement && !coutVrac) {
      coutReelDisponible = false;
      break;
    }

    coutReelTotal += (coutConditionnement?.coutFcfa ?? 0) + (coutVrac?.coutFcfa ?? 0);
    lotsReelUtilises = lotsReelUtilises.concat(coutConditionnement?.lotsUtilises ?? [], coutVrac?.lotsUtilises ?? []);

    // Ecriture separee (voir recalculerEcritureConditionnementMp plus haut)
    // pour la consommation REELLE des articles de conditionnement - sans
    // elle, l'ecriture "entree_production" ci-dessous credite l'En-cours du
    // cout complet (vrac + conditionnement), alors que seul le vrac avait
    // ete debite par "fabrication_vrac".
    await recalculerEcritureConditionnementMp(termine.programme_ligne_id, code, currentUser);
  }

  let montant: number;
  let lotsAEnregistrer: LotUtiliseInfo[];
  if (coutReelDisponible && lotsReelUtilises.length > 0) {
    montant = coutReelTotal;
    lotsAEnregistrer = lotsReelUtilises;
  } else {
    // Aucune reservation tracee pour un des codes (systeme trop ancien) : le
    // mode strict (rattrapage historique) refuse d'inventer un cout
    // approximatif plutot que d'estimer via FEFO sur le stock actuel.
    if (options?.requireTrace) return;
    const couts = await fetchCoutsParCartonProduitsFinis([articleId], new Map([[articleId, quantite]]));
    const coutInfo = couts.get(articleId);
    if (!coutInfo || coutInfo.coutParCarton === null) return;
    montant = coutInfo.coutParCarton * quantite;
    lotsAEnregistrer = coutInfo.lotsUtilises;
  }
  if (montant <= 0) return;

  const ecritureId = await creerEcriture({
    dateEcriture: new Date().toISOString().slice(0, 10),
    pieceReference: String(groupeId),
    libelle: `Entree production - ${nomArticle}${lotsLabels ? ` - ${lotsLabels}` : ""}`,
    sourceType: "entree_production",
    sourceId,
    createdBy: currentUser,
    lignes: [
      { compteCode: COMPTE_STOCK_PRODUIT_FINI, debit: montant, credit: 0 },
      { compteCode: COMPTE_EN_COURS_PRODUCTION, debit: 0, credit: montant },
    ],
  });
  await enregistrerLotsUtilisesPourEcriture(ecritureId, lotsAEnregistrer);
}

// Cree une entree stock produit fini a partir d'un groupe d'entrees
// emballage (Suivi Production) qui partagent toutes la meme date - meme
// mecanisme que l'entree manuelle (lots_stock + mouvement_groupe_id), mais
// avec sa propre etiquette "Entree Production N" (source_import distinct)
// pour rester reperable a part des entrees tapees a la main (TE).
export async function createEntreeProductionBatchAction(formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "mouvementsEntreeProduction"))) {
    throw new Error("Cet utilisateur ne peut pas saisir des mouvements.");
  }

  const entryIdsRaw = String(formData.get("entry_ids") || "").trim();

  if (!entryIdsRaw) {
    throw new Error("Aucune ligne a transferer.");
  }

  const entryIds = entryIdsRaw
    .split(",")
    .map((id) => Number(id))
    .filter((id) => Number.isFinite(id) && id > 0);

  if (entryIds.length === 0) {
    throw new Error("Aucune ligne a transferer.");
  }

  const { data: entries, error: entriesError } = await supabaseServer
    .from("production_emballage_entries")
    .select("id, programme_ligne_id, code, quantite, date_jour, transfere_stock")
    .in("id", entryIds);

  if (entriesError) {
    throw new Error(entriesError.message);
  }

  const entryRows = (entries as
    | {
        id: number;
        programme_ligne_id: number;
        code: string | null;
        quantite: number;
        date_jour: string;
        transfere_stock: boolean;
      }[]
    | null) ?? [];

  const pendingRows = entryRows.filter((row) => !row.transfere_stock);

  if (pendingRows.length === 0) {
    throw new Error("Ces lignes ont deja ete transferees en stock.");
  }

  const ligneIds = [...new Set(pendingRows.map((row) => row.programme_ligne_id))];

  const { data: lignes, error: lignesError } = await supabaseServer
    .from("programme_lignes")
    .select("id, article_id, numero_lot")
    .in("id", ligneIds);

  if (lignesError) {
    throw new Error(lignesError.message);
  }

  const ligneById = new Map(
    ((lignes as { id: number; article_id: number | null; numero_lot: string | null }[] | null) ?? []).map(
      (ligne) => [ligne.id, ligne]
    )
  );

  const pendingById = new Map(pendingRows.map((row) => [row.id, row]));

  // Plusieurs entrees emballage (article + code identiques) peuvent avoir
  // ete fusionnees en une seule ligne a l'ecran (voir page.tsx) - "merge_group"
  // (un champ par ligne fusionnee, meme nom repete) porte
  // "<id representant>:<id1,id2,...>" pour retrouver quelles entrees
  // partagent le meme jeu de champs code_X/qty_X/... et doivent finir dans
  // le MEME lots_stock (une seule quantite totale), pas une par entree.
  // representativeId : identifiant de la ligne a l'ecran = l'id de sa 1re entree ("123"), ou "<id>~<rang>" ("123~1") pour une des lignes d'une entree
  // repartie sur plusieurs codes vrac choisis au Conditionnement (une ligne de stock par code, voir page.tsx).
  const mergeGroupsRaw = formData.getAll("merge_group").map((value) => String(value));
  const seenEntryIds = new Set<number>();
  const mergedGroups: { representativeId: string; memberIds: number[] }[] = [];

  for (const raw of mergeGroupsRaw) {
    const [repPart, membersPart] = raw.split(":");
    const representativeId = String(repPart || "").trim();
    const memberIds = (membersPart || "")
      .split(",")
      .map((id) => Number(id))
      .filter((id) => Number.isFinite(id) && id > 0 && pendingById.has(id));

    if (!/^\d+(~\d+)?$/.test(representativeId) || memberIds.length === 0) continue;

    mergedGroups.push({ representativeId, memberIds });
    memberIds.forEach((id) => seenEntryIds.add(id));
  }

  // Toute entree en attente non couverte par "merge_group" (ancien lien
  // genere avant ce champ, ou incoherence) reste traitee seule - jamais
  // perdue silencieusement.
  for (const row of pendingRows) {
    if (!seenEntryIds.has(row.id)) {
      mergedGroups.push({ representativeId: String(row.id), memberIds: [row.id] });
    }
  }

  // Une entree repartie sur plusieurs codes vrac se valide EN ENTIER : valider une seule de ses lignes marquerait l'entree "transferee" alors que
  // les autres codes n'entreraient jamais en stock.
  const onlyEntryIdRaw = formData.get("only_entry_id");
  if (onlyEntryIdRaw && String(onlyEntryIdRaw).includes("~")) {
    throw new Error("Cette entree est repartie sur plusieurs codes vrac : valide toute l'entree (bouton Valider cette entree).");
  }
  const lignesRepartiesParEntree = new Map<number, number>();
  for (const group of mergedGroups) {
    if (!group.representativeId.includes("~")) continue;
    lignesRepartiesParEntree.set(group.memberIds[0], (lignesRepartiesParEntree.get(group.memberIds[0]) ?? 0) + 1);
  }
  for (const [entryId, nbLignes] of lignesRepartiesParEntree) {
    const entree = pendingById.get(entryId);
    const ligneEntree = entree ? ligneById.get(entree.programme_ligne_id) : undefined;
    const codeEntree = entree?.code || ((ligneEntree?.numero_lot || "").split(",").filter((c) => c.trim()).length <= 1 ? ligneEntree?.numero_lot || "" : "");
    const choixEntree = entree && codeEntree ? await lireChoixLigneCode(entree.programme_ligne_id, codeEntree) : null;
    const nbChoix = choixEntree?.ok ? choixEntree.parLigneCode.get(cleChoix(entree!.programme_ligne_id, codeEntree))?.length ?? 0 : 0;
    // Le nombre de lignes affichees pour cette saisie : les codes vrac qu'elle couvre (sinon tous les codes choisis, voir page.tsx)
    const morceaux =
      nbChoix >= 2
        ? (await lireRepartitionsEmballage([{ ligneId: entree!.programme_ligne_id, code: codeEntree }]))
            .get(cleChoix(entree!.programme_ligne_id, codeEntree))
            ?.parSaisie.get(entryId)
        : undefined;
    const attendu = morceaux?.length ?? nbChoix;
    if (attendu < 2 || nbLignes !== attendu) {
      throw new Error("La repartition de cette entree sur les codes vrac a change : recharge la page.");
    }
  }

  // "only_entry_id" (name/value porte par le bouton "Valider cette ligne"
  // precis, jamais par le bouton "Valider cette entree" du groupe entier -
  // seul le bouton reellement clique voit son name/value inclus dans le
  // FormData soumis, comportement natif des formulaires) - demande
  // explicite : "je veux passer un seul article, pas tout, ET je veux
  // pouvoir aussi passer tout comme ca existe". Le formulaire soumet
  // toujours TOUTES les lignes du groupe (entry_ids/merge_group), ce filtre
  // reduit juste ce qui est effectivement traite a la ligne demandee.
  const filteredGroups = onlyEntryIdRaw
    ? mergedGroups.filter((group) => group.memberIds.includes(Number(onlyEntryIdRaw)))
    : mergedGroups;

  if (onlyEntryIdRaw && filteredGroups.length === 0) {
    throw new Error("Ligne introuvable ou deja transferee.");
  }

  type LotStockPayload = {
    article_id: number;
    date_jour: string;
    numero_lot: string;
    code_normalise: string;
    date_fabrication: string;
    date_peremption: string | null;
    qte_entree: number;
    qte_sortie: number;
    chambre: string | null;
    code_pays: string | null;
    source_import: string;
    note: string | null;
    utilisateur: string | null;
  };

  const payload: LotStockPayload[] = [];

  for (const { representativeId, memberIds } of filteredGroups) {
    const members = memberIds.map((id) => pendingById.get(id)!).filter(Boolean);
    const first = members[0];
    const ligne = ligneById.get(first.programme_ligne_id);
    const articleId = ligne?.article_id;
    // Le code precis de ce groupe fusionne (modifiable a l'ecran juste avant
    // de valider) - jamais le numero_lot combine de la ligne source, qui
    // regrouperait a tort les autres codes d'une ligne decoupee en
    // plusieurs lots sur ce meme mouvement de stock.
    const numeroLot = String(formData.get(`code_${representativeId}`) || "").trim();

    if (!articleId || !numeroLot) {
      throw new Error("Une ligne de production n'a pas d'article ou de code associe.");
    }

    // Code corrige a l'ecran juste avant de valider (typo, code manquant
    // rempli a la main...) - demande explicite : "si le code change dans
    // Entree Production il faut que ca change automatique dans Suivi
    // Production", pas seulement sur ce mouvement de stock. Compare au code
    // d'origine (celui affiche par defaut, voir page.tsx resolvedCode) et
    // propage le renommage en cascade des qu'il differe.
    const ligneCodes = (ligne?.numero_lot || "").split(",").map((c) => c.trim()).filter(Boolean);
    const originalCode = first.code || (ligneCodes.length <= 1 ? ligne?.numero_lot || "" : "");

    // Dashboard > Conditionnement : le lot du produit fini est le code VRAC choisi (colonne N Lot). Ce n'est pas un renommage du code du
    // programme (qui reste celui du vrac / de la Fabrication) : aucun renommage en cascade. Un autre code que ceux choisis est refuse (changer
    // le choix dans le Dashboard), sinon la correction de "typo" renommerait tout Production. Le code du programme est gardee dans la note du
    // lot pour que le cout reel continue de se calculer sur le Besoin de la ligne (voir recalculerEcritureEntreeProduction).
    let noteCodeProgramme: string | null = null;
    const choixLigne = originalCode ? await lireChoixLigneCode(first.programme_ligne_id, originalCode) : null;
    const codesChoisis = choixLigne?.ok ? (choixLigne.parLigneCode.get(cleChoix(first.programme_ligne_id, originalCode)) ?? []).map((c) => c.codeVrac) : [];
    if (codesChoisis.length > 0) {
      if (!codesChoisis.some((code) => code.toLowerCase() === numeroLot.toLowerCase())) {
        throw new Error(`Le lot doit etre un des codes vrac choisis au Conditionnement (${codesChoisis.join(", ")}) : change le choix dans le Dashboard pour utiliser un autre code.`);
      }
      if (originalCode.toLowerCase() !== numeroLot.toLowerCase()) {
        noteCodeProgramme = `${PREFIXE_NOTE_CODE_PROGRAMME}${originalCode} (ligne ${first.programme_ligne_id})`;
      }
    } else if (originalCode && originalCode !== numeroLot) {
      await cascadeRenameProductionCode(originalCode, numeroLot);
    }

    const totalQuantiteEntrees = members.reduce((sum, member) => sum + Number(member.quantite), 0);
    const quantite = Number(
      String(formData.get(`qty_${representativeId}`) || totalQuantiteEntrees).replace(",", ".")
    );
    const dateFabrication = String(formData.get(`datefab_${representativeId}`) || first.date_jour).trim();
    const datePeremption = String(formData.get(`dateperemption_${representativeId}`) || "").trim();
    const chambre = String(formData.get(`chambre_${representativeId}`) || "").trim();
    const codePays = String(formData.get(`codepays_${representativeId}`) || "").trim();

    if (!quantite || quantite <= 0 || !dateFabrication) {
      throw new Error("Quantite ou date de fabrication invalide sur une ligne.");
    }

    payload.push({
      article_id: articleId,
      date_jour: new Date().toISOString().slice(0, 10),
      numero_lot: numeroLot,
      code_normalise: numeroLot.toUpperCase(),
      date_fabrication: dateFabrication,
      date_peremption: datePeremption || null,
      qte_entree: quantite,
      qte_sortie: 0,
      chambre: chambre || null,
      code_pays: codePays || null,
      source_import: "web:entree-production",
      note: noteCodeProgramme,
      utilisateur: currentUser,
    });
  }

  // Lignes ajoutees a la main sur ce groupe (article jamais passe par
  // l'Emballage/Suivi Production - arrivage exceptionnel, correction...) -
  // meme mouvement de stock que les lignes automatiques ci-dessus, portees
  // en JSON par ExtraLignesField dans le meme <form>.
  const extraLignesRaw = String(formData.get("extra_lignes") || "").trim();
  type ExtraLigne = {
    articleId: number;
    code: string;
    quantite: number;
    dateFabrication: string;
    datePeremption: string;
    chambre: string;
    codePays: string;
  };
  let extraLignes: ExtraLigne[] = [];
  if (extraLignesRaw) {
    try {
      extraLignes = JSON.parse(extraLignesRaw) as ExtraLigne[];
    } catch {
      throw new Error("Le contenu des lignes ajoutees a la main est invalide.");
    }
  }

  // Les lignes ajoutees a la main ne sont liees a aucune ligne Emballage
  // precise - une soumission "une seule ligne" (only_entry_id) ne doit donc
  // jamais les emporter avec elle, seulement la ligne demandee.
  const extraPayload = (onlyEntryIdRaw ? [] : extraLignes).map((ligne) => {
    const articleId = Number(ligne.articleId);
    const numeroLot = String(ligne.code || "").trim();
    const quantite = Number(ligne.quantite);
    const dateFabrication = String(ligne.dateFabrication || "").trim();

    if (!articleId || !numeroLot || !quantite || quantite <= 0 || !dateFabrication) {
      throw new Error("Une ligne ajoutee a la main est incomplete.");
    }

    return {
      article_id: articleId,
      date_jour: new Date().toISOString().slice(0, 10),
      numero_lot: numeroLot,
      code_normalise: numeroLot.toUpperCase(),
      date_fabrication: dateFabrication,
      date_peremption: String(ligne.datePeremption || "").trim() || null,
      qte_entree: quantite,
      qte_sortie: 0,
      chambre: String(ligne.chambre || "").trim() || null,
      code_pays: String(ligne.codePays || "").trim() || null,
      source_import: "web:entree-production",
      note: null,
      utilisateur: currentUser,
    };
  });

  const { data: inserted, error: insertError } = await supabaseServer
    .from("lots_stock")
    .insert([...payload, ...extraPayload])
    .select("id");

  if (insertError) {
    throw new Error(insertError.message);
  }

  const insertedIds = ((inserted as { id: number }[] | null) ?? []).map((row) => row.id);
  const groupeId = Math.min(...insertedIds);

  const { error: groupError } = await supabaseServer
    .from("lots_stock")
    .update({ mouvement_groupe_id: groupeId })
    .in("id", insertedIds);

  if (groupError) {
    throw new Error(groupError.message);
  }

  // Uniquement les entrees REELLEMENT traitees ci-dessus (filteredGroups) -
  // jamais pendingRows en entier, sinon une soumission "une seule ligne"
  // marquerait a tort les AUTRES lignes du groupe comme deja transferees
  // alors qu'aucun mouvement de stock n'a ete cree pour elles (bug reel
  // evite : elles auraient disparu de la liste "en attente" sans jamais
  // etre entrees en stock).
  const { error: markError } = await supabaseServer
    .from("production_emballage_entries")
    .update({ transfere_stock: true })
    .in(
      "id",
      filteredGroups.flatMap((group) => group.memberIds)
    );

  if (markError) {
    throw new Error(markError.message);
  }

  // Ecriture comptable automatique (Produit fini/En-cours de production),
  // une par article de ce lot. Try/catch qui n'interrompt pas la validation
  // du mouvement de stock si la comptabilite echoue.
  try {
    const toutesLignes = [...payload, ...extraPayload];
    const articleIds = [...new Set(toutesLignes.map((l) => l.article_id))];
    for (const articleId of articleIds) {
      await recalculerEcritureEntreeProduction(groupeId, articleId, currentUser);
    }
  } catch (comptaError) {
    console.error("Ecriture comptable entree production echouee:", comptaError);
  }

  revalidatePath("/mouvements/produit-fini/entree-production");
  revalidatePath("/mouvements/produit-fini");
  revalidatePath("/stock");
  revalidatePath("/dashboard");
}

// Retire une ligne de cette liste d'attente sans la transferer en stock -
// supprime carrement la ou les entrees Emballage correspondantes (fausses/en
// trop), ce qui annule au passage la quantite correspondante du "deja
// emballe" (Suivi Production/Dashboard), exactement comme si elles n'avaient
// jamais ete saisies. Plusieurs ids quand la ligne affichee est une fusion de
// plusieurs entrees emballage (meme article + code) - voir page.tsx.
export async function deletePendingEmballageEntriesAction(entryIds: number[], _formData: FormData) {
  const currentUser = await getCurrentStockUser();

  if (!(await canWritePageUser(currentUser, "mouvementsEntreeProduction"))) {
    throw new Error("Cet utilisateur ne peut pas supprimer cette ligne.");
  }

  const validIds = (entryIds || []).filter((id) => Number.isFinite(id) && id > 0);

  if (validIds.length === 0) {
    throw new Error("Ligne invalide.");
  }

  const { error } = await supabaseServer
    .from("production_emballage_entries")
    .delete()
    .in("id", validIds)
    .eq("transfere_stock", false);

  if (error) {
    throw new Error(error.message);
  }

  revalidatePath("/mouvements/produit-fini/entree-production");
  revalidatePath("/production/suivi/dashboard");
  revalidatePath("/production/suivi-production");
}
