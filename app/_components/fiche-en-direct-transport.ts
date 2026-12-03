import type { Message, OptionsTransport, Presence, Transport } from "./fiche-en-direct-moteur";

// Transport "reel" de la fiche en direct : Supabase Realtime (Broadcast + Presence). Rien n'est ecrit dans la base : les messages passent
// seulement par le canal, tant que la fiche est ouverte. La salle porte un nom impossible a deviner (voir lib/fiche-direct-salle.ts).
// Charge a la demande (import dynamique) : les pages sans fiche en direct ne telechargent rien de plus.
export async function ouvrirTransportSupabase(options: OptionsTransport): Promise<Transport> {
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient(options.url, options.cle, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    realtime: { params: { eventsPerSecond: 40 } },
  });
  const canal = client.channel(`fiche-direct:${options.salle}`, {
    config: { broadcast: { self: false, ack: false }, presence: { key: options.moi.id, enabled: true } },
  });
  let ferme = false;

  canal.on("broadcast", { event: "m" }, ({ payload }) => {
    if (!ferme && payload && typeof payload === "object") options.surMessage(payload as Message);
  });
  canal.on("presence", { event: "sync" }, () => {
    if (ferme) return;
    const presents: Presence[] = [];
    for (const liste of Object.values(canal.presenceState<Presence>())) {
      for (const entree of liste) presents.push({ id: entree.id, utilisateur: entree.utilisateur });
    }
    options.surPresence(presents);
  });
  canal.subscribe((statut) => {
    if (ferme) return;
    if (statut === "SUBSCRIBED") {
      options.surStatut("direct");
      // Une seule fois par connexion : a chaque (re)connexion on se declare de nouveau
      void canal.track({ id: options.moi.id, utilisateur: options.moi.utilisateur });
    } else if (statut === "CHANNEL_ERROR" || statut === "TIMED_OUT" || statut === "CLOSED") {
      options.surStatut("coupe");
    }
  });

  return {
    envoyer(message) {
      if (ferme) return;
      void canal.send({ type: "broadcast", event: "m", payload: message }).catch(() => undefined);
    },
    fermer() {
      ferme = true;
      // Quitter le canal retire tout de suite la personne de la liste des presents chez les autres
      void client.removeChannel(canal);
    },
  };
}
