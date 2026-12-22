-- Matbia charity cards. Nothing changes for donors until an organization's Matbia key is saved and Matbia is switched on.
-- (ojc and pledger are allowed as payment sources now, so adding them later needs no database change.)
alter table public.donations drop constraint donations_donation_source_check;
alter table public.donations add constraint donations_donation_source_check
  check (donation_source = any (array['cash','credit_card','ojc_donors_fund','matbia','ojc','pledger']));
alter table public.organizations add column if not exists matbia_enabled boolean not null default false;
alter table private.org_secrets add column if not exists matbia_org_handle text;

create or replace function public.set_org_matbia(p_org uuid, p_handle text)
returns void language plpgsql security definer set search_path to '' as $$
begin
  insert into private.org_secrets (org_id) values (p_org) on conflict do nothing;
  update private.org_secrets set matbia_org_handle = nullif(p_handle, ''), updated_at = now() where org_id = p_org;
end $$;
revoke all on function public.set_org_matbia(uuid, text) from public, anon, authenticated;
grant execute on function public.set_org_matbia(uuid, text) to service_role;
