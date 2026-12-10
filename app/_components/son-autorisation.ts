// Le son "Demande d'autorisation" quand l'ERP est OUVERT sur l'appareil d'un admin : un carillon de 3 notes, puis la voix du navigateur
// qui dit "Demande d'autorisation" deux fois. Ca marche partout ou le navigateur accepte de parler ; il peut refuser le son tant qu'on n'a
// pas touche la page (alors la notification du telephone, public/sw.js, s'affiche quand meme).
// ERP FERME : le son est celui de la notification du telephone (une page web ne peut pas imposer le sien).

// Le carillon (3 notes)
export function biper() {
  try {
    const Contexte = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Contexte) return;
    const contexte = new Contexte();
    [880, 660, 880].forEach((frequence, rang) => {
      const oscillateur = contexte.createOscillator();
      const volume = contexte.createGain();
      const debut = contexte.currentTime + rang * 0.25;
      oscillateur.frequency.value = frequence;
      volume.gain.setValueAtTime(0.25, debut);
      volume.gain.exponentialRampToValueAtTime(0.001, debut + 0.2);
      oscillateur.connect(volume).connect(contexte.destination);
      oscillateur.start(debut);
      oscillateur.stop(debut + 0.22);
    });
    window.setTimeout(() => void contexte.close(), 1500);
  } catch {
    // Pas de son possible ici
  }
}

function dire() {
  try {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    window.setTimeout(() => {
      for (let fois = 0; fois < 2; fois += 1) {
        const voix = new SpeechSynthesisUtterance("Demande d'autorisation");
        voix.lang = "fr-FR";
        voix.volume = 1;
        voix.rate = 0.95;
        window.speechSynthesis.speak(voix);
      }
    }, 900);
  } catch {
    // Pas de voix possible ici
  }
}

// Jamais deux fois de suite pour la meme demande (la notification et la lecture de la liste arrivent presque en meme temps)
let dernierSon = 0;
export function sonnerDemande() {
  const maintenant = Date.now();
  if (maintenant - dernierSon < 8000) return;
  dernierSon = maintenant;
  biper();
  dire();
}

// Bouton "Entendre le son" du menu Notifications : tout de suite, sans attendre, pour regler le volume de l'appareil
export function sonnerPourEssai() {
  dernierSon = Date.now();
  biper();
  dire();
}
