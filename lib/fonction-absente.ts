// La fonction SQL n'a pas encore ete creee dans la base ?

export function fonctionAbsente(erreur: { code?: string; message: string }) {
  return (
    erreur.code === "PGRST202" ||
    erreur.code === "42883" ||
    /could not find the function|does not exist/i.test(erreur.message)
  );
}
