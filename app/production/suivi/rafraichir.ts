// Les pages du suivi de production a rafraichir apres une ecriture.

import { revalidatePath } from "next/cache";
import { planifierSynchroVrac } from "@/lib/vrac-stock-depot-b";

export function revalidateSuiviPages() {
  revalidatePath("/production/suivi");
  revalidatePath("/production/suivi/dashboard");
  revalidatePath("/production/suivi/calendrier");
  revalidatePath("/production/suivi/en-cours");
  revalidatePath("/production/suivi-production");
  revalidatePath("/production/rapport/ecarts");
  // Cartons ajoutes / supprimes, ligne supprimee, code renomme : le stock de vrac du Depot B se recalcule apres la reponse
  planifierSynchroVrac();
}
