-- Module "Eau" (Cout) : deux pages, toutes deux enregistrees PAR MOIS.
--   1. Eau - Prix                  -> cout_eau_mois  (prix d'une unite de chaque element)
--   2. Eau - Consommation par mois -> cout_eau_conso (quantites consommees dans le mois)
-- Chaque "Save" cree (ou remplace) la ligne du mois choisi ; l'historique liste
-- tous les mois enregistres et chaque ligne rouvre les valeurs de ce mois.
--
-- Remplace la table cout_eau_config (ligne unique). ATTENTION : ne PAS
-- supprimer cout_eau_config, elle sert maintenant au rapport "Eau / Base / MP
-- par type" (cle "composition_vrac", voir lib/composition-vrac-donnees.ts).
-- Aucune donnee existante n'est modifiee. Peut etre relance sans danger.
create table if not exists public.cout_eau_mois (
  annee integer not null,
  mois integer not null check (mois between 1 and 12),
  donnees jsonb not null default '{}'::jsonb,
  updated_by text,
  updated_at timestamptz not null default now(),
  primary key (annee, mois)
);

create table if not exists public.cout_eau_conso (
  annee integer not null,
  mois integer not null check (mois between 1 and 12),
  donnees jsonb not null default '{}'::jsonb,
  updated_by text,
  updated_at timestamptz not null default now(),
  primary key (annee, mois)
);

alter table public.cout_eau_mois enable row level security;
alter table public.cout_eau_conso enable row level security;
