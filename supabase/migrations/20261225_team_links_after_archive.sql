-- After archiving, a team's link opens the one small page. Gifts given there keep the team's name.
-- The page calls this right after it creates the gift, before payment. It only touches a new, unpaid gift to the
-- organization's "General donations" that has no team yet, and only with a team of the same organization.
create or replace function public.credit_team(p_donation uuid, p_team uuid) returns boolean
language plpgsql volatile security definer set search_path to '' as $$
begin
  update public.donations d set team_id = t.id
    from public.teams t, public.organizations o
    where d.id = p_donation and d.status = 'pending' and d.team_id is null and d.created_at > now() - interval '1 hour'
      and o.id = d.org_id and d.campaign_id = (o.archive->>'support')::uuid
      and t.id = p_team and t.org_id = d.org_id and t.is_active;
  return found;
end $$;
revoke all on function public.credit_team(uuid, uuid) from public;
grant execute on function public.credit_team(uuid, uuid) to anon, authenticated;

-- The archived page's team totals stay as they were: gifts given after archiving are left out of them.
do $do$
declare old text := pg_get_functiondef('public.campaign_feed(uuid)'::regprocedure); def text;
begin
  if old like '%archive%' then return; end if;
  def := replace(old, 'where td.team_id = t.id and td.status = ''completed'' and not td.is_recurring_renewal',
    'where td.team_id = t.id and td.status = ''completed'' and not td.is_recurring_renewal
                                     and td.campaign_id is distinct from (select (o.archive->>''support'')::uuid from public.organizations o where o.id = c.org_id)');
  if def = old then raise exception 'campaign_feed was not changed'; end if;
  execute def;
end $do$;
