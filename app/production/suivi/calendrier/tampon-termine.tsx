// Tampon vert en diagonale pose sur un programme termine
export function TamponTermine({ className = "px-2 text-sm leading-6 tracking-[0.18em]" }: { className?: string }) {
  return (
    <span
      className={`pointer-events-none inline-block -rotate-12 whitespace-nowrap rounded-md border-[3px] border-double border-emerald-600 font-black uppercase text-emerald-600 ${className}`}
    >
      Terminé
    </span>
  );
}
