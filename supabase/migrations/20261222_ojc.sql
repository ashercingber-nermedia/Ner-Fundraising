-- OJC charity cards. Run after 20261222_matbia.sql. Nothing changes for donors until an organization switches OJC on.
alter table public.organizations add column if not exists ojc_enabled boolean not null default false;
alter table private.org_secrets add column if not exists ojc_org_key text;

create or replace function public.set_org_ojc(p_org uuid, p_key text)
returns void language plpgsql security definer set search_path to '' as $$
begin
  insert into private.org_secrets (org_id) values (p_org) on conflict do nothing;
  update private.org_secrets set ojc_org_key = nullif(p_key, ''), updated_at = now() where org_id = p_org;
end $$;
revoke all on function public.set_org_ojc(uuid, text) from public, anon, authenticated;
grant execute on function public.set_org_ojc(uuid, text) to service_role;
