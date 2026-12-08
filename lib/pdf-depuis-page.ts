// Navigateur seulement : transforme une mise en page PDF de l'ERP (un bloc contenant des pages) en fichier PDF telechargeable,
// sans fenetre d'impression. Chaque page est dessinee en image (SVG, puis canvas), puis rangee dans une A4 verticale.
// Les styles de la mise en page doivent etre dans une balise <style> du bloc : la feuille de style de l'ERP n'est pas reprise.

import { pdfDepuisImages, type ImageDePage } from "@/lib/pdf-images";

// A4 vertical a l'ecran (96 points par pouce)
const LARGEUR = 794;
const HAUTEUR = 1123;
// 2,5 fois la taille ecran : le texte reste net en zoomant et a l'impression
const FINESSE = 2.5;

// Les remises a zero de l'ERP sur lesquelles la mise en page compte
const REMISE_A_ZERO = `
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; border: 0 solid; }
b, strong { font-weight: bolder; }
small { font-size: 80%; }
`;

const pourXml = (texte: string) => texte.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function enAdresseDonnees(adresse: string) {
  const reponse = await fetch(adresse);
  if (!reponse.ok) throw new Error(`Police introuvable : ${reponse.status}`);
  const contenu = await reponse.blob();
  return new Promise<string>((resoudre, rejeter) => {
    const lecteur = new FileReader();
    lecteur.onload = () => resoudre(String(lecteur.result));
    lecteur.onerror = () => rejeter(lecteur.error);
    lecteur.readAsDataURL(contenu);
  });
}

// Les @font-face de la police du bloc, avec le fichier de police inclus (l'image n'a pas le droit d'aller le chercher)
async function policesIncluses(famille: string) {
  const nom = (valeur: string) => valeur.trim().replace(/^["']|["']$/g, "");
  const premiere = nom(famille.split(",")[0] ?? "");
  const regles: Promise<string>[] = [];

  for (const feuille of Array.from(document.styleSheets)) {
    let contenu: CSSRuleList;
    try {
      contenu = feuille.cssRules;
    } catch {
      continue; // feuille d'un autre site : illisible
    }
    for (const regle of Array.from(contenu)) {
      if (!(regle instanceof CSSFontFaceRule) || nom(regle.style.getPropertyValue("font-family")) !== premiere) continue;
      const fichier = regle.cssText.match(/url\(["']?([^"')]+)["']?\)/)?.[1];
      if (!fichier) continue;
      const adresse = new URL(fichier, feuille.href ?? location.href).href;
      regles.push(enAdresseDonnees(adresse).then((donnees) => regle.cssText.replace(/url\(["']?[^"')]+["']?\)/, `url("${donnees}")`)));
    }
  }
  // Police impossible a lire : le PDF sort avec la police du poste
  const resultats = await Promise.allSettled(regles);
  return resultats.map((r) => (r.status === "fulfilled" ? r.value : "")).join("\n");
}

// Hauteur de chaque page : celle d'une A4, ou plus si son contenu deborde (un long tableau)
async function hauteursDesPages(bloc: HTMLElement, selecteurPage: string) {
  const copie = bloc.cloneNode(true) as HTMLElement;
  copie.classList.remove("print-only");
  copie.setAttribute("data-mesure", "");
  copie.style.cssText = "position:fixed;left:-10000px;top:0;width:210mm;";
  const style = document.createElement("style");
  style.textContent = `[data-mesure] ${selecteurPage} { min-height: 0 !important; height: auto !important; }`;
  copie.appendChild(style);
  document.body.appendChild(copie);
  try {
    await document.fonts.ready;
    // Rapport hauteur / largeur : juste meme avec le zoom "Taille" de l'ERP
    return Array.from(copie.querySelectorAll<HTMLElement>(selecteurPage)).map((page) =>
      Math.max(HAUTEUR, Math.ceil((page.scrollHeight / page.offsetWidth) * LARGEUR))
    );
  } finally {
    copie.remove();
  }
}

async function dessinerPage(svg: string, hauteur: number): Promise<ImageDePage> {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  // La police incluse n'est pas toujours prete au premier instant
  await new Promise((resoudre) => setTimeout(resoudre, 150));

  const toile = document.createElement("canvas");
  toile.width = Math.round(LARGEUR * FINESSE);
  toile.height = Math.round(hauteur * FINESSE);
  const contexte = toile.getContext("2d");
  if (!contexte) throw new Error("Dessin impossible");
  contexte.fillStyle = "#ffffff";
  contexte.fillRect(0, 0, toile.width, toile.height);
  contexte.drawImage(image, 0, 0, toile.width, toile.height);

  const jpeg = await new Promise<Blob | null>((resoudre) => toile.toBlob(resoudre, "image/jpeg", 0.92));
  if (!jpeg) throw new Error("Image impossible");
  return { jpeg: new Uint8Array(await jpeg.arrayBuffer()), largeurPx: toile.width, hauteurPx: toile.height };
}

export async function pdfDesPages(bloc: HTMLElement, selecteurPage: string): Promise<Blob> {
  const police = getComputedStyle(bloc).fontFamily;
  const polices = await policesIncluses(police);
  const styles = Array.from(bloc.querySelectorAll("style"))
    .map((style) => style.textContent ?? "")
    .join("\n");
  const classes = Array.from(bloc.classList)
    .filter((classe) => classe !== "print-only")
    .join(" ");
  const hauteurs = await hauteursDesPages(bloc, selecteurPage);
  const pages = Array.from(bloc.querySelectorAll<HTMLElement>(selecteurPage));
  if (pages.length === 0) throw new Error("Aucune page a mettre dans le PDF");

  const images: ImageDePage[] = [];
  for (const [index, page] of pages.entries()) {
    const hauteur = hauteurs[index] ?? HAUTEUR;
    const css = `${polices}\n${REMISE_A_ZERO}\n${styles}\n${selecteurPage} { width: ${LARGEUR}px; height: ${hauteur}px !important; min-height: 0 !important; }`;
    const contenu = new XMLSerializer().serializeToString(page);
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${LARGEUR * FINESSE}" height="${hauteur * FINESSE}" viewBox="0 0 ${LARGEUR} ${hauteur}">` +
      `<foreignObject x="0" y="0" width="${LARGEUR}" height="${hauteur}">` +
      `<div xmlns="http://www.w3.org/1999/xhtml" class="${pourXml(classes)}" style="width:${LARGEUR}px;height:${hauteur}px;background:#fff;font-family:${pourXml(police)}">` +
      `<style>${pourXml(css)}</style>${contenu}</div></foreignObject></svg>`;
    images.push(await dessinerPage(svg, hauteur));
  }

  return new Blob([pdfDepuisImages(images)], { type: "application/pdf" });
}
