// Lecture des lignes tapees dans le formulaire d'une commande.

type ParsedLine = {
  article: string;
  quantite: number;
};

export function normalizeArticle(value: string) {
  return value.replace(/\u00a0/g, "").trim().toUpperCase();
}

export function parseLines(raw: string): ParsedLine[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split("|");
      if (parts.length < 2) {
        throw new Error(`Ligne invalide: ${line}`);
      }

      const article = parts[0].trim();
      const quantite = Number(parts[1].trim().replace(",", "."));

      if (!article || Number.isNaN(quantite) || quantite <= 0) {
        throw new Error(`Ligne invalide: ${line}`);
      }

      return { article, quantite };
    });
}
