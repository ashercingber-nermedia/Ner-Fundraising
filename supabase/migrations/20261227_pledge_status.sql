-- Pledge status: a gift can be pledged (promised, money not in yet), completed (received) or cancelled.
-- Public totals and donor lists keep counting pledges that aren't hidden (Asher, Dec 27); the admin shows them apart.
alter table public.donations drop constraint donations_status_check;
alter table public.donations add constraint donations_status_check check (status = any (array['pending', 'completed', 'cancelled', 'pledged']));

do $do$
declare old text := pg_get_functiondef('public.campaign_feed(uuid)'::regprocedure); def text;
begin
  if old like '%''pledged''%' then return; end if;
  def := replace(old, $a$where d.status = 'completed'
      and (d.campaign_id$a$, $a$where d.status in ('completed', 'pledged')
      and (d.campaign_id$a$);
  def := replace(def, $a$td.status = 'completed'$a$, $a$td.status in ('completed', 'pledged')$a$);
  def := replace(def, $a$'donors', (select count(*) from visible),$a$, $a$'donors', (select count(*) from visible),
    'pledged', coalesce((select sum(amount) from visible where status = 'pledged'), 0),$a$);
  if def = old or def not like '%''pledged'', coalesce%' or def like '%td.status = ''completed''%' or def like '%where d.status = ''completed''%' then
    raise exception 'campaign_feed was not changed as expected';
  end if;
  execute def;
end $do$;
