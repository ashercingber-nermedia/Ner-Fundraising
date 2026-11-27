-- Fundraising teams, sponsorship levels, and one-time secret imports (for moving a customer's own keys in).

-- ───────────── Teams: a pair (or group) raising money toward its own goal ─────────────
create table public.teams (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  campaign_id uuid references public.campaigns(id) on delete cascade, -- null = shown on every campaign
  name text not null check (char_length(name) between 1 and 200),
  photo_url text,
  goal numeric not null default 1000 check (goal > 0),
  sort_order int not null default 0,
  is_active boolean not null default true,
  legacy_id text,
  created_at timestamptz not null default now(),
  unique (org_id, legacy_id)
);
create index teams_org_id_idx on public.teams (org_id);
create index teams_campaign_id_idx on public.teams (campaign_id);
alter table public.teams enable row level security;
create policy "public read active" on public.teams for select using (is_active or (select private.is_org_admin(teams.org_id)));
create policy "admins insert" on public.teams for insert with check ((select private.is_org_admin(teams.org_id)));
create policy "admins update" on public.teams for update using ((select private.is_org_admin(teams.org_id))) with check ((select private.is_org_admin(teams.org_id)));
create policy "admins delete" on public.teams for delete using ((select private.is_org_admin(teams.org_id)));

alter table public.donations add column team_id uuid references public.teams(id) on delete set null;
create index donations_team_id_idx on public.donations (team_id) where team_id is not null;

-- ───────────── Sponsorship levels on a regular campaign ─────────────
-- [{ "key": "parnes_hayom", "label": "Parnes Hayom", "amount": 180, "payments": 12 }]
-- payments > 1 lets the donor split the amount into that many equal monthly payments.
alter table public.campaigns add column sponsorships jsonb not null default '[]'::jsonb;

-- Sponsorship keys come from each campaign's own list now, not a fixed set.
alter table public.donations drop constraint donations_parnas_type_check;
alter table public.donations add constraint donations_parnas_type_check check (parnas_type ~ '^[a-z0-9_]{1,40}$');

-- ───────────── One-time tokens for bringing a customer's existing keys in ─────────────
create table private.secret_imports (
  token_hash text primary key,
  org_id uuid not null references public.organizations(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz
);
create or replace function public.use_secret_import(p_hash text)
returns uuid language sql security definer set search_path = '' as $$
  update private.secret_imports set used_at = now()
   where token_hash = p_hash and used_at is null and expires_at > now()
  returning org_id;
$$;
revoke all on function public.use_secret_import(text) from public, anon, authenticated;
grant execute on function public.use_secret_import(text) to service_role;

-- ───────────── Public feed: add teams and team names ─────────────
create or replace function public.campaign_feed(p_campaign uuid)
 returns jsonb language sql stable security definer set search_path to ''
as $function$
  with c as (
    select id, org_id, type, counts_all_campaigns, membership_period, ticket_count
    from public.campaigns where id = p_campaign and is_active
  ), d as (
    select d.* from public.donations d join c on true
    where d.status = 'completed'
      and (d.campaign_id = c.id or (c.counts_all_campaigns and d.org_id = c.org_id))
  ), visible as (
    select * from d where show_on_projector and not is_recurring_renewal
  )
  select jsonb_build_object(
    'raised', coalesce((select sum(amount) from d
                 where (show_on_projector and not is_recurring_renewal)
                    or (is_recurring_renewal and kind = 'membership')), 0),
    'donors', (select count(*) from visible),
    'members_total', (select count(*) from public.members m where m.campaign_id = c.id),
    'members_paid', (select count(*) from public.members m where m.campaign_id = c.id and exists (
        select 1 from public.donations p
        where p.member_id = m.id and p.status = 'completed'
          and private.paid_until(p.created_at, p.recurring_interval, c.membership_period) > now())),
    'tickets_total', coalesce(c.ticket_count, 0),
    'tickets_sold', (select coalesce(jsonb_agg(x.ticket_number order by x.ticket_number), '[]'::jsonb) from public.donations x
        where x.campaign_id = c.id and x.ticket_number is not null and x.status = 'completed'),
    'teams', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'name', t.name, 'photo_url', t.photo_url, 'goal', t.goal,
               'raised', coalesce((select sum(td.amount) from public.donations td
                                   where td.team_id = t.id and td.status = 'completed' and not td.is_recurring_renewal), 0),
               'donors', (select count(*) from public.donations td
                          where td.team_id = t.id and td.status = 'completed' and not td.is_recurring_renewal))
             order by t.sort_order, t.created_at)
      from public.teams t
      where t.org_id = c.org_id and t.is_active and (t.campaign_id is null or t.campaign_id = c.id)), '[]'::jsonb),
    'donations', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
        select v.id,
               case when v.is_anonymous then 'Anonymous'
                    else coalesce(nullif(v.display_name,''), nullif(v.donor_name,''), 'Anonymous') end as display_name,
               v.amount, v.kind, v.recurring_interval, v.recurring_count, v.ticket_number,
               v.dedication_type, v.dedication_message,
               v.parnas_type, v.parnas_message, v.parnas_sponsor,
               t.name as tier_name, tm.name as team_name, v.created_at
        from visible v
        left join public.membership_tiers t on t.id = v.membership_tier_id
        left join public.teams tm on tm.id = v.team_id
        where v.campaign_id = p_campaign
        order by v.created_at desc limit 1000
      ) x), '[]'::jsonb)
  ) from c;
$function$;

create or replace function public.create_secret_import(p_org uuid, p_hash text, p_minutes int)
returns void language sql security definer set search_path = '' as $$
  insert into private.secret_imports (token_hash, org_id, expires_at)
  values (p_hash, p_org, now() + make_interval(mins => least(greatest(p_minutes, 5), 1440)));
$$;
revoke all on function public.create_secret_import(uuid, text, int) from public, anon, authenticated;
grant execute on function public.create_secret_import(uuid, text, int) to service_role;
