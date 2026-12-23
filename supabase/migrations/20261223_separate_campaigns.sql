-- A campaign can be kept off the main page ("unlisted"), and can have its own web address.
alter table public.campaigns add column if not exists is_unlisted boolean not null default false;
-- { "address": "campaign id" }: that address shows only that campaign. The address must also be in organizations.domains.
-- Like domains, only the platform can change it (no update grant for signed-in admins).
alter table public.organizations add column if not exists campaign_hosts jsonb not null default '{}'::jsonb;

-- campaign_feed: teams not tied to a campaign no longer show on an unlisted campaign
do $$
declare def text; before text := 't.campaign_id is null or t.campaign_id = c.id';
begin
  def := pg_get_functiondef('public.campaign_feed(uuid)'::regprocedure);
  if position('is_unlisted' in def) > 0 then return; end if;
  if position(before in def) = 0 or position('membership_period, ticket_count' in def) = 0 then raise exception 'campaign_feed is not the expected version'; end if;
  def := replace(def, before, '(t.campaign_id is null and not c.is_unlisted) or t.campaign_id = c.id');
  def := replace(def, 'membership_period, ticket_count', 'membership_period, ticket_count, is_unlisted');
  execute def;
end $$;
