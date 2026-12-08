"use client";

import { useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";

// Referme la ligne en cours de modification une fois l'enregistrement termine.

// Doit etre un enfant du <form> pour lire son etat via useFormStatus() - des
// que "Enregistrer" finit reellement son aller-retour serveur (transition
// pending true -> false, pas juste au clic), referme le mode Modifier :
// demande explicite, on ne reste pas en edition apres avoir sauvegarde, il
// faut recliquer "Modifier" pour continuer.
export function CloseEditingWhenSaved({ onSaved }: { onSaved: () => void }) {
  const { pending } = useFormStatus();
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending) {
      onSaved();
    }
    wasPending.current = pending;
  }, [pending, onSaved]);

  return null;
}
