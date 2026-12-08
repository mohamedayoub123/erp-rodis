"use client";

// La case des pieces jointes d'un tableau NC / TAF.

import { useState, useTransition, useRef, useEffect } from "react";

export type AttachmentFile = { name: string; path: string };

// Couleur des statuts (colonnes select) : vert = realise/cloture, orange = en cours, rouge = en attente / pas d'action /
// non realise - voir statut-couleur.ts (partage avec les pages de detail).

const IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "bmp", "avif"]);

function isImageFile(name: string): boolean {
  const ext = name.split(".").pop()?.toLowerCase() || "";
  return IMAGE_EXTENSIONS.has(ext);
}

// Widget "pieces jointes" pour UNE colonne (ex: "N"). Gere sa propre liste de
// fichiers independamment de rowsRef/handleSave - chaque ajout/suppression
// est une vraie ecriture immediate (Storage + base), pas une modification en
// attente du bouton "Enregistrer" general. S'ouvre en cadre (modale) plutot
// qu'en liste depliee sur place - avec vignette directement visible pour les
// photos (recuperee a l'ouverture, pas au chargement de la page, pour ne pas
// generer des URLs signees pour des lignes jamais consultees).
export function AttachmentsCell({
  rowId,
  canWrite,
  initialFiles,
  createUploadSlotAction,
  confirmUploadAction,
  getFileUrlAction,
  deleteFileAction,
}: {
  rowId: number | null;
  canWrite: boolean;
  initialFiles: AttachmentFile[];
  createUploadSlotAction: (
    rowId: number,
    fileName: string
  ) => Promise<{ ok: boolean; message?: string; path?: string; signedUrl?: string }>;
  confirmUploadAction: (
    rowId: number,
    files: AttachmentFile[]
  ) => Promise<{ ok: boolean; message?: string; files?: AttachmentFile[] }>;
  getFileUrlAction: (path: string) => Promise<{ ok: boolean; url?: string; message?: string }>;
  deleteFileAction: (rowId: number, path: string) => Promise<{ ok: boolean; message?: string }>;
}) {
  const [files, setFiles] = useState(initialFiles);
  const [isOpen, setIsOpen] = useState(false);
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number } | null>(null);
  const [pendingViewUrl, setPendingViewUrl] = useState<{ url: string; name: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  // "webkitdirectory" (selection d'un dossier entier plutot que fichier par
  // fichier) n'existe pas dans les types JSX standard - on le pose a la
  // main sur l'element une fois monte. Supporte par tous les navigateurs de
  // bureau modernes (Chrome/Edge/Firefox). Le champ n'existe dans le DOM
  // que quand le cadre est ouvert (isOpen) - sans isOpen en dependance, cet
  // effet ne tournait qu'au tout premier montage du composant (isOpen
  // encore false, ref encore null) et ne se relancait jamais, donc
  // l'attribut n'etait en fait JAMAIS pose : le navigateur ouvrait un
  // selecteur de fichiers classique au lieu du selecteur de dossier.
  useEffect(() => {
    if (folderInputRef.current) {
      folderInputRef.current.setAttribute("webkitdirectory", "");
      folderInputRef.current.setAttribute("directory", "");
    }
  }, [isOpen]);

  if (!rowId) {
    return <p className="mt-1 text-[11px] text-slate-400">Enregistre la ligne pour joindre un fichier.</p>;
  }

  function handleOpen() {
    setError("");
    setIsOpen(true);
    // Vignettes des photos deja attachees, recuperees a l'ouverture du
    // cadre seulement (pas pour les fichiers deja charges - evite de
    // redemander une URL signee a chaque reouverture).
    const imageFiles = files.filter((f) => isImageFile(f.name) && !thumbnails[f.path]);
    if (imageFiles.length === 0) return;
    startTransition(async () => {
      const entries = await Promise.all(
        imageFiles.map(async (f) => {
          const result = await getFileUrlAction(f.path);
          return result.ok && result.url ? ([f.path, result.url] as const) : null;
        })
      );
      const next: Record<string, string> = {};
      for (const entry of entries) {
        if (entry) next[entry[0]] = entry[1];
      }
      if (Object.keys(next).length > 0) {
        setThumbnails((prev) => ({ ...prev, ...next }));
      }
    });
  }

  function handleUpload(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setError("");
    const allFiles = Array.from(fileList);
    setUploadProgress({ done: 0, total: allFiles.length });
    setIsOpen(true);

    startTransition(async () => {
      // Chaque fichier est envoye DIRECTEMENT au stockage Supabase depuis le
      // navigateur (lien signe obtenu via createUploadSlotAction) plutot que
      // de passer par une Server Action - les fonctions serveur Vercel
      // refusent toute requete de plus de 4.5 Mo quel que soit le reglage
      // Next.js, ce qui bloquait deja les videos et aurait fini par bloquer
      // aussi les photos les plus lourdes.
      for (const file of allFiles) {
        // Quand le fichier vient d'un dossier attache entier (input
        // webkitdirectory), webkitRelativePath garde le sous-chemin
        // ("MonDossier/sous-dossier/photo.jpg") - affiche tel quel pour
        // qu'on sache d'ou vient chaque fichier une fois tout aplati dans
        // la liste des pieces jointes. slot.path (le chemin de stockage
        // reel) reste base uniquement sur file.name, pas ce chemin.
        const displayName = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
        const slot = await createUploadSlotAction(rowId as number, file.name);
        if (!slot.ok || !slot.path || !slot.signedUrl) {
          setError(slot.message || `Erreur pendant l'envoi de "${displayName}".`);
          setUploadProgress((prev) => (prev ? { ...prev, done: prev.done + 1 } : prev));
          continue;
        }
        try {
          const response = await fetch(slot.signedUrl, {
            method: "PUT",
            headers: { "Content-Type": file.type || "application/octet-stream" },
            body: file,
          });
          if (!response.ok) {
            setError(`Erreur pendant l'envoi de "${displayName}".`);
            setUploadProgress((prev) => (prev ? { ...prev, done: prev.done + 1 } : prev));
            continue;
          }

          // Enregistre CE fichier tout de suite, un par un, au lieu
          // d'attendre que TOUS les fichiers soient envoyes avant de tout
          // enregistrer d'un coup - avec un gros dossier (beaucoup de
          // fichiers, envoi long), une interruption en cours de route
          // (fermeture d'onglet, coupure reseau) perdait alors TOUT ce qui
          // avait deja ete envoye faute d'avoir ete confirme cote base.
          const uploadedFile: AttachmentFile = { name: displayName, path: slot.path };
          const result = await confirmUploadAction(rowId as number, [uploadedFile]);
          if (!result.ok) {
            setError(result.message || `Erreur pendant l'enregistrement de "${displayName}".`);
          } else {
            setFiles((prev) => [...prev, uploadedFile]);
            if (isImageFile(uploadedFile.name)) {
              const urlResult = await getFileUrlAction(uploadedFile.path);
              if (urlResult.ok && urlResult.url) {
                const thumbnailUrl = urlResult.url;
                setThumbnails((prev) => ({ ...prev, [uploadedFile.path]: thumbnailUrl }));
              }
            }
          }
        } catch {
          setError(`Erreur pendant l'envoi de "${displayName}".`);
        }
        setUploadProgress((prev) => (prev ? { ...prev, done: prev.done + 1 } : prev));
      }

      setUploadProgress(null);
      if (inputRef.current) inputRef.current.value = "";
      if (folderInputRef.current) folderInputRef.current.value = "";
    });
  }

  function handleView(path: string, name: string) {
    setError("");
    setPendingViewUrl(null);
    // Ouvre l'onglet tout de suite (dans le clic, pendant que le navigateur
    // considere encore que c'est un geste de l'utilisateur) puis le
    // redirige une fois l'URL signee recuperee - sinon un "window.open"
    // appele APRES un await est bloque silencieusement par le navigateur
    // (bloqueur de popup), meme si l'action vient bien d'un vrai clic.
    // PAS de "noopener" dans les options : il fait renvoyer null a window.open meme quand l'onglet s'ouvre (onglet vide jamais
    // redirige + faux message "bloque"). Le lien avec cette page est coupe a la main juste apres.
    const win = window.open("", "_blank");
    if (win) win.opener = null;
    startTransition(async () => {
      const result = await getFileUrlAction(path);
      if (!result.ok || !result.url) {
        setError(result.message || "Fichier introuvable.");
        win?.close();
        return;
      }
      if (win) {
        win.location.href = result.url;
      } else {
        // Le navigateur a bloque l'ouverture de l'onglet - on ne navigue
        // JAMAIS dans l'onglet actuel a sa place (ca ferait perdre la page
        // ERP en cours, sans moyen simple d'y revenir). On propose a la
        // place un vrai lien cliquable : un clic direct dessus passe
        // toujours, meme quand un window.open programmatique est bloque.
        setPendingViewUrl({ url: result.url, name });
      }
    });
  }

  function handleDelete(path: string) {
    if (!window.confirm("Supprimer ce fichier ? Cette action est definitive.")) return;
    setError("");
    startTransition(async () => {
      const result = await deleteFileAction(rowId as number, path);
      if (!result.ok) {
        setError(result.message || "Erreur pendant la suppression.");
        return;
      }
      setFiles((prev) => prev.filter((f) => f.path !== path));
    });
  }

  return (
    <div className="mt-1">
      <button
        type="button"
        onClick={handleOpen}
        className="text-[11px] font-semibold text-violet-700 hover:underline"
      >
        {uploadProgress
          ? `⏳ Envoi ${uploadProgress.done}/${uploadProgress.total}...`
          : `📎 ${files.length > 0 ? `${files.length} fichier${files.length > 1 ? "s" : ""}` : "Joindre"}`}
      </button>
      {isOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setIsOpen(false)}
        >
          <div
            className="max-h-[88vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-xl font-semibold text-slate-800">Pieces jointes</h3>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="text-2xl leading-none text-slate-400 hover:text-slate-700"
                aria-label="Fermer"
              >
                ✕
              </button>
            </div>
            {uploadProgress ? (
              <div className="mb-4 rounded-lg border border-violet-200 bg-violet-50 px-4 py-3">
                <p className="text-sm font-semibold text-violet-800">
                  Envoi en cours : {uploadProgress.done} / {uploadProgress.total} fichier
                  {uploadProgress.total > 1 ? "s" : ""}
                </p>
                <p className="mt-1 text-xs text-violet-700">
                  Ne ferme pas cette page tant que l&apos;envoi n&apos;est pas termine.
                </p>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-violet-100">
                  <div
                    className="h-full rounded-full bg-violet-600 transition-all"
                    style={{
                      width: `${uploadProgress.total > 0 ? Math.round((uploadProgress.done / uploadProgress.total) * 100) : 0}%`,
                    }}
                  />
                </div>
              </div>
            ) : null}
            {files.length === 0 ? (
              <p className="text-base text-slate-400">Aucun fichier attache.</p>
            ) : (
              <div className="grid gap-3">
                {files.map((file) => (
                  <div key={file.path} className="flex items-center gap-3 rounded-lg border border-slate-200 p-3">
                    {isImageFile(file.name) ? (
                      thumbnails[file.path] ? (
                        <button
                          type="button"
                          onClick={() => handleView(file.path, file.name)}
                          disabled={isPending}
                          className="shrink-0 disabled:opacity-60"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={thumbnails[file.path]}
                            alt={file.name}
                            className="h-20 w-20 rounded-lg object-cover"
                          />
                        </button>
                      ) : (
                        <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-sm text-slate-400">
                          ...
                        </div>
                      )
                    ) : (
                      <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-3xl">
                        📄
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => handleView(file.path, file.name)}
                      disabled={isPending}
                      className="flex-1 truncate text-left text-base text-sky-700 hover:underline disabled:opacity-60"
                      title={file.name}
                    >
                      {file.name}
                    </button>
                    {canWrite ? (
                      <button
                        type="button"
                        onClick={() => handleDelete(file.path)}
                        disabled={isPending}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xl font-bold text-red-600 hover:bg-red-50 disabled:opacity-60"
                        title="Supprimer ce fichier"
                      >
                        x
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
            {canWrite ? (
              <div className="mt-4 flex flex-col gap-3">
                <label className="text-sm text-slate-600">
                  <span className="block font-semibold text-slate-500">Fichiers</span>
                  <input
                    ref={inputRef}
                    type="file"
                    multiple
                    onChange={(e) => handleUpload(e.target.files)}
                    disabled={isPending}
                    className="mt-1"
                  />
                </label>
                <label className="text-sm text-slate-600">
                  <span className="block font-semibold text-slate-500">Ou un dossier entier</span>
                  <input
                    ref={folderInputRef}
                    type="file"
                    multiple
                    onChange={(e) => handleUpload(e.target.files)}
                    disabled={isPending}
                    className="mt-1"
                  />
                </label>
              </div>
            ) : null}
            {pendingViewUrl ? (
              <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                Le navigateur a bloque l&apos;ouverture automatique du nouvel onglet -{" "}
                <a
                  href={pendingViewUrl.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold underline"
                  onClick={() => setPendingViewUrl(null)}
                >
                  clique ici pour ouvrir &quot;{pendingViewUrl.name}&quot;
                </a>
                .
              </p>
            ) : null}
            {error ? <p className="mt-3 text-sm font-semibold text-red-700">{error}</p> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
