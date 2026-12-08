"use client";

import { useRef, useState } from "react";
import { ProduitPickerField } from "../../produit-picker-field";
import { useRestaurationBrouillon } from "@/app/_components/brouillon-formulaire";
import type { LotsVracDepotB } from "@/lib/lots-vrac-depot-b";

type Etat =
  | { statut: "aucun" }
  | { statut: "lecture" }
  | { statut: "pret"; resultat: LotsVracDepotB };

const formater = (valeur: number) => valeur.toLocaleString("fr-FR", { maximumFractionDigits: 2 });

// Fiche "+" du Conditionnement : le Produit puis le N de lot. Le N de lot ne se tape pas, il se CHOISIT parmi les lots qui ont du stock de
// vrac au Depot B pour le produit choisi (la liste est lue des que le produit est choisi). Le serveur refuse aussi un lot qui n'est pas dans
// cette liste (messageSiLotPasAuDepotB).
export function ProduitEtLotFields({
  articles,
  chargerLots,
  lotHorsListe = false,
}: {
  articles: { id: number; label: string }[];
  chargerLots: (articleId: number) => Promise<LotsVracDepotB>;
  // Compte qui peut demander une autorisation : il peut taper un lot absent de la liste (le serveur refuse, puis propose la demande)
  lotHorsListe?: boolean;
}) {
  const [etat, setEtat] = useState<Etat>({ statut: "aucun" });
  const [lot, setLot] = useState("");
  const [taper, setTaper] = useState(false);
  const zoneLot = useRef<HTMLDivElement>(null);
  useRestaurationBrouillon(zoneLot, (nomChamp, valeurs) => {
    if (nomChamp === "lot_hors_liste") setTaper(valeurs[0] === "1");
    else if (nomChamp === "numero_lot") setLot(valeurs[0] ?? "");
    else return false;
    return true;
  });
  // une lecture plus ancienne qui finit apres un nouveau choix de produit est ignoree
  const numeroLecture = useRef(0);

  function surChoixProduit(articleId: number | null) {
    const numero = ++numeroLecture.current;
    setLot("");
    if (articleId === null) {
      setEtat({ statut: "aucun" });
      return;
    }
    setEtat({ statut: "lecture" });
    chargerLots(articleId)
      .then((resultat) => {
        if (numero === numeroLecture.current) setEtat({ statut: "pret", resultat });
      })
      .catch(() => {
        if (numero === numeroLecture.current) setEtat({ statut: "pret", resultat: { ok: false, message: "Lecture du Depot B impossible, recharge la page." } });
      });
  }

  const lots = etat.statut === "pret" && etat.resultat.ok ? etat.resultat.lots : [];
  const kgParCarton = etat.statut === "pret" && etat.resultat.ok ? etat.resultat.kgParCarton : 0;

  let aide = "Choisis d'abord le produit : la liste montre les lots qui ont du stock de vrac au Depot B.";
  let aideRouge = false;
  if (etat.statut === "lecture") aide = "Lecture du stock du Depot B...";
  if (etat.statut === "pret") {
    if (!etat.resultat.ok) {
      aide = etat.resultat.message;
      aideRouge = true;
    } else if (etat.resultat.lots.length === 0) {
      aide = `Aucun lot de ce produit n'a de stock de vrac au Depot B${etat.resultat.vracNom ? ` (vrac : ${etat.resultat.vracNom})` : ""} : la fiche ne peut pas etre creee.`;
      aideRouge = true;
    } else {
      aide = `${etat.resultat.lots.length} lot${etat.resultat.lots.length > 1 ? "s" : ""} avec du stock au Depot B${etat.resultat.vracNom ? ` (vrac : ${etat.resultat.vracNom})` : ""}.`;
    }
  }

  return (
    <>
      <label className="grid gap-1 text-xs font-semibold text-slate-500">
        Produit
        <ProduitPickerField articles={articles} onSelect={(articleId) => surChoixProduit(articleId)} />
      </label>
      <div ref={zoneLot} className="grid content-start gap-1 text-xs font-semibold text-slate-500">
        <span>{taper ? "N de lot (hors liste : il faudra une autorisation)" : "N de lot (lots qui ont du stock au Depot B)"}</span>
        {/* garde par le brouillon (pas envoye au serveur) : le lot tape revient dans la bonne case */}
        {lotHorsListe ? <input type="hidden" data-brouillon-nom="lot_hors_liste" value={taper ? "1" : ""} /> : null}
        {taper ? (
          <input
            type="text"
            name="numero_lot"
            required
            value={lot}
            onChange={(event) => setLot(event.target.value.toUpperCase())}
            autoComplete="off"
            className="rounded-2xl border border-amber-300 bg-white px-4 py-3 text-sm font-normal text-slate-900 outline-none"
          />
        ) : (
        <select
          name="numero_lot"
          required
          value={lot}
          onChange={(event) => setLot(event.target.value)}
          className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-normal text-slate-900 outline-none"
        >
          <option value="">
            {etat.statut === "aucun" ? "Choisis d'abord le produit" : etat.statut === "lecture" ? "Lecture..." : lots.length === 0 ? "Aucun lot disponible" : "Choisis un lot..."}
          </option>
          {lots.map((unLot) => (
            <option key={unLot.code} value={unLot.code}>
              {unLot.code} - {formater(unLot.stockKg)} kg de vrac
              {unLot.cartonsPossibles !== null && kgParCarton > 0 ? ` (environ ${formater(unLot.cartonsPossibles)} cartons)` : ""}
              {unLot.recupereKg <= 0 ? "" : unLot.recupereKg >= unLot.stockKg - 0.01 ? " - A RECUPERER" : ` - dont ${formater(unLot.recupereKg)} kg a recuperer`}
            </option>
          ))}
        </select>
        )}
        <span className={`text-xs font-normal ${aideRouge ? "text-red-700" : "text-slate-500"}`}>{aide}</span>
        {lotHorsListe ? (
          <button
            type="button"
            onClick={() => {
              setTaper((avant) => !avant);
              setLot("");
            }}
            className="w-fit text-xs font-semibold text-amber-700 underline"
          >
            {taper ? "Revenir a la liste" : "Mon lot n'est pas dans la liste"}
          </button>
        ) : null}
      </div>
    </>
  );
}
