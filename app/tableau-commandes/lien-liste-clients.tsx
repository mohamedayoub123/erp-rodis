import Link from "next/link";
import { canViewPageUser, getCurrentStockUser } from "@/lib/stock-auth";

// Bouton "Liste des clients" des en-tetes du Tableau de commande : ouvre /tableau-commandes/liste-clients (tous les clients avec leur numero de proforma,
// en vert / jaune / orange selon l'etat, et la date de mise a disposition ecrite dans la Note). Affiche seulement a ceux qui ont le droit de voir cette
// page (nouvelle page : fermee par defaut, a accorder depuis Admin).
export async function LienListeClients() {
  const peutVoir = await canViewPageUser(await getCurrentStockUser(), "tableauCommandesListeClients");
  if (!peutVoir) return null;
  return (
    <Link href="/tableau-commandes/liste-clients" className="rounded-full bg-emerald-700 px-4 py-2 text-[16px] font-medium text-white">
      Liste des clients
    </Link>
  );
}
