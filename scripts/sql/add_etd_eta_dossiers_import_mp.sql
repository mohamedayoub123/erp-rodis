-- ETD (depart prevu) et ETA (arrivee prevue) d'un dossier Import MP : mois et annee saisis a la main sur la liste Import.
-- Enregistres au 1er du mois.
--
-- A lancer une seule fois dans Supabase (SQL Editor). Ajoute 2 colonnes vides : aucune donnee existante n'est modifiee.
-- Tant que ce script n'est pas lance, la page Import MP fonctionne comme avant (les colonnes ne peuvent pas etre remplies).
alter table public.dossiers_import_mp_statut
  add column if not exists etd date,
  add column if not exists eta date;
