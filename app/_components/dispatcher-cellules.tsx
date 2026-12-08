// Les 3 cellules CODE / QT CARTON / QT VRAC d'une ligne de Dispatcher (meme ordre que l'entete du tableau).
// QT CARTON reste en lecture seule (recalculee par le serveur a partir du nouveau QT VRAC), seuls CODE et
// QT VRAC se modifient. Utilise seulement par les deux composants navigateur DispatcherRowEditor, qui disent
// quelle action enregistre la correction.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

export type DispatcherRowEditorProps = {
  id: number;
  initialCode: string;
  initialQtCarton: number | null;
  initialQtVrac: number | null;
  canEdit: boolean;
};

export function DispatcherCellules({
  id,
  initialCode,
  initialQtCarton,
  initialQtVrac,
  canEdit,
  enregistrer,
}: DispatcherRowEditorProps & {
  enregistrer: (id: number, code: string, qtVrac: string) => Promise<{ erreur: string | null } | undefined>;
}) {
  const router = useRouter();
  const [code, setCode] = useState(initialCode);
  const [qtVrac, setQtVrac] = useState(initialQtVrac !== null ? String(initialQtVrac) : "");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Un article dont AUCUN membre de la famille (gamme+forme+variante) n'a
  // jamais eu de code ne peut pas en generer un automatiquement (rien a
  // incrementer) - la ligne arrive donc ici sans code, silencieusement.
  // Signale-le clairement au lieu de laisser une case vide facile a rater :
  // il faut taper le 1er code de cette famille a la main, une seule fois.
  const missingCode = !initialCode.trim();

  if (!canEdit) {
    return (
      <>
        <td
          className={`border border-slate-300 bg-white px-3 py-3 ${missingCode ? "bg-red-50 font-semibold text-red-700" : ""}`}
        >
          {initialCode || "Pas de code"}
        </td>
        <td className="border border-slate-300 bg-white px-3 py-3">
          {initialQtCarton !== null ? Math.round(initialQtCarton).toLocaleString("fr-FR") : ""}
        </td>
        <td className="border border-slate-300 bg-white px-3 py-3">
          {initialQtVrac !== null ? initialQtVrac.toLocaleString("fr-FR") : ""}
        </td>
      </>
    );
  }

  function handleSave() {
    setError(null);
    startTransition(async () => {
      try {
        const resultat = await enregistrer(id, code, qtVrac);
        if (resultat?.erreur) {
          setError(resultat.erreur);
          return;
        }
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Erreur");
      }
    });
  }

  const codeStillMissing = !code.trim();

  return (
    <>
      <td className={`border border-slate-300 bg-white px-2 py-2 ${codeStillMissing ? "bg-red-50" : ""}`}>
        <input
          type="text"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder={codeStillMissing ? "Pas de code - a taper ici" : ""}
          className={`no-print w-full min-w-[6rem] rounded-lg border px-2 py-1 text-sm outline-none focus:border-sky-400 ${
            codeStillMissing
              ? "border-red-300 font-semibold text-red-700 placeholder:text-red-400"
              : "border-slate-200"
          }`}
        />
        <span className="print-only">{initialCode}</span>
      </td>
      <td className="border border-slate-300 bg-white px-3 py-3 text-slate-500">
        {initialQtCarton !== null ? Math.round(initialQtCarton).toLocaleString("fr-FR") : ""}
      </td>
      <td className="border border-slate-300 bg-white px-2 py-2">
        <div className="no-print flex items-center gap-1">
          <input
            type="number"
            step="0.01"
            value={qtVrac}
            onChange={(e) => setQtVrac(e.target.value)}
            className="w-20 min-w-0 flex-1 rounded-lg border border-slate-200 px-2 py-1 text-sm outline-none focus:border-sky-400"
          />
          <button
            type="button"
            onClick={handleSave}
            disabled={isPending}
            className="shrink-0 rounded-lg bg-slate-900 px-2 py-1 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
          >
            {isPending ? "..." : "OK"}
          </button>
        </div>
        <span className="print-only">{initialQtVrac !== null ? initialQtVrac.toLocaleString("fr-FR") : ""}</span>
        {error ? <p className="no-print mt-1 text-xs font-medium text-red-600">{error}</p> : null}
      </td>
    </>
  );
}
