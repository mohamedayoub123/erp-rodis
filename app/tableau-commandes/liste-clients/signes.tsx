// Ce qu'on voit pour les deux cases de la Liste des clients, a l'ecran et dans le PDF : "Camion" = OK ou NOK ; "Declaration" = signe juste vert ou
// croix rouge. Les signes sont dessines (pas des caracteres) : ils sortent pareil sur tous les appareils et dans le PDF.

export function SigneCamion({ ok }: { ok: boolean }) {
  return <span style={{ color: ok ? "#15803d" : "#dc2626", fontWeight: 900, whiteSpace: "nowrap" }}>{ok ? "OK" : "NOK"}</span>;
}

export function SigneDeclaration({ ok, taille = 24 }: { ok: boolean; taille?: number }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={taille}
      height={taille}
      fill="none"
      stroke={ok ? "#15803d" : "#dc2626"}
      strokeWidth="4"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ display: "inline-block", verticalAlign: "middle" }}
      role="img"
      aria-label={ok ? "Oui" : "Non"}
    >
      {ok ? <path d="M4 13l5 5L20 6" /> : <path d="M6 6l12 12M18 6L6 18" />}
    </svg>
  );
}
