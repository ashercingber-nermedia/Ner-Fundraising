-- A team's goal is optional: with no goal, the page shows only what was raised.
alter table public.teams alter column goal drop not null;
