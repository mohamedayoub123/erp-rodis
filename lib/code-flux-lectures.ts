// Flux d'un code : les Transfer Orders et la production lus en base.

import type { CodeFluxTo, CodeFluxProduction, CodeFluxTestLabo } from "@/lib/production-code-flux";
import { supabaseServer } from "@/lib/supabase-server";

// Retrouve le/les Transfer Order qui ont REELLEMENT livre un (article MP,
// lot, depot) precis - uniquement via un Transfer Invoice VALIDE
// (invoice_order_lignes, le stock a vraiment bouge). Contrairement au Flux
// TO/TI (app/depots/transfer-order/flux.ts), qui repond "qu'est-ce que CE
// TO a livre" et peut donc se rabattre sur l'allocation prevue
// (transfer_order_ligne_lots) tant qu'aucun TI n'existe encore, la question
// ici est inverse : "quel TO a livre le stock que CE code a consomme" - un
// TO jamais valide n'a physiquement rien deplace, ce n'est pas une source
// reelle. Bug confirme par l'utilisateur : le repli affichait des TO
// n'ayant jamais livre le lot, juste alloue dessus sur le papier.
//
// Un numero de lot reutilise (ex: "ancien_lot" pour du stock migre sans
// vrai lot) peut avoir ete livre par plusieurs TI distincts au fil du
// temps, chacun alimentant un depot partage par plusieurs codes/programmes
// - ni la quantite livree ni le delai reservation/livraison ne permettent
// de deviner LEQUEL a precisement fourni ce code (verifie sur donnees
// reelles, aucun des deux ne colle). Le VRAI signal fiable existe deja en
// base : un Transfer Order genere depuis "Verifier Stock" (Programme par
// ligne) porte source_groupe_id_programme_ligne = programme_lignes.groupe_id
// du programme pour lequel il a ete cree - confirme sur donnees reelles
// (TO.2026.58 porte le groupe_id exact de PL183.2026, les 2 autres TO qui
// touchent le meme lot n'ont PAS ce lien, generes pour un tout autre
// programme). Priorite absolue a ce lien quand il existe ; repli sur TOUS
// les candidats reels (jamais un TO qui n'a jamais livre) uniquement s'il
// n'existe pour aucun (TO manuel, ou genere depuis un Programme MB qui n'a
// pas cette meme colonne).
export async function fetchTosPourArticleLotDepot(
  articleMpId: number,
  numeroLot: string | null,
  depotId: number,
  sourceGroupeIdProgrammeLigne: number | null
): Promise<CodeFluxTo[]> {
  const { data: lignesData } = await supabaseServer
    .from("transfer_order_lignes")
    .select("id, transfer_order_id")
    .eq("article_type", "MP")
    .eq("article_id", articleMpId);
  const ligneRows = (lignesData ?? []) as { id: number; transfer_order_id: number }[];
  if (ligneRows.length === 0) return [];
  const ligneIds = ligneRows.map((l) => l.id);
  const toIdByLigneId = new Map(ligneRows.map((l) => [l.id, l.transfer_order_id]));

  let invoiceQuery = supabaseServer
    .from("invoice_order_lignes")
    .select("transfer_order_ligne_id, invoice_order_id")
    .in("transfer_order_ligne_id", ligneIds);
  invoiceQuery = numeroLot === null ? invoiceQuery.is("numero_lot", null) : invoiceQuery.eq("numero_lot", numeroLot);
  const { data: invoiceLignesData } = await invoiceQuery;
  const invoiceRows = (invoiceLignesData ?? []) as { transfer_order_ligne_id: number; invoice_order_id: number }[];

  const toIds = new Set<number>();
  const invoiceIdsByToId = new Map<number, Set<number>>();

  if (invoiceRows.length > 0) {
    const invoiceIds = [...new Set(invoiceRows.map((r) => r.invoice_order_id))];
    const { data: invoiceOrdersData } = await supabaseServer
      .from("invoice_orders")
      .select("id")
      .in("id", invoiceIds)
      .eq("statut", "valide");
    const validInvoiceIds = new Set(((invoiceOrdersData ?? []) as { id: number }[]).map((io) => io.id));
    for (const row of invoiceRows) {
      if (!validInvoiceIds.has(row.invoice_order_id)) continue;
      const toId = toIdByLigneId.get(row.transfer_order_ligne_id);
      if (!toId) continue;
      toIds.add(toId);
      const set = invoiceIdsByToId.get(toId) ?? new Set<number>();
      set.add(row.invoice_order_id);
      invoiceIdsByToId.set(toId, set);
    }
  }

  if (toIds.size === 0) return [];

  const allInvoiceIds = [...new Set([...invoiceIdsByToId.values()].flatMap((set) => [...set]))];
  const [{ data: transferOrdersData }, { data: invoiceOrdersDetailData }] = await Promise.all([
    supabaseServer
      .from("transfer_orders")
      .select("id, depot_destination_id, date_jour, numero, statut, source_groupe_id_programme_ligne")
      .in("id", [...toIds]),
    allInvoiceIds.length > 0
      ? supabaseServer.from("invoice_orders").select("id, date_jour, numero, statut").in("id", allInvoiceIds)
      : Promise.resolve({ data: [] as { id: number; date_jour: string; numero: number | null; statut: string }[] }),
  ]);
  const invoiceById = new Map(
    ((invoiceOrdersDetailData ?? []) as { id: number; date_jour: string; numero: number | null; statut: string }[]).map((io) => [io.id, io])
  );

  const transferOrders = (transferOrdersData ?? []) as {
    id: number;
    depot_destination_id: number;
    date_jour: string;
    numero: number | null;
    statut: string;
    source_groupe_id_programme_ligne: number | null;
  }[];

  const memeSourceQueLePl = sourceGroupeIdProgrammeLigne
    ? transferOrders.filter((to) => to.source_groupe_id_programme_ligne === sourceGroupeIdProgrammeLigne)
    : [];
  const retenus = memeSourceQueLePl.length > 0 ? memeSourceQueLePl : transferOrders;

  return retenus
    .filter((to) => to.depot_destination_id === depotId)
    .map((to) => ({
      label: `TO.${to.date_jour.slice(0, 4)}.${to.numero ?? to.id}`,
      href: `/depots/transfer-order/${to.id}`,
      statut: to.statut,
      tis: [...(invoiceIdsByToId.get(to.id) ?? [])]
        .map((ioId) => invoiceById.get(ioId))
        .filter((io): io is { id: number; date_jour: string; numero: number | null; statut: string } => !!io)
        .map((io) => ({
          label: `TI.${io.date_jour.slice(0, 4)}.${io.numero ?? io.id}`,
          href: `/depots/invoice-order/${io.id}`,
          statut: io.statut,
        })),
    }));
}

// Production (Fabrication/Conditionnement/Emballage) d'un code - demande
// explicite : "qt fabrique, fabrique par qui, sur quelle machine". Interroge
// par CODE seul (pas par programme_ligne_id) car un meme code peut etre
// partage par plusieurs lignes (ex: meme article reparti sur 2 lignes
// "Programme par ligne" avec la meme cuve/lot - deja vu sur des donnees
// reelles) - chaque ligne source apparait alors comme une entree distincte
// au lieu d'etre perdue. Fabrication vient de production_rapports (seule
// table qui garde machine/preparateur - production_vrac_entries ne les a
// jamais eues) : contrairement a Conditionnement/Emballage, une ligne
// re-saisie efface donc l'ancienne machine/preparateur (meme limite deja
// connue que le bug d'ecrasement documente ailleurs - voir
// fetchDechetsByLigneCode) ; Conditionnement/Emballage viennent de
// production_carton_entries/production_emballage_entries qui gardent UNE
// ligne PAR FOURNEE avec leur propre machine/operateur, jamais ecrasees.
//
// ligneIds : quand le MEME code a ete tire sur des produits DIFFERENTS (ex : BB0360 sur "Creme PRECIOUS PERFECT 125grs" ET sur
// "CREME PRECIOUS PERFECT 250ML"), chaque produit a son propre flux : seules les lignes de programme de CE produit comptent.
// Sans ligneIds : tout ce qui porte le code (comportement d'avant).
export async function fetchProductionParCode(
  code: string,
  ligneIds?: number[]
): Promise<{ production: CodeFluxProduction; datePeremption: string | null; testLabo: CodeFluxTestLabo | null }> {
  const restreint = Boolean(ligneIds && ligneIds.length > 0);
  let rapportQuery = supabaseServer
    .from("production_rapports")
    .select(
      "vrac_fabrique, date_saisie_fabrication, date_fabrication_conditionnement, date_peremption, machine, utilisateur_fabrication, preparateur, utilisateur_test_labo, date_prise_echantillon, date_saisie_test_labo, nom_labo, disposition_qualite, sous_derogation, ph, densite, viscosite, degre_alcool, stabilite, couleur, odeur, texture, taux_humidite, pression_atmospherique, temperature_test, motif_derogation, remarque"
    )
    .eq("code", code);
  let cartonQuery = supabaseServer
    .from("production_carton_entries")
    .select("quantite, date_jour, chaine, zone, utilisateur_conditionnement, chef_ligne, chef_zone, ravitailleur, tireur")
    .eq("code", code);
  let embQuery = supabaseServer
    .from("production_emballage_entries")
    .select("quantite, date_jour, emballage_machine, emballage_operateur, emballage_chef_zone, emballage_scotcheuse")
    .eq("code", code);
  if (restreint && ligneIds) {
    rapportQuery = rapportQuery.in("programme_ligne_id", ligneIds);
    cartonQuery = cartonQuery.in("programme_ligne_id", ligneIds);
    embQuery = embQuery.in("programme_ligne_id", ligneIds);
  }
  const [{ data: rapportRows }, { data: cartonRows }, { data: embRows }] = await Promise.all([rapportQuery, cartonQuery, embQuery]);

  const rapportsData = (rapportRows ?? []) as {
    vrac_fabrique: number | null;
    date_saisie_fabrication: string | null;
    date_fabrication_conditionnement: string | null;
    date_peremption: string | null;
    machine: string | null;
    utilisateur_fabrication: string | null;
    preparateur: string | null;
    utilisateur_test_labo: string | null;
    date_prise_echantillon: string | null;
    date_saisie_test_labo: string | null;
    nom_labo: string | null;
    disposition_qualite: string | null;
    sous_derogation: boolean | null;
    ph: number | null;
    densite: number | null;
    viscosite: number | null;
    degre_alcool: number | null;
    stabilite: string | null;
    couleur: string | null;
    odeur: string | null;
    texture: string | null;
    taux_humidite: number | null;
    pression_atmospherique: number | null;
    temperature_test: number | null;
    motif_derogation: string | null;
    remarque: string | null;
  }[];

  const fabrication = rapportsData
    .filter((r) => r.vrac_fabrique !== null)
    .map((r) => ({
      quantite: Number(r.vrac_fabrique),
      // date_fabrication_conditionnement s'est revele pas fiable comme date
      // de fabrication (case parfois remplie avec la date du Conditionnement
      // qui suit, pas celle de la vraie fabrication - bug reel confirme :
      // AA4242V fabrique le 20/08 selon temps_debut_preparation/temps_
      // vidange/date_prise_echantillon test labo, ce champ affichait le
      // 21/08). date_saisie_fabrication (horodatage automatique, jamais
      // saisi a la main) est plus fiable ici.
      dateJour: r.date_saisie_fabrication,
      machine: r.machine,
      operateur: r.utilisateur_fabrication,
      // Pas de chef de ligne/zone ici : ces colonnes existent sur
      // production_rapports mais AUCUN code du formulaire Fabrication ne les
      // ecrit (verifie - seul Conditionnement les alimente, sur sa propre
      // table production_carton_entries) - les afficher ici aurait montre
      // une donnee non fiable/perimee, jamais rattachee a la vraie
      // Fabrication.
      chefLigne: null,
      chefZone: null,
      preparateur: r.preparateur,
      ravitailleur: null,
      tireur: null,
      scotcheuse: null,
    }));

  const conditionnement = (
    (cartonRows ?? []) as {
      quantite: number;
      date_jour: string | null;
      chaine: string | null;
      zone: string | null;
      utilisateur_conditionnement: string | null;
      chef_ligne: string | null;
      chef_zone: string | null;
      ravitailleur: string | null;
      tireur: string | null;
    }[]
  ).map((r) => ({
    quantite: Number(r.quantite),
    dateJour: r.date_jour,
    // Zone + chaine (ex: "B1Z1 chaine 3") - la chaine seule ne suffit pas a
    // identifier la machine (le meme nom de chaine existe sur plusieurs
    // zones), demande explicite de l'utilisateur.
    machine: [r.zone, r.chaine].filter(Boolean).join(" ") || null,
    operateur: r.utilisateur_conditionnement,
    chefLigne: r.chef_ligne,
    chefZone: r.chef_zone,
    preparateur: null,
    ravitailleur: r.ravitailleur,
    tireur: r.tireur,
    scotcheuse: null,
  }));

  const emballage = (
    (embRows ?? []) as {
      quantite: number;
      date_jour: string | null;
      emballage_machine: string | null;
      emballage_operateur: string | null;
      emballage_chef_zone: string | null;
      emballage_scotcheuse: string | null;
    }[]
  ).map((r) => ({
    quantite: Number(r.quantite),
    dateJour: r.date_jour,
    machine: r.emballage_machine,
    // Le vrai operateur physique de cette fournee (emballage_operateur),
    // pas le compte qui a saisi le rapport (utilisateur_emballage) - meme
    // distinction que preparateur/ravitailleur/tireur ci-dessus.
    operateur: r.emballage_operateur,
    // Emballage n'a pas de "chef de ligne" distinct en base, uniquement un
    // chef de zone.
    chefLigne: null,
    chefZone: r.emballage_chef_zone,
    preparateur: null,
    ravitailleur: null,
    tireur: null,
    scotcheuse: r.emballage_scotcheuse,
  }));

  const datePeremption = rapportsData.find((r) => r.date_peremption)?.date_peremption ?? null;

  const testLaboRow = rapportsData.find((r) => r.utilisateur_test_labo);
  const testLabo: CodeFluxTestLabo | null = testLaboRow
    ? {
        utilisateur: testLaboRow.utilisateur_test_labo,
        datePriseEchantillon: testLaboRow.date_prise_echantillon,
        dateSaisie: testLaboRow.date_saisie_test_labo,
        nomLabo: testLaboRow.nom_labo,
        dispositionQualite: testLaboRow.disposition_qualite,
        sousDerogation: testLaboRow.sous_derogation,
        ph: testLaboRow.ph,
        densite: testLaboRow.densite,
        viscosite: testLaboRow.viscosite,
        degreAlcool: testLaboRow.degre_alcool,
        stabilite: testLaboRow.stabilite,
        couleur: testLaboRow.couleur,
        odeur: testLaboRow.odeur,
        texture: testLaboRow.texture,
        tauxHumidite: testLaboRow.taux_humidite,
        pressionAtmospherique: testLaboRow.pression_atmospherique,
        temperatureTest: testLaboRow.temperature_test,
        motifDerogation: testLaboRow.motif_derogation,
        remarque: testLaboRow.remarque,
      }
    : null;

  return { production: { fabrication, conditionnement, emballage }, datePeremption, testLabo };
}
