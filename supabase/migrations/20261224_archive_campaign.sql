-- Archive an organization's campaign: the finished pages move to archive.<domain>/<slug>, and the main address
-- becomes one quiet giving line. Only the platform owner can do it, with a PIN (stored hashed, never in this repo).
-- { "at": time, "campaigns": [ids], "support": id of the campaign that takes gifts given afterwards }
-- Signed-in admins have no update grant on this column, so only the functions below can change it.
alter table public.organizations add column if not exists archive jsonb;

create table if not exists private.archive_pins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  pin_hash text not null,
  fails integer not null default 0,
  locked_until timestamptz
);
alter table private.archive_pins enable row level security;
revoke all on private.archive_pins from anon, authenticated;

insert into private.reserved_slugs (slug) values ('archive') on conflict do nothing;

-- Checks the owner and the PIN. Returns null when fine, otherwise the message to show.
-- It never raises, because raising would undo the count of wrong tries. 5 wrong tries lock it for 15 minutes.
create or replace function private.check_archive_pin(p_pin text) returns text
language plpgsql volatile security definer set search_path to '' as $$
declare r private.archive_pins; n integer;
begin
  if not private.is_platform_admin() then return 'Only the site owner can do this.'; end if;
  select * into r from private.archive_pins where user_id = (select auth.uid()) for update;
  if not found then return 'No PIN has been set up.'; end if;
  if r.locked_until > now() then return 'Too many wrong tries. Please wait 15 minutes.'; end if;
  if r.pin_hash = extensions.crypt(coalesce(p_pin, ''), r.pin_hash) then
    update private.archive_pins set fails = 0, locked_until = null where user_id = r.user_id;
    return null;
  end if;
  n := r.fails + 1;
  update private.archive_pins set fails = case when n >= 5 then 0 else n end,
    locked_until = case when n >= 5 then now() + interval '15 minutes' end where user_id = r.user_id;
  return 'Wrong PIN.';
end $$;
revoke all on function private.check_archive_pin(text) from public, anon, authenticated;

create or replace function public.archive_campaign(p_org uuid, p_pin text) returns jsonb
language plpgsql volatile security definer set search_path to '' as $$
declare problem text; ids jsonb; support uuid; o public.organizations;
begin
  problem := private.check_archive_pin(p_pin);
  if problem is not null then return jsonb_build_object('ok', false, 'error', problem); end if;
  select * into o from public.organizations where id = p_org for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'Organization not found.'); end if;
  if o.archive is not null then return jsonb_build_object('ok', false, 'error', 'This is already archived.'); end if;
  -- Campaigns kept off the main page stand alone and stay up
  select jsonb_agg(id) into ids from public.campaigns where org_id = p_org and is_active and not is_unlisted;
  if ids is null then return jsonb_build_object('ok', false, 'error', 'There is no campaign to archive.'); end if;
  insert into public.campaigns (org_id, slug, name, type, is_unlisted) values (p_org, 'support', 'General donations', 'regular', true)
    on conflict (org_id, slug) do update set is_active = true, is_closed = false, is_unlisted = true
    returning id into support;
  update public.organizations set archive = jsonb_build_object('at', now(), 'campaigns', ids, 'support', support) where id = p_org;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.unarchive_campaign(p_org uuid, p_pin text) returns jsonb
language plpgsql volatile security definer set search_path to '' as $$
declare problem text;
begin
  problem := private.check_archive_pin(p_pin);
  if problem is not null then return jsonb_build_object('ok', false, 'error', problem); end if;
  update public.organizations set archive = null where id = p_org;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.archive_campaign(uuid, text) from public, anon;
revoke all on function public.unarchive_campaign(uuid, text) from public, anon;
grant execute on function public.archive_campaign(uuid, text) to authenticated;
grant execute on function public.unarchive_campaign(uuid, text) to authenticated;

-- A new gift aimed at an archived campaign (an old tab, the card reader, a gift scheduled earlier, a manual entry) goes to
-- "General donations", so it is never refused and the archived total stays as it was. Monthly renewals keep their campaign:
-- they were already counted in full when the pledge was made.
create or replace function private.route_archived_gift() returns trigger
language plpgsql security definer set search_path to '' as $$
declare target uuid;
begin
  if new.campaign_id is null or new.is_recurring_renewal then return new; end if;
  select s.id into target from public.organizations o
    join public.campaigns c on c.id = new.campaign_id and c.org_id = o.id and c.type = 'regular'
    join public.campaigns s on s.id = (o.archive->>'support')::uuid
    where o.archive->'campaigns' ? new.campaign_id::text;
  if target is not null then new.campaign_id := target; new.team_id := null; end if;
  return new;
end $$;
revoke all on function private.route_archived_gift() from public, anon, authenticated;
drop trigger if exists archived_gift_route on public.donations; -- the name sorts before refuse_closed_campaign, so it runs first
create trigger archived_gift_route before insert on public.donations for each row execute function private.route_archived_gift();
