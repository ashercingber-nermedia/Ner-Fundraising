-- Links that never die: a campaign or team keeps every web address it ever had.
-- Renaming a team or changing a campaign's /c/ address saves the old one here,
-- and the site sends old links to the current page.
alter table public.campaigns add column if not exists old_slugs text[] not null default '{}';
alter table public.teams add column if not exists old_slugs text[] not null default '{}';

-- Same rule as teamSlug() in src/lib/team.js (accents are simply dropped here).
create or replace function private.team_slug(name text) returns text language sql immutable set search_path = '' as $$
  select coalesce(nullif(trim(both '-' from regexp_replace(lower(coalesce(name, '')), '[^a-z0-9]+', '-', 'g')), ''), 'team')
$$;

create or replace function private.keep_old_campaign_slug() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.slug is distinct from new.slug and old.slug is not null then
    new.old_slugs := array(select distinct s from unnest(coalesce(new.old_slugs, '{}') || old.slug) s where s is distinct from new.slug);
  end if;
  return new;
end $$;
drop trigger if exists campaigns_keep_old_slug on public.campaigns;
create trigger campaigns_keep_old_slug before update of slug on public.campaigns
  for each row execute function private.keep_old_campaign_slug();

create or replace function private.keep_old_team_slug() returns trigger language plpgsql set search_path = '' as $$
declare was text := private.team_slug(old.name); now_ text := private.team_slug(new.name);
begin
  if was is distinct from now_ then
    new.old_slugs := array(select distinct s from unnest(coalesce(new.old_slugs, '{}') || was) s where s is distinct from now_);
  end if;
  return new;
end $$;
drop trigger if exists teams_keep_old_slug on public.teams;
create trigger teams_keep_old_slug before update of name on public.teams
  for each row execute function private.keep_old_team_slug();
