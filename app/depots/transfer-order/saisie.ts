// Lecture des champs des formulaires du Transfer Order.

import type { ArticleType } from "./stock-lots";

export function parseArticleType(raw: FormDataEntryValue | undefined): ArticleType {
  return raw === "PF" ? "PF" : "MP";
}
