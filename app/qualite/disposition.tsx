// La disposition qualite d'une preparation (conforme, a recuperer, a detruire...).

export function dispositionQualiteLabel(value: string | null | undefined) {
  if (value === "a_recuperer") return "A recuperer";
  if (value === "a_detruire") return "A detruire";
  if (value === "non_conforme") return "Non conforme";
  return "Conforme";
}

export function DispositionBadge({ value }: { value: string | null | undefined }) {
  const className =
    value === "a_detruire" || value === "non_conforme"
      ? "bg-red-100 text-red-800"
      : value === "a_recuperer"
        ? "bg-amber-100 text-amber-800"
        : "bg-emerald-100 text-emerald-800";

  return (
    <span className={`rounded-full px-3 py-1 text-xs font-semibold ${className}`}>
      {dispositionQualiteLabel(value)}
    </span>
  );
}
