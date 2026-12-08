-- Mode de transport d'un dossier Import MP (page Import MP) : Conteneur, Camion, Avion ou Local.
--
-- A lancer une seule fois dans Supabase (SQL Editor). Ajoute une colonne vide : aucune donnee existante n'est modifiee.
-- Tant que ce script n'est pas lance, la page Import MP fonctionne comme avant (la colonne ne peut pas etre remplie).
alter table public.dossiers_import_mp_statut
  add column if not exists mode_transport text
  check (mode_transport in ('Conteneur', 'Camion', 'Avion', 'Local'));
