import type { AuditRow } from "./audit-table";

// Les choix proposes dans un filtre : les valeurs presentes dans le tableau (NC et TAF).

export function buildOptions(rows: AuditRow[], key: string) {
  return [...new Set(rows.map((r) => String(r[key] ?? "")).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "fr", { sensitivity: "base" }))
    .map((label, id) => ({ id, label }));
}
