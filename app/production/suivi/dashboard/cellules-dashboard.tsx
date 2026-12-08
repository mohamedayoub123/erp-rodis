// Tableau de bord : les cellules N Lot et Produit, selon les droits et ce qui est deja commence.
import type { ChoixCodeVrac } from "@/lib/conditionnement-codes-vrac";
import type { ProgrammeLigneRow } from "../data";
import { ChangerContenanceCell } from "./changer-contenance-cell";
import { CodeVracCell } from "./code-vrac-cell";
import type { ArticleOption, DashboardData } from "./dashboard-data";
import { LotCodeCell } from "./lot-code-cell";

export function creerCellules({
  data: { articles, cartonByLigne, emballageByLigne },
  articleById,
  canEditLotCode,
  choixDisponible,
  choixDeLaLigne,
  aDesCartons,
  peutDemander,
  peutModifierCodeVrac,
  peutChangerContenance,
}: {
  data: DashboardData;
  articleById: Map<number, ArticleOption>;
  canEditLotCode: boolean;
  choixDisponible: boolean;
  choixDeLaLigne: (ligneId: number, code: string) => ChoixCodeVrac[];
  aDesCartons: (ligneId: number, code: string) => boolean;
  peutDemander: boolean;
  // "Entrer" OU "Par ligne" : les 2 saisies demandent d'avoir d'abord choisi le code vrac
  peutModifierCodeVrac: boolean;
  peutChangerContenance: boolean;
}) {
  // Un utilisateur non admin voit juste le code en texte : pas besoin d'un
  // composant client par ligne (~1000 lignes) juste pour afficher du texte.
  const renderLotCode = (ligneId: number, code: string) =>
    canEditLotCode ? <LotCodeCell key={`${ligneId}-${code}`} ligneId={ligneId} code={code} /> : code;
  const renderCodeConditionnement = (ligne: { id: number; groupe_id: number | null }, code: string) => {
    if (!choixDisponible || !ligne.groupe_id) return renderLotCode(ligne.id, code);
    const choix = choixDeLaLigne(ligne.id, code);
    if (choix.length === 0 && aDesCartons(ligne.id, code)) return renderLotCode(ligne.id, code);
    return (
      <CodeVracCell
        peutDemander={peutDemander}
        ligneId={ligne.id}
        code={code}
        choix={choix.map((c) => ({ id: c.id, codeVrac: c.codeVrac, quantite: c.quantite }))}
        peutModifier={peutModifierCodeVrac}
      />
    );
  };
  // Emballage : le numero de lot est le code vrac choisi au Conditionnement (lecture seule), sinon l'ancien code
  const renderCodeEmballage = (ligne: { id: number }, code: string) => {
    const choix = choixDeLaLigne(ligne.id, code);
    if (choix.length === 0) return renderLotCode(ligne.id, code);
    return (
      <div className="flex flex-col gap-1">
        {choix.map((c) => (
          <span key={c.id} className="w-fit rounded-full bg-sky-50 px-2 py-0.5 text-xs font-semibold text-sky-800">
            {c.codeVrac}
          </span>
        ))}
      </div>
    );
  };

  // Conditionnement : changer la contenance d'une ligne (200 / 300 / 500 ml...) = passer a un autre produit fini du MEME vrac. Propose seulement
  // tant que rien n'a ete saisi sur la ligne (le serveur controle aussi : Besoin valide, matieres reservees...).
  const articlesParVrac = new Map<number, { id: number; label: string }[]>();
  for (const article of articles) {
    if (!article.vrac_article_id) continue;
    const liste = articlesParVrac.get(article.vrac_article_id) ?? [];
    liste.push({ id: article.id, label: article.nom_article });
    articlesParVrac.set(article.vrac_article_id, liste);
  }
  for (const liste of articlesParVrac.values()) liste.sort((a, b) => a.label.localeCompare(b.label, "fr", { numeric: true }));
  const renderProduitConditionnement = (ligne: ProgrammeLigneRow, code: string) => {
    const texte = ligne.produit || "-";
    if (!peutChangerContenance || !ligne.article_id || !ligne.groupe_id) return texte;
    const vracId = articleById.get(ligne.article_id)?.vrac_article_id ?? null;
    const options = vracId ? articlesParVrac.get(vracId) ?? [] : [];
    if (options.length < 2) return texte;
    // Un lot deja commence (cartons ou emballage saisis) garde sa contenance ; les lots pas encore commences de la meme ligne peuvent changer
    // (ils passent sur une nouvelle ligne si d'autres lots de la ligne sont deja commences - le serveur controle aussi le Besoin valide).
    const lotsLigne = (ligne.numero_lot || "").split(",").map((lot) => lot.trim()).filter(Boolean);
    const commences = new Set([...(cartonByLigne.get(ligne.id) ?? []), ...(emballageByLigne.get(ligne.id) ?? [])].map((entry) => entry.code));
    if (commences.has("")) return texte;
    if (commences.has(code) || (lotsLigne.length === 0 && commences.size > 0)) return texte;
    return (
      <ChangerContenanceCell
        ligneId={ligne.id}
        produit={texte}
        articleId={ligne.article_id}
        options={options}
        code={code}
        lotsAutres={lotsLigne.filter((lot) => lot !== code)}
      />
    );
  };

  return { renderLotCode, renderCodeConditionnement, renderCodeEmballage, renderProduitConditionnement };
}

export type Cellules = ReturnType<typeof creerCellules>;
