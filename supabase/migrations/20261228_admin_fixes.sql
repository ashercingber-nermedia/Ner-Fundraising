-- Admin fixes: an activity log of every change an admin makes to a gift, with Undo,
-- plus merge (two hand-entered gifts into one) and split (one hand-entered gift into two).
-- Each log entry keeps the affected gifts as they were before and after, so Undo just puts the "before" back.

create table if not exists public.donation_changes (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.organizations(id) on delete cascade,
  action text not null check (action in ('added', 'changed', 'deleted', 'merged', 'split')),
  donation_ids uuid[] not null,
  before jsonb not null default '[]',   -- array of gift rows as they were
  after jsonb not null default '[]',    -- array of gift rows as they became
  user_id uuid, user_email text,
  undone_at timestamptz, undone_by text,
  created_at timestamptz not null default now()
);
create index if not exists donation_changes_org_time on public.donation_changes (org_id, created_at desc);
alter table public.donation_changes enable row level security;
drop policy if exists "admins read" on public.donation_changes;
create policy "admins read" on public.donation_changes for select to authenticated using ((select private.is_org_admin(org_id)));
grant select on public.donation_changes to authenticated;

create or replace function private.who() returns text language sql stable security definer set search_path = '' as $$
  select email::text from auth.users where id = (select auth.uid())
$$;

-- Logs changes made by a signed-in person (website checkouts and server jobs aren't logged).
create or replace function private.log_donation_change() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or coalesce(current_setting('ner.skip_log', true), '') = '1' then return null; end if;
  if tg_op = 'UPDATE' and to_jsonb(old) = to_jsonb(new) then return null; end if;
  insert into public.donation_changes (org_id, action, donation_ids, before, after, user_id, user_email)
  values (coalesce(new.org_id, old.org_id),
          case tg_op when 'INSERT' then 'added' when 'UPDATE' then 'changed' else 'deleted' end,
          array[coalesce(new.id, old.id)],
          case when tg_op = 'INSERT' then '[]'::jsonb else jsonb_build_array(to_jsonb(old)) end,
          case when tg_op = 'DELETE' then '[]'::jsonb else jsonb_build_array(to_jsonb(new)) end,
          (select auth.uid()), private.who());
  return null;
end $$;
drop trigger if exists donations_log_change on public.donations;
create trigger donations_log_change after insert or update or delete on public.donations
  for each row execute function private.log_donation_change();

-- The fields that matter when checking whether a gift changed again since a logged change.
create or replace function private.gift_key(j jsonb) returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('amount', (j->>'amount')::numeric, 'status', j->>'status', 'campaign_id', j->>'campaign_id', 'team_id', j->>'team_id',
    'donor_name', j->>'donor_name', 'display_name', j->>'display_name', 'is_anonymous', j->>'is_anonymous',
    'show_on_projector', j->>'show_on_projector', 'notes', j->>'notes', 'kind', j->>'kind')
$$;

-- Puts one gift back exactly as in the snapshot (adds it again if it was deleted).
create or replace function private.restore_gift(snap jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare cols text; rcols text; gid uuid := (snap->>'id')::uuid;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position), string_agg('r.' || quote_ident(column_name), ', ' order by ordinal_position)
    into cols, rcols from information_schema.columns
    where table_schema = 'public' and table_name = 'donations' and column_name <> 'id';
  if not exists (select 1 from public.donations where id = gid) then
    insert into public.donations select * from jsonb_populate_record(null::public.donations, snap);
  end if;
  -- (also undoes any campaign change the insert triggers made, e.g. on an archived campaign)
  execute format('update public.donations d set (%s) = (select %s from jsonb_populate_record(null::public.donations, $1) r) where d.id = $2', cols, rcols)
    using snap, gid;
end $$;

create or replace function private.log_change(p_org uuid, p_action text, p_ids uuid[], p_before jsonb, p_after jsonb) returns bigint
language sql security definer set search_path = '' as $$
  insert into public.donation_changes (org_id, action, donation_ids, before, after, user_id, user_email)
  values (p_org, p_action, p_ids, p_before, p_after, (select auth.uid()), private.who()) returning id
$$;

-- Undo one logged change. Only the newest change to a gift can be undone (undo newer ones first).
create or replace function public.undo_donation_change(p_change bigint) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.donation_changes; gid uuid; cur jsonb; want jsonb; snap jsonb;
begin
  select * into c from public.donation_changes where id = p_change for update;
  if c.id is null or not private.is_org_admin(c.org_id) then raise exception 'Change not found'; end if;
  if c.undone_at is not null then raise exception 'That change was already undone'; end if;
  foreach gid in array c.donation_ids loop
    if exists (select 1 from public.donation_changes x where x.org_id = c.org_id and x.id > c.id and x.undone_at is null and gid = any(x.donation_ids)) then
      raise exception 'This gift was changed again after that. Undo the newer change first.';
    end if;
    select to_jsonb(d) into cur from public.donations d where d.id = gid;
    select e into want from jsonb_array_elements(c.after) e where (e->>'id')::uuid = gid;
    if (want is null) <> (cur is null) or (want is not null and private.gift_key(want) <> private.gift_key(cur)) then
      raise exception 'This gift was changed somewhere else since then, so it can''t be undone automatically.';
    end if;
  end loop;
  perform set_config('ner.skip_log', '1', true);
  foreach gid in array c.donation_ids loop
    select e into snap from jsonb_array_elements(c.before) e where (e->>'id')::uuid = gid;
    if snap is null then delete from public.donations where id = gid; else perform private.restore_gift(snap); end if;
  end loop;
  perform set_config('ner.skip_log', '', true);
  update public.donation_changes set undone_at = now(), undone_by = coalesce(private.who(), 'admin') where id = c.id;
  return jsonb_build_object('ok', true);
end $$;

-- Hand-entered gifts only (no card or Donors Fund charge behind them), so amounts never stop matching a payment.
create or replace function private.hand_entered(d public.donations) returns boolean language sql immutable set search_path = '' as $$
  select d.stripe_payment_intent_id is null and d.stripe_checkout_session_id is null and d.stripe_subscription_id is null
     and not d.is_recurring_renewal and d.kind = 'one_time' and d.status in ('completed', 'pledged')
$$;

-- Merge: the second gift's amount goes onto the first; the second is cancelled with a note.
create or replace function public.merge_donations(p_keep uuid, p_drop uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare k public.donations; d public.donations; b jsonb; a jsonb;
begin
  select * into k from public.donations where id = p_keep for update;
  select * into d from public.donations where id = p_drop for update;
  if k.id is null or d.id is null or p_keep = p_drop or k.org_id <> d.org_id or not private.is_org_admin(k.org_id) then raise exception 'Pick two gifts to merge'; end if;
  if not private.hand_entered(k) or not private.hand_entered(d) then raise exception 'Only hand-entered gifts (cash, checks, pledges, Zelle) can be merged. Mark a card gift as a duplicate instead.'; end if;
  b := jsonb_build_array(to_jsonb(k), to_jsonb(d));
  perform set_config('ner.skip_log', '1', true);
  update public.donations set amount = k.amount + d.amount,
    notes = nullif(concat_ws(' | ', k.notes, format('Merged in %s from %s', to_char(d.amount, 'FM$999,999,990.00'), coalesce(nullif(d.donor_name, ''), 'a gift'))), '')
    where id = k.id returning to_jsonb(donations.*) into a;
  update public.donations set status = 'cancelled', notes = concat_ws(' | ', d.notes, 'Merged into another gift') where id = d.id;
  perform set_config('ner.skip_log', '', true);
  perform private.log_change(k.org_id, 'merged', array[k.id, d.id], b,
    jsonb_build_array(a, (select to_jsonb(x) from public.donations x where x.id = d.id)));
  return jsonb_build_object('ok', true, 'amount', k.amount + d.amount);
end $$;

-- Split: takes p_amount off a gift into a new gift with the same details (then edit the new one's name, campaign or team).
create or replace function public.split_donation(p_id uuid, p_amount numeric) returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.donations; b jsonb; nid uuid := gen_random_uuid(); snap jsonb;
begin
  select * into o from public.donations where id = p_id for update;
  if o.id is null or not private.is_org_admin(o.org_id) then raise exception 'Gift not found'; end if;
  if not private.hand_entered(o) then raise exception 'Only hand-entered gifts (cash, checks, pledges, Zelle) can be split.'; end if;
  if p_amount is null or p_amount <= 0 or p_amount >= o.amount then raise exception 'The new gift has to be less than %', to_char(o.amount, 'FM$999,999,990.00'); end if;
  b := jsonb_build_array(to_jsonb(o));
  perform set_config('ner.skip_log', '1', true);
  update public.donations set amount = o.amount - p_amount where id = o.id;
  snap := to_jsonb(o) || jsonb_build_object('id', nid, 'amount', p_amount, 'legacy_id', null, 'receipt_sent', false, 'receipt_sent_at', null,
    'receipt_number', null, 'stripe_invoice_id', null, 'ticket_number', null, 'notes', concat_ws(' | ', o.notes, 'Split from another gift'));
  perform private.restore_gift(snap);
  perform set_config('ner.skip_log', '', true);
  perform private.log_change(o.org_id, 'split', array[o.id, nid], b,
    (select jsonb_agg(to_jsonb(x)) from public.donations x where x.id in (o.id, nid)));
  return jsonb_build_object('ok', true, 'new_id', nid);
end $$;

revoke all on function public.undo_donation_change(bigint), public.merge_donations(uuid, uuid), public.split_donation(uuid, numeric) from public, anon;
grant execute on function public.undo_donation_change(bigint), public.merge_donations(uuid, uuid), public.split_donation(uuid, numeric) to authenticated;

-- Upgrade day count for the owner page: when each organization's upgrade was turned on ($25 a day while it's on).
alter table public.organizations add column if not exists plan_since timestamptz;
update public.organizations set plan_since = case when slug = 'kerenzichronatara' then '2026-12-27 04:03:00+00'::timestamptz else now() end
  where plan = 'pro' and plan_since is null;
create or replace function private.track_plan_since() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.plan = 'pro' and old.plan is distinct from 'pro' then new.plan_since := now();
  elsif new.plan <> 'pro' then new.plan_since := null;
  end if;
  return new;
end $$;
drop trigger if exists organizations_plan_since on public.organizations;
create trigger organizations_plan_since before update of plan on public.organizations
  for each row execute function private.track_plan_since();
grant select (plan_since) on public.organizations to authenticated;
