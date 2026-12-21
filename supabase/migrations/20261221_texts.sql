-- Group texting through Connext (Admin > Texts), kept in step with a call-list Google Sheet.
-- Applied to the project as migration "texts_group_chat" (Dec 21, 2026). The organizations column
-- donation_text_alerts that it added is not used.
alter table private.org_secrets
  add column if not exists connext_webhook_id integer,
  add column if not exists connext_webhook_secret text,
  add column if not exists texts_sheet_key_hash text;

create table if not exists public.text_contacts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null, full_name text,
  phone text not null check (phone ~ '^\d{10}$'),
  created_at timestamptz not null default now(),
  unique (org_id, phone)
);
create table if not exists public.text_messages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  direction text not null check (direction in ('in','out')),
  phone text, contact_name text, body text not null,
  to_group boolean not null default false, recipients integer not null default 0,
  note text, event_id text, status text not null default 'sent', error text, sent_by text,
  created_at timestamptz not null default now()
);
create unique index if not exists text_messages_event on public.text_messages (org_id, event_id) where event_id is not null;
create index if not exists text_messages_org_time on public.text_messages (org_id, created_at desc);
create table if not exists public.text_list (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  rows jsonb not null default '[]'::jsonb, synced_at timestamptz, updated_at timestamptz not null default now()
);
create table if not exists public.text_sheet_updates (
  id bigserial primary key,
  org_id uuid not null references public.organizations(id) on delete cascade,
  num integer not null, called boolean, amount text, money_in boolean, collects text, note text,
  created_at timestamptz not null default now(), applied_at timestamptz
);
-- RLS on all four; admins can read (private.is_org_admin). Writes only through the texts function.
-- set_org_secrets also takes connext_webhook_id, connext_webhook_secret and texts_sheet_key_hash.

-- texts_caller_adds: people added by text ("add Name 732-555-1234") or on the Texts page,
-- waiting to be written into the sheet's Callers tab by the sheet bridge.
create table if not exists public.text_caller_adds (
  id bigserial primary key,
  org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null, phone text not null check (phone ~ '^\d{10}$'),
  added_by text, created_at timestamptz not null default now(), applied_at timestamptz
);
