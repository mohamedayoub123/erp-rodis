-- Emballage : quand une ligne a plusieurs codes vrac (Dashboard > Conditionnement), le Dashboard montre une ligne par code vrac.
-- Cette colonne note le code vrac de chaque saisie d'emballage (id du choix dans conditionnement_codes_vrac).
-- Sans danger : ajoute une colonne vide, aucune donnee existante n'est modifiee. Peut etre relance.
alter table public.production_emballage_entries add column if not exists choix_vrac_id bigint;

notify pgrst, 'reload schema';
