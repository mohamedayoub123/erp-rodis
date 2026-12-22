"use client";

import { useState } from "react";
import { useProduitVisible } from "./filtre-produit";

// Clic sur une ligne = allume/eteint un surlignage fort qui ecrase la
// couleur de fond de chaque cellule (peu importe si elle etait deja jaune
// "manque", verte "bl transforme"...) - purement visuel, cote client, ne
// persiste pas au rechargement (sert juste a suivre ou on en est en
// parcourant un tableau tres long).
// La ligne est seulement cachee (pas retiree) quand elle ne correspond pas a
// "Chercher un produit" : le surlignage reste quand on efface le filtre.
export function HighlightableRow({ produit, children }: { produit: string; children: React.ReactNode }) {
  const [active, setActive] = useState(false);
  const visible = useProduitVisible();

  return (
    <tr
      hidden={!visible(produit)}
      onClick={() => setActive((prev) => !prev)}
      className={`cursor-pointer ${active ? "[&>td]:!bg-blue-200 [&>td]:!text-blue-950" : ""}`}
    >
      {children}
    </tr>
  );
}
