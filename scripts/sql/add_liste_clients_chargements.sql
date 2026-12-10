-- Page "Liste des clients" du Tableau de commande : case a cocher "Chargement aujourd'hui" (David, ayoub, mayoub). Quand la case est cochee, la ligne
-- affiche "Chargement aujourd'hui" ; le lendemain elle part toute seule de la liste, comme une ligne livree. La commande reste telle quelle dans le
-- Tableau de commande (rien n'est change dans la table commandes).
--
-- A lancer une seule fois dans Supabase (SQL Editor). Cree seulement 1 nouvelle table : aucune donnee existante n'est modifiee.
-- Tant que ce script n'est pas lance, la liste marche comme avant et la case n'apparait pas.

-- Une ligne cochee = une ligne ici. "cle" = "commande::" + numero de la commande (un camion = une commande, ex. commande::426),
-- "charge_le" = le jour du chargement (jour du Togo).
create table if not exists public.liste_clients_chargements (
  cle text primary key,
  charge_le date not null,
  charge_par text not null,
  cree_le timestamptz not null default now()
);

-- Seul l'ERP (cle serveur) lit et ecrit cette table
alter table public.liste_clients_chargements enable row level security;
