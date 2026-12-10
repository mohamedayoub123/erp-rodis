-- Page "Liste des clients" du Tableau de commande : bouton "Livrer" (David, ayoub, mayoub). La liste a une ligne par camion ; une ligne livree part de la
-- liste, mais sa commande reste telle quelle dans le Tableau de commande et partout ailleurs (rien n'est change dans la table commandes).
--
-- A lancer une seule fois dans Supabase (SQL Editor). Cree seulement 1 nouvelle table : aucune donnee existante n'est modifiee.
-- Tant que ce script n'est pas lance, la liste marche comme avant et le bouton Livrer n'apparait pas.

-- Une ligne livree = une ligne ici. "cle" = "commande::" + numero de la commande (un camion = une commande, ex. commande::426).
create table if not exists public.liste_clients_livres (
  cle text primary key,
  livre_par text not null,
  livre_le timestamptz not null default now()
);

-- Seul l'ERP (cle serveur) lit et ecrit cette table
alter table public.liste_clients_livres enable row level security;
