-- Small answer with just the totals (no donor list), so the amount raised can still show
-- on filtered phones and tablets that hold back the big campaign_feed answer.
-- Built from campaign_feed, so the two can never disagree. Read-only.
create or replace function public.campaign_totals(p_campaign uuid)
returns jsonb language sql stable set search_path to ''
as $$ select public.campaign_feed(p_campaign) - 'donations' $$;
grant execute on function public.campaign_totals(uuid) to anon, authenticated;
