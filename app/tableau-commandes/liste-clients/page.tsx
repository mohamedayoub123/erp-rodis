import Link from "next/link";
import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { BoutonExportPdf } from "@/app/_components/bouton-export-pdf";
import { RefreshButton } from "@/app/_components/refresh-button";
import { preparerListeClients, repartirLignes, type CommandeLue } from "@/lib/liste-clients-commandes";
import {
  aujourdhuiTogo,
  lireChargements,
  lireClesLivrees,
  peutEcrireDispoCamion,
  peutEcrirePlanification,
  peutLivrerDansLaListe,
  SQL_LISTE_CLIENTS_CHARGEMENTS,
  SQL_LISTE_CLIENTS_LIVRES,
} from "@/lib/liste-clients-livres";
import { canWritePageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { supabaseServer } from "@/lib/supabase-server";
import { buildCommandeKey } from "../family-data";
import { BoutonExcelListe } from "./bouton-excel";
import { ListeClients } from "./liste-clients";
import { ListePdf } from "./liste-pdf";

// Liste de tous les clients du Tableau de commande (commandes non livrees) avec leur numero de proforma, colorees selon l'etat (BL transforme = vert,
// En cours = jaune, Stand = orange, dans cet ordre) et la date ecrite dans la ligne "Note" en haut de chaque client. UNE LIGNE PAR CAMION : un proforma
// de 5 camions = 5 lignes ; un camion deja livre (statut LIVREE) n'est plus lu, donc il en reste 4.
// Bouton "Livrer" (David et admins) : la ligne part de la liste, mais sa commande reste dans le Tableau de commande.

const PAGE = 1000;

type SearchParams = Promise<{ livres?: string }>;

type LigneBrute = {
  id: number;
  client: string | null;
  statut: string | null;
  mode_chargement: string | null;
  type_tc: string | null;
  numero_proforma: string | null;
  note_tableau_commande: string | null;
  commentaire: string | null;
};

// Lecture paginee et ordonnee comme le Tableau (les plus anciennes d'abord : la 1ere commande d'un proforma donne client, etat et Note)
async function lireCommandes(): Promise<{ commandes: CommandeLue[]; erreur: string | null }> {
  const commandes: CommandeLue[] = [];
  for (let debut = 0; ; debut += PAGE) {
    const { data, error } = await supabaseServer
      .from("commandes")
      .select("id, client, statut, mode_chargement, type_tc, numero_proforma, note_tableau_commande, commentaire")
      .neq("statut", "LIVREE")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(debut, debut + PAGE - 1);
    if (error) return { commandes, erreur: error.message };

    const lot = (data as LigneBrute[] | null) ?? [];
    for (const ligne of lot) {
      commandes.push({
        id: ligne.id,
        cle: buildCommandeKey(ligne),
        client: ligne.client,
        statut: ligne.statut,
        numero_proforma: ligne.numero_proforma,
        type_tc: ligne.type_tc,
        note_tableau_commande: ligne.note_tableau_commande,
        commentaire: ligne.commentaire,
      });
    }
    if (lot.length < PAGE) break;
  }
  return { commandes, erreur: null };
}

export default async function ListeClientsPage({ searchParams }: { searchParams: SearchParams }) {
  noStore();
  const params = await searchParams;
  const utilisateur = await getCurrentStockUser();
  const peutLivrer = peutLivrerDansLaListe(utilisateur);
  const peutEcrireDispo = await peutEcrireDispoCamion(utilisateur);
  // La date de mise a disposition est la Note du Tableau de commande : memes droits que pour l'ecrire la-bas
  const peutEcrireNote = await canWritePageUser(utilisateur, "commandesDetail");
  const [{ commandes, erreur }, livrees, chargements] = await Promise.all([lireCommandes(), lireClesLivrees(), lireChargements()]);
  // Livrees a la main ou chargees un jour passe : elles partent de la liste (la commande reste dans le Tableau). Chargees aujourd'hui : message sur la ligne.
  // Les lignes parties ne se voient que sur la vue "livrees" (David et admins) ; pour tous les autres elles sont simplement absentes de la liste
  const { visibles, livres } = repartirLignes(preparerListeClients(commandes), livrees.cles, chargements.jours, aujourdhuiTogo());
  const boutonActif = peutLivrer && livrees.disponible;
  const caseActive = peutLivrer && chargements.disponible;
  const modeLivres = boutonActif && String(params.livres ?? "") === "1";
  const lignesAffichees = modeLivres ? livres : visibles;
  const titre = modeLivres ? "Lignes livrées" : "Liste des clients";
  // Le PDF part chez d'autres personnes : il porte son propre nom
  const titrePdf = modeLivres ? "Point des commandes livrées" : "Point des commandes clients";
  const jour = aujourdhuiTogo().split("-").reverse();

  return (
    <>
    {/* A l'impression, l'ecran est cache : seule la liste mise en page sort (ListePdf, plus bas) */}
    <main className="no-print min-h-screen bg-[#f4f6f8] px-4 py-6 text-slate-900 lg:px-6">
      <div className="mx-auto w-full max-w-[90rem] space-y-5">
        <section className="rounded-[1.75rem] border border-slate-200 bg-white px-6 py-5 shadow-[0_12px_30px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.22em] text-[#b95b16]">ERP Rodis</p>
              <h1 className="mt-1 text-3xl font-medium tracking-tight">{titre}</h1>
              <p className="mt-2 text-sm text-slate-600">
                {modeLivres
                  ? "Les lignes que tu as marquées « livrées » : elles ne sont plus dans la liste, mais leur commande reste dans le Tableau de commande."
                  : "Une ligne par camion : un proforma de 5 camions s'écrit 5 fois. BL transformé (vert), puis en cours (jaune), puis stand (orange). Une ligne cochée « chargement aujourd'hui » part de la liste le lendemain. La date de mise à disposition est celle écrite dans la ligne « Note » en haut de chaque client du Tableau de commande : changée ici, elle change aussi dans le Tableau, pour tous les camions du même proforma. La date « Planification chargement » s’enregistre toute seule. La date « Disponibilité camion » se valide avec le bouton, puis ne se change plus sans autorisation. Les cases « Camion » (OK / NOK) et « Déclaration » (✓ vert / ✗ rouge) sont cochées par les personnes qui ont le bouton « Livrer »."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
              {modeLivres ? (
                <Link href="/tableau-commandes/liste-clients" className="rounded-full bg-slate-950 px-4 py-2 text-[16px] font-medium text-white">
                  Retour à la liste
                </Link>
              ) : (
                <BackButton href="/tableau-commandes" label="Retour au tableau" />
              )}
              <RefreshButton />
              {erreur ? null : (
                // Les deux telechargements l'un sous l'autre : cote a cote ils ecrasent le texte de l'en-tete
                <div className="flex flex-col gap-2">
                  <BoutonExportPdf nomFichier={`${titrePdf} - ${jour.join("-")}`} label="Télécharger en PDF" miseEnPage={{ bloc: ".liste-pdf", page: ".lp-page" }} />
                  <BoutonExcelListe nomFichier={`${titrePdf} - ${jour.join("-")}`} titre={titrePdf} editeLe={jour.join("/")} lignes={lignesAffichees} />
                </div>
              )}
            </div>
          </div>
        </section>

        <section className="space-y-4 rounded-[1.75rem] border border-slate-200 bg-white px-5 py-5 shadow-[0_12px_30px_rgba(15,23,42,0.06)]">
          {erreur ? (
            <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">La liste n&apos;a pas pu être lue en entier : {erreur}</p>
          ) : null}
          {peutLivrer && !chargements.disponible ? (
            <p className="rounded-2xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">
              La case « Chargement aujourd&apos;hui » sera disponible quand le script {SQL_LISTE_CLIENTS_CHARGEMENTS} aura été lancé dans Supabase.
            </p>
          ) : null}
          {peutLivrer && !livrees.disponible ? (
            <p className="rounded-2xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">
              Le bouton « Livrer » sera disponible quand le script {SQL_LISTE_CLIENTS_LIVRES} aura été lancé dans Supabase.
            </p>
          ) : null}
          <ListeClients lignes={lignesAffichees} peutLivrer={boutonActif} peutCocher={caseActive} modeLivres={modeLivres} datesModifiables={{ planification: peutEcrirePlanification(utilisateur), camion: peutEcrireDispo }} casesModifiables={peutLivrer} dispositionModifiable={peutEcrireNote} />
          {boutonActif && !modeLivres ? (
            <p className="text-sm text-slate-600">
              <Link href="/tableau-commandes/liste-clients?livres=1" className="font-bold text-slate-900 underline">
                Voir les lignes livrées ({livres.length})
              </Link>{" "}
              : elles ne sont plus dans cette liste, mais restent dans le Tableau de commande.
            </p>
          ) : null}
        </section>
      </div>
    </main>

    <ListePdf titre={titrePdf} editeLe={jour.join("/")} lignes={lignesAffichees} />
    </>
  );
}
