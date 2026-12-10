const CACHE_NAME = "erp-rodis-static-v1";
const STATIC_PATH_PREFIXES = ["/_next/static/", "/icons/"];

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

// Ne met en cache QUE les fichiers statiques versionnes (JS/CSS buildes,
// icones). Les pages, API et server actions passent toujours par le reseau
// - jamais de cache pour les donnees de stock/commandes, pour ne pas servir
// une version perimee ou partagee entre utilisateurs sur un meme appareil.
self.addEventListener("fetch", (event) => {
  const { request } = event;

  if (request.method !== "GET") {
    return;
  }

  const url = new URL(request.url);
  const isStaticAsset = STATIC_PATH_PREFIXES.some((prefix) => url.pathname.startsWith(prefix));

  if (!isStaticAsset) {
    return;
  }

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(request);
      if (cached) {
        return cached;
      }

      const response = await fetch(request);
      if (response.ok) {
        cache.put(request, response.clone());
      }
      return response;
    })
  );
});

// ---- Notifications sur le telephone (Web Push) ----
// Le serveur envoie {titre, corps, url, tag} chiffre ; le navigateur reveille ce fichier meme quand l'ERP est ferme, et la notification
// sonne avec le son du telephone. Elle reste affichee jusqu'a ce qu'on la touche (requireInteraction, quand le systeme le permet).
self.addEventListener("push", (event) => {
  let donnees = {};
  try {
    donnees = event.data ? event.data.json() : {};
  } catch {
    donnees = { corps: event.data ? event.data.text() : "" };
  }

  // Les pages de l'ERP ouvertes sont prevenues : elles se mettent a jour et font le son "Demande d'autorisation"
  const prevenirLesPages = self.clients
    .matchAll({ type: "window", includeUncontrolled: true })
    .then((fenetres) => fenetres.forEach((fenetre) => fenetre.postMessage({ type: "autorisations:maj", son: true })));

  event.waitUntil(
    Promise.all([
      prevenirLesPages,
      self.registration.showNotification(donnees.titre || "ERP Rodis", {
      body: donnees.corps || "",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      // Meme tag = remplacee au lieu de s'empiler ; renotify = elle sonne de nouveau
      tag: donnees.tag || "erp-rodis",
      renotify: true,
      silent: false,
      requireInteraction: true,
      vibrate: [500, 200, 500, 200, 500, 200, 900],
      data: { url: donnees.url || "/" },
      }),
    ])
  );
});

// Un clic sur la notification : la demande s'ouvre en ecran plein (Autoriser / Refuser). L'ERP deja ouvert passe devant et affiche cet
// ecran par-dessus sa page, sans la changer (une saisie en cours ne doit pas etre perdue) ; sinon l'ERP s'ouvre sur "/?demande=numero".
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const adresse = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin);
  const demande = Number(adresse.searchParams.get("demande"));

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((fenetres) => {
      const ouverte = fenetres.find((fenetre) => new URL(fenetre.url).origin === self.location.origin && "focus" in fenetre);
      if (ouverte) {
        ouverte.postMessage(demande > 0 ? { type: "autorisations:ouvrir", id: demande } : { type: "autorisations:maj" });
        return ouverte.focus();
      }
      return self.clients.openWindow(adresse.href);
    })
  );
});
