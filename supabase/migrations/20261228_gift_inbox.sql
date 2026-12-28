-- Gift inbox (upgraded sites): OJC, Donors Fund and Zelle emails forwarded to <slug>@gifts.nermediagroup.com
-- arrive through Resend's email.received webhook (the "inbox" function) and wait here until an admin adds or ignores them.

alter table public.donations drop constraint if exists donations_donation_source_check;
alter table public.donations add constraint donations_donation_source_check
  check (donation_source = any (array['cash','credit_card','ojc_donors_fund','matbia','ojc','pledger','zelle']));

create table if not exists public.gift_inbox (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.organizations(id) on delete cascade,
  email_id text unique,                 -- Resend's id, so a webhook retry can't add the same email twice
  received_at timestamptz not null default now(),
  from_addr text, subject text, body text,
  source text not null default 'other' check (source in ('ojc','donors_fund','zelle','other')),
  donor_name text, amount numeric check (amount is null or amount > 0), reference text, memo text, code text,
  status text not null default 'new' check (status in ('new','added','ignored')),
  donation_id uuid references public.donations(id) on delete set null,
  handled_by text, handled_at timestamptz
);
create index if not exists gift_inbox_org on public.gift_inbox (org_id, status, received_at desc);
alter table public.gift_inbox enable row level security;
drop policy if exists "admins read" on public.gift_inbox;
create policy "admins read" on public.gift_inbox for select to authenticated using ((select private.is_org_admin(org_id)));
grant select on public.gift_inbox to authenticated;

-- The webhook's address carries a secret; only its hash is kept here.
create table if not exists private.inbox_config (token_hash text not null);
insert into private.inbox_config (token_hash) select '4598e24922f9b36307b89b2781d76bd4d84816f6dd6944bf8a8705ec182ed21a' where not exists (select 1 from private.inbox_config);
create or replace function public.inbox_token_ok(p_token text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.inbox_config where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex'))
$$;
revoke all on function public.inbox_token_ok(text) from public, anon, authenticated;
grant execute on function public.inbox_token_ok(text) to service_role;

-- Add: makes a real gift from the email (cash-type, so it can be edited, merged, split or undone like any hand-entered gift).
create or replace function public.add_inbox_gift(p_id bigint, p_campaign uuid, p_name text, p_amount numeric, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare g public.gift_inbox; did uuid; camp uuid;
begin
  select * into g from public.gift_inbox where id = p_id for update;
  if g.id is null or not private.is_org_admin(g.org_id) then raise exception 'Email not found'; end if;
  if g.status = 'added' then raise exception 'This gift was already added'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount'; end if;
  select id into camp from public.campaigns where id = p_campaign and org_id = g.org_id;
  if camp is null then select id into camp from public.campaigns where org_id = g.org_id and is_default limit 1; end if;
  insert into public.donations (org_id, campaign_id, donor_name, amount, kind, donation_type, donation_source, status, notes, created_at)
    values (g.org_id, camp, nullif(trim(p_name), ''), p_amount, 'one_time', 'cash',
      case g.source when 'ojc' then 'ojc' when 'donors_fund' then 'ojc_donors_fund' when 'zelle' then 'zelle' else 'cash' end,
      'completed',
      nullif(concat_ws(' | ', nullif(trim(p_note), ''), case g.source when 'ojc' then 'OJC' when 'donors_fund' then 'Donors Fund' when 'zelle' then 'Zelle' else null end
        || coalesce(' ref ' || g.reference, '') || ' (gift inbox)'), ''),
      g.received_at)
    returning id into did;
  update public.gift_inbox set status = 'added', donation_id = did, handled_by = private.who(), handled_at = now() where id = g.id;
  return jsonb_build_object('ok', true, 'donation_id', did);
end $$;

create or replace function public.set_inbox_status(p_id bigint, p_status text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare g public.gift_inbox;
begin
  select * into g from public.gift_inbox where id = p_id for update;
  if g.id is null or not private.is_org_admin(g.org_id) then raise exception 'Email not found'; end if;
  if p_status not in ('new', 'ignored') or g.status = 'added' then raise exception 'Can''t change this email'; end if;
  update public.gift_inbox set status = p_status, handled_by = case when p_status = 'ignored' then private.who() end,
    handled_at = case when p_status = 'ignored' then now() end where id = g.id;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.add_inbox_gift(bigint, uuid, text, numeric, text), public.set_inbox_status(bigint, text) from public, anon;
grant execute on function public.add_inbox_gift(bigint, uuid, text, numeric, text), public.set_inbox_status(bigint, text) to authenticated;
