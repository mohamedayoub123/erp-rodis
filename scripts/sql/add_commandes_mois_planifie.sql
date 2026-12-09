-- PDP (Programme Directeur de Production) : le mois pour lequel chaque commande est planifiee ("aaaa-mm", par exemple
-- 2027-01). Une commande sans mois compte dans le premier mois du PDP. Tant que ce script n'est pas execute, le PDP marche
-- quand meme (toutes les commandes comptent dans le premier mois) et la liste "Mois planifie" des commandes est grisee.
alter table public.commandes
  add column if not exists mois_planifie text;

alter table public.commandes
  drop constraint if exists commandes_mois_planifie_format;
alter table public.commandes
  add constraint commandes_mois_planifie_format
  check (mois_planifie is null or mois_planifie ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
