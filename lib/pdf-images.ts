// Fabrique un fichier PDF a partir d'images JPEG, une par page. Les pages sont toujours des A4 VERTICALES : le fichier ne
// depend d'aucun reglage d'imprimante. Fichier sans acces au navigateur ni a la base.

export type ImageDePage = { jpeg: Uint8Array; largeurPx: number; hauteurPx: number };

// A4 vertical, en points (1/72 de pouce)
const LARGEUR_A4 = 595.28;
const HAUTEUR_A4 = 841.89;

export function pdfDepuisImages(pages: ImageDePage[]): Uint8Array<ArrayBuffer> {
  const encodeur = new TextEncoder();
  const morceaux: Uint8Array[] = [];
  const positions: number[] = [];
  let taille = 0;

  const ajouter = (contenu: string | Uint8Array) => {
    const octets = typeof contenu === "string" ? encodeur.encode(contenu) : contenu;
    morceaux.push(octets);
    taille += octets.length;
  };
  // Les objets sont numerotes a partir de 1, dans l'ordre ou ils sont ecrits
  const objet = (dictionnaire: string, flux?: Uint8Array) => {
    positions.push(taille);
    ajouter(`${positions.length} 0 obj\n${dictionnaire}\n`);
    if (flux) {
      ajouter("stream\n");
      ajouter(flux);
      ajouter("\nendstream\n");
    }
    ajouter("endobj\n");
  };

  // En-tete : version, puis 4 octets hauts pour que le fichier soit traite comme binaire
  ajouter("%PDF-1.4\n%");
  ajouter(new Uint8Array([226, 227, 207, 211, 10]));

  // 1 = catalogue, 2 = liste des pages, puis 3 objets par page : la page, son dessin, son image
  const numeroDePage = (index: number) => 3 + index * 3;
  objet("<< /Type /Catalog /Pages 2 0 R >>");
  objet(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${numeroDePage(i)} 0 R`).join(" ")}] >>`);

  pages.forEach((page, index) => {
    // L'image remplit la largeur ; plus haute qu'une A4, elle est reduite pour tenir entiere
    let largeur = LARGEUR_A4;
    let hauteur = (LARGEUR_A4 * page.hauteurPx) / page.largeurPx;
    if (hauteur > HAUTEUR_A4 + 0.5) {
      hauteur = HAUTEUR_A4;
      largeur = (HAUTEUR_A4 * page.largeurPx) / page.hauteurPx;
    }
    const x = (LARGEUR_A4 - largeur) / 2;
    const y = HAUTEUR_A4 - hauteur;
    const dessin = encodeur.encode(`q ${largeur.toFixed(2)} 0 0 ${hauteur.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /Image Do Q`);
    const numero = numeroDePage(index);

    objet(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${LARGEUR_A4} ${HAUTEUR_A4}] /Resources << /XObject << /Image ${numero + 2} 0 R >> >> /Contents ${numero + 1} 0 R >>`
    );
    objet(`<< /Length ${dessin.length} >>`, dessin);
    objet(
      `<< /Type /XObject /Subtype /Image /Width ${page.largeurPx} /Height ${page.hauteurPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>`,
      page.jpeg
    );
  });

  const debutTable = taille;
  ajouter(`xref\n0 ${positions.length + 1}\n0000000000 65535 f \n`);
  for (const position of positions) ajouter(`${String(position).padStart(10, "0")} 00000 n \n`);
  ajouter(`trailer\n<< /Size ${positions.length + 1} /Root 1 0 R >>\nstartxref\n${debutTable}\n%%EOF\n`);

  const fichier = new Uint8Array(taille);
  let place = 0;
  for (const morceau of morceaux) {
    fichier.set(morceau, place);
    place += morceau.length;
  }
  return fichier;
}
