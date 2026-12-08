// Lecture des charges de l'usine et des tarifs des carburants pour la periode du rapport (lecture seule).

import { supabaseServer } from "@/lib/supabase-server";
import { NUMERIC_FIELDS } from "@/app/charges/fields";
import { calculerCharges, chargesVides, type ChargesPeriode, type LigneCharges, type LignePrixCarburant } from "@/lib/charges-periode";

export async function lireChargesPeriode(dateDebut: string, dateFin: string): Promise<ChargesPeriode> {
  const premiere = Number(dateDebut.slice(0, 4));
  const derniere = Number(dateFin.slice(0, 4));
  try {
    const [charges, prix] = await Promise.all([
      supabaseServer
        .from("charges_usine")
        .select(["annee", "mois", ...NUMERIC_FIELDS.map((champ) => champ.key)].join(", "))
        .gte("annee", premiere)
        .lte("annee", derniere),
      supabaseServer.from("prix_carburant").select("annee, mois, prix_gaz, prix_essence, prix_gasoil").gte("annee", premiere).lte("annee", derniere),
    ]);
    const erreur = charges.error ?? prix.error;
    if (erreur) return chargesVides(erreur.message);
    return calculerCharges(
      dateDebut,
      dateFin,
      (charges.data ?? []) as unknown as LigneCharges[],
      (prix.data ?? []) as unknown as LignePrixCarburant[]
    );
  } catch (erreur) {
    return chargesVides(erreur instanceof Error ? erreur.message : "lecture impossible");
  }
}
