"use client";

import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";

// « Enregistrement... » puis « Enregistre » : doit etre un enfant du <form> pour lire son etat.

export function SavedIndicator() {
  const { pending } = useFormStatus();
  const [justSaved, setJustSaved] = useState(false);
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !pending) {
      setJustSaved(true);
      const timeout = setTimeout(() => setJustSaved(false), 2000);
      return () => clearTimeout(timeout);
    }
    wasPending.current = pending;
  }, [pending]);

  if (pending) return <span className="text-xs text-slate-400">Enregistrement...</span>;
  if (justSaved) return <span className="text-xs font-semibold text-emerald-600">✓ Enregistre</span>;
  return null;
}
