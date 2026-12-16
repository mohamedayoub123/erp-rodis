import { construireClasseurMachines, type ArticleExcel, type MachineExcel, type ProduitDeMachine } from "@/lib/classeur-machines";
import { machinesIdentiquesDisponible } from "@/lib/machines-identiques";
import { canViewPageUser, getCurrentStockUser } from "@/lib/stock-auth";
import { supabaseServer } from "@/lib/supabase-server";

// Telechargement de l'Excel "toutes les machines" (meme droit que la page Equipements : "machines"). Une route ne passe pas par la mise en page
// de l'ERP : la connexion est donc verifiee ici.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const PAGE = 1000;

// Toute la table, par paquets ; une erreur de lecture arrete tout (pas de fichier a moitie vide)
async function toutLire<T>(table: string, colonnes: string): Promise<T[]> {
  const lignes: T[] = [];
  for (let debut = 0; ; debut += PAGE) {
    const { data, error } = await supabaseServer.from(table).select(colonnes).order("id", { ascending: true }).range(debut, debut + PAGE - 1);
    if (error) throw new Error(`${table} : ${error.message}`);
    const paquet = (data ?? []) as unknown as T[];
    lignes.push(...paquet);
    if (paquet.length < PAGE) return lignes;
  }
}

export async function GET() {
  const utilisateur = await getCurrentStockUser();
  if (!utilisateur || !(await canViewPageUser(utilisateur, "machines"))) {
    return new Response("Acces refuse.", { status: 403 });
  }

  try {
    const colonnes = "id, nom, zone, type, type_produit, capacite_min, capacite_max";
    const identiques = await machinesIdentiquesDisponible();
    const [machines, liens, articles] = await Promise.all([
      toutLire<MachineExcel>("machines", identiques ? `${colonnes}, groupe_identique_id` : colonnes),
      toutLire<ProduitDeMachine>("machine_produits", "machine_id, article_id, temps_minutes, capacite, capacite_min, capacite_max"),
      toutLire<ArticleExcel>("articles", "id, nom_article, type_article"),
    ]);
    // Le Togo est a UTC+0 : la date du serveur est celle du Togo
    const edite = new Date().toISOString().slice(0, 10).split("-").reverse().join("/");
    const contenu = await construireClasseurMachines(machines, liens, articles, edite).xlsx.writeBuffer();
    return new Response(new Uint8Array(contenu as ArrayBuffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="Machines - produits et capacites - ${edite.replaceAll("/", "-")}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (erreur) {
    console.error("Excel des machines impossible :", erreur);
    return new Response("Impossible de creer le fichier Excel.", { status: 500 });
  }
}
