import { unstable_noStore as noStore } from "next/cache";
import { BackButton } from "@/app/_components/back-button";
import { RefreshButton } from "@/app/_components/refresh-button";
import { preparerListeClients, type CommandeLue } from "@/lib/liste-clients-commandes";
import { supabaseServer } from "@/lib/supabase-server";
import { buildCommandeKey } from "../family-data";
import { ListeClients } from "./liste-clients";

// Liste de tous les clients du Tableau de commande (commandes non livrees) avec leur numero de proforma, colorees selon l'etat (BL transforme = vert,
// En cours = jaune, Stand = orange, dans cet ordre) et la date ecrite dans la ligne "Note" en haut de chaque client. Une ligne par colonne du Tableau.

const PAGE = 1000;

type LigneBrute = {
  id: number;
  client: string | null;
  statut: string | null;
  mode_chargement: string | null;
  numero_proforma: string | null;
  note_tableau_commande: string | null;
};

// Lecture paginee et ordonnee comme le Tableau (les plus anciennes d'abord : la 1ere commande d'un proforma donne client, etat et Note)
async function lireCommandes(): Promise<{ commandes: CommandeLue[]; erreur: string | null }> {
  const commandes: CommandeLue[] = [];
  for (let debut = 0; ; debut += PAGE) {
    const { data, error } = await supabaseServer
      .from("commandes")
      .select("id, client, statut, mode_chargement, numero_proforma, note_tableau_commande")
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
        note_tableau_commande: ligne.note_tableau_commande,
      });
    }
    if (lot.length < PAGE) break;
  }
  return { commandes, erreur: null };
}

export default async function ListeClientsPage() {
  noStore();
  const { commandes, erreur } = await lireCommandes();
  const lignes = preparerListeClients(commandes);

  return (
    <main className="min-h-screen bg-[#f4f6f8] px-4 py-6 text-slate-900 lg:px-6">
      <div className="mx-auto w-full max-w-5xl space-y-5">
        <section className="rounded-[1.75rem] border border-slate-200 bg-white px-6 py-5 shadow-[0_12px_30px_rgba(15,23,42,0.06)]">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.22em] text-[#b95b16]">ERP Rodis</p>
              <h1 className="mt-1 text-3xl font-medium tracking-tight">Liste des clients</h1>
              <p className="mt-2 text-sm text-slate-600">
                Toutes les commandes non livrées : BL transformé (vert), puis en cours (jaune), puis stand (orange). La date est celle écrite dans la ligne
                « Note » en haut de chaque client du Tableau de commande.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <BackButton href="/tableau-commandes" label="Retour au tableau" />
              <RefreshButton />
            </div>
          </div>
        </section>

        <section className="space-y-4 rounded-[1.75rem] border border-slate-200 bg-white px-5 py-5 shadow-[0_12px_30px_rgba(15,23,42,0.06)]">
          {erreur ? (
            <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">La liste n&apos;a pas pu être lue en entier : {erreur}</p>
          ) : null}
          <ListeClients lignes={lignes} />
        </section>
      </div>
    </main>
  );
}
