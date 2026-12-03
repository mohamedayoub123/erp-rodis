// Montre aux ADMINS (mayoub / ayoub) seulement, sur une fiche qui peut etre partagee en direct, que le direct n'est PAS actif : sans ce message,
// une fiche sans clé publique Supabase ressemble a une fiche qui ne marche pas. Les autres utilisateurs ne voient rien.
// Pas de "use client" : utilisable dans une page serveur comme dans un composant client.
export function FicheEnDirectInactif({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-900">
      Fiche en direct PAS ACTIVE : la cle publique de Supabase (NEXT_PUBLIC_SUPABASE_ANON_KEY) n&apos;est pas encore sur Vercel, ou le site n&apos;a pas
      ete redeploye depuis. Tant que ce n&apos;est pas fait, chaque ecran reste seul et la fiche marche comme avant. (Message visible seulement par les
      admins.)
    </p>
  );
}
