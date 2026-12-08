// Nettoyage de ce qui est tape dans les pages du cout de l'eau.

export function nombreValide(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value.replace(",", ".").trim()) : Number(value);
  return value !== null && value !== "" && value !== undefined && Number.isFinite(n) && n >= 0 ? n : null;
}

export function texteNettoye(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}
