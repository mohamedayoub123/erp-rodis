// FICHE EN DIRECT - partie "regles" (sans ecran, sans reseau) : qui gagne quand deux personnes changent le meme champ, quels champs ont change,
// qui repond quand quelqu'un ouvre la fiche. Le composant (fiche-en-direct.tsx) et le transport (fiche-en-direct-transport.ts) s'en servent.

// Etat d'un formulaire : nom du champ -> valeur(s). Meme forme que le brouillon (brouillon-formulaire.tsx).
export type Champs = Record<string, string[]>;

// Qui est sur la fiche. Une seule fois par personne : changer la presence plusieurs fois laisse des traces fantomes chez les autres
// (la personne semble rester apres son depart), donc le champ en cours passe par un message "focus", pas par la presence.
export type Presence = { id: string; utilisateur: string };

export type Message =
  // Le champ ou j'ecris maintenant (null = plus aucun)
  | { type: "focus"; de: string; libelle: string | null }
  // Un champ a change chez quelqu'un
  | { type: "champ"; de: string; nom: string; valeurs: string[]; t: number }
  // Quelqu'un vient d'ouvrir la fiche : "montrez-moi ce que vous avez"
  | { type: "hello"; de: string; ts: number }
  // Reponse du plus ancien present : tout ce qu'il voit, champ par champ
  | { type: "etat"; de: string; pour: string; champs: Record<string, { valeurs: string[]; t: number }> }
  // Quelqu'un vient d'appuyer sur Enregistrer
  | { type: "envoye"; de: string; utilisateur: string };

export type Statut = "connexion" | "direct" | "coupe";

export type OptionsTransport = {
  url: string;
  cle: string;
  salle: string;
  moi: Presence;
  surMessage: (message: Message) => void;
  surPresence: (presents: Presence[]) => void;
  surStatut: (statut: Statut) => void;
};

export type Transport = {
  envoyer: (message: Message) => void;
  fermer: () => void;
};

export function memesValeurs(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  const x = a ?? [];
  const y = b ?? [];
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return false;
  return true;
}

// Les champs dont la valeur n'est pas la meme dans les deux photos (un champ qui a disparu = liste vide : ex. un casier decoche)
export function champsChanges(avant: Champs, apres: Champs): string[] {
  const noms = new Set([...Object.keys(avant), ...Object.keys(apres)]);
  return [...noms].filter((nom) => !memesValeurs(avant[nom], apres[nom]));
}

// Quand deux ouvrent la fiche en meme temps, UN SEUL repond a l'autre : le plus ancien (heure d'ouverture, puis identifiant). Les deux comparent
// les memes deux nombres, donc ils arrivent toujours a la meme reponse, meme si l'horloge d'un appareil est decalee.
export function estPlusAncien(moi: { ts: number; id: string }, autre: { ts: number; id: string }): boolean {
  if (moi.ts !== autre.ts) return moi.ts < autre.ts;
  return moi.id < autre.id;
}

// Version de chaque champ : horloge logique (Lamport). Le plus recent gagne ; a egalite, l'identifiant le plus grand (meme resultat chez tous).
export class VersionsChamps {
  private horloge = 0;
  private readonly versions = new Map<string, { t: number; de: string }>();

  constructor(private readonly moi: string) {}

  // Je viens de changer ce champ : nouvelle version
  local(nom: string): number {
    this.horloge += 1;
    this.versions.set(nom, { t: this.horloge, de: this.moi });
    return this.horloge;
  }

  version(nom: string): number {
    return this.versions.get(nom)?.t ?? 0;
  }

  // Un autre a change ce champ : true si son changement l'emporte (et alors on garde sa version)
  accepter(nom: string, t: number, de: string, forcer = false): boolean {
    this.horloge = Math.max(this.horloge, t);
    const actuelle = this.versions.get(nom) ?? { t: 0, de: "" };
    const gagne = forcer || t > actuelle.t || (t === actuelle.t && de > actuelle.de);
    if (gagne) this.versions.set(nom, { t, de });
    return gagne;
  }
}
