import { cache } from "react";
import { supabaseServer } from "@/lib/supabase-server";

// Mois planifie d'une commande (PDP). La colonne est creee par scripts/sql/add_commandes_mois_planifie.sql : tant que ce SQL n'est pas
// execute, elle n'est ni lue ni ecrite (une colonne absente ferait echouer toute la lecture des commandes).
export const SQL_MOIS_PLANIFIE = "scripts/sql/add_commandes_mois_planifie.sql";

export const moisPlanifieDisponible = cache(async (): Promise<boolean> => {
  const { error } = await supabaseServer.from("commandes").select("mois_planifie").limit(1);
  return !error;
});
