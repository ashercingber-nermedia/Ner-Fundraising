-- Billing for Ner Screens jobs. Only the ner-billing function (service role) can read or write these.
create table public.ner_invoices (
  id uuid primary key default gen_random_uuid(),
  number int generated always as identity (start with 1001),
  token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  inquiry_id uuid,
  shul_name text not null,
  contact_name text not null default '',
  email text not null default '',
  phone text not null default '',
  items jsonb not null default '[]',
  total_cents int not null check (total_cents >= 50),
  warranty boolean not null default true,
  status text not null default 'unpaid' check (status in ('unpaid','paid','void')),
  paid_via text,
  paid_at timestamptz,
  stripe_session_id text,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create table public.ner_expenses (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid references public.ner_invoices(id) on delete set null,
  spent_on date not null default current_date,
  vendor text not null default '',
  description text not null,
  amount_cents int not null check (amount_cents > 0),
  ref text unique,
  created_at timestamptz not null default now()
);
create table public.ner_wifi (
  id uuid primary key default gen_random_uuid(),
  token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  shul_name text not null,
  email text not null default '',
  wifi_name text not null default '',
  wifi_password text not null default '',
  notes text not null default '',
  submitted_at timestamptz,
  created_at timestamptz not null default now()
);
create table public.ner_zelle (
  confirmation text primary key,
  sender text not null,
  amount_cents int not null,
  memo text not null default '',
  paid_on date,
  invoice_id uuid references public.ner_invoices(id) on delete set null,
  dismissed boolean not null default false,
  created_at timestamptz not null default now()
);
create table public.ner_billing_secret (
  id int primary key default 1 check (id = 1),
  secret text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
insert into public.ner_billing_secret default values;
alter table public.ner_invoices enable row level security;
alter table public.ner_expenses enable row level security;
alter table public.ner_wifi enable row level security;
alter table public.ner_zelle enable row level security;
alter table public.ner_billing_secret enable row level security;
revoke all on public.ner_invoices, public.ner_expenses, public.ner_wifi, public.ner_zelle, public.ner_billing_secret from anon, authenticated;

-- Install date on Wi-Fi requests, and an hourly check (reminders, unfinished card payments).
alter table public.ner_wifi add column install_at timestamptz, add column reminded_at timestamptz;
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('ner-billing-hourly', '7 * * * *', $$
  select net.http_post(
    url := 'https://ahtaiifvnplcarbewjve.supabase.co/functions/v1/ner-billing',
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body := jsonb_build_object('action', 'zelle', 'secret', secret, 'payments', '[]'::jsonb))
  from public.ner_billing_secret where id = 1
$$);
