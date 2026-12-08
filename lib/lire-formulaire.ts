// Lecture des champs d'un formulaire envoye a une action serveur : champ vide ou illisible = null.

// Nombre : accepte la virgule decimale.
export function parseOptionalNumber(formData: FormData, name: string) {
  const raw = String(formData.get(name) || "").trim().replace(",", ".");
  if (!raw) return null;
  const value = Number(raw);
  return Number.isNaN(value) ? null : value;
}

// Texte sans les espaces autour.
export function parseOptionalText(formData: FormData, name: string): string | null {
  const raw = String(formData.get(name) || "").trim();
  return raw || null;
}

// Comme parseOptionalNumber mais a partir de la valeur deja lue (formData.get / getAll), et un nombre
// infini compte comme illisible.
export function toNumberOrNull(value: FormDataEntryValue | null) {
  const trimmed = String(value ?? "").trim().replace(",", ".");
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}
