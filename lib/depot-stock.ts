export type ArticleType = "MP" | "PF";

export function stockKey(articleId: number, depotId: number) {
  return `${articleId}::${depotId}`;
}
