-- Phone notifications and greeting SMS (Kavi, 2026-12-28). Only adds things: older app code keeps
-- working before and after.
--
-- 1. push_subscriptions: one row per device where a signed-in person turned notifications on.
-- 2. Payment messages: a notification when the person has one, else the SMS as before. A payment
--    that went out as a notification is logged in payment_sms_logs as 'pushed' (not an SMS, so it
--    never counts towards the monthly limit).
-- 3. push_logs: weekly/monthly notifications go out next to the SMS, once per person and period.
-- 4. sms_campaigns: a greeting from Kotasa itself to every number, made in /ops, paid by Vimmik.

create table if not exists public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  endpoint   text not null unique, -- one device; a new sign-in on it takes it over
  p256dh     text not null,
  auth       text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_subscriptions_profile_idx on public.push_subscriptions (profile_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;

create table if not exists public.push_logs (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references public.orgs (id) on delete cascade,
  person_id  uuid not null,
  key        text not null, -- "balance:2026-12-28", "report:monthly:2026-12-01"
  created_at timestamptz not null default now(),
  foreign key (org_id, person_id) references public.members (org_id, id) on delete cascade
);
create unique index if not exists push_logs_once_idx on public.push_logs (org_id, person_id, key);
alter table public.push_logs enable row level security;
revoke all on public.push_logs from anon, authenticated;

alter table public.payment_sms_logs drop constraint if exists payment_sms_logs_status_check;
alter table public.payment_sms_logs add constraint payment_sms_logs_status_check
  check (status in ('sending', 'sent', 'failed', 'skipped', 'pushed'));
alter table public.payment_sms_logs alter column phone drop not null; -- a notification needs no number

create table if not exists public.sms_campaigns (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  message    text not null, -- may hold {name} and {link}
  send_at    timestamptz not null,
  status     text not null default 'scheduled' check (status in ('scheduled', 'done', 'cancelled')),
  queued_at  timestamptz, -- set once everyone's row is in sms_campaign_messages
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
-- One waiting at a time, so a double tap can't send two greetings.
create unique index if not exists sms_campaigns_one_waiting_idx on public.sms_campaigns ((true)) where status = 'scheduled';
alter table public.sms_campaigns enable row level security;
revoke all on public.sms_campaigns from anon, authenticated;

create table if not exists public.sms_campaign_messages (
  id                uuid primary key default gen_random_uuid(),
  campaign_id       uuid not null references public.sms_campaigns (id) on delete cascade,
  phone             text not null,
  message           text not null,
  -- sending: claimed before the SMS goes out. A crash leaves it here and it is never sent again.
  status            text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed')),
  provider_response text,
  created_at        timestamptz not null default now(),
  unique (campaign_id, phone)
);
create index if not exists sms_campaign_messages_status_idx on public.sms_campaign_messages (campaign_id, status);
alter table public.sms_campaign_messages enable row level security;
revoke all on public.sms_campaign_messages from anon, authenticated;

-- Numbers that asked not to get greetings. Their group's bill and payment SMS are not affected.
create table if not exists public.sms_greeting_optouts (
  phone      text primary key,
  created_at timestamptz not null default now()
);
alter table public.sms_greeting_optouts enable row level security;
revoke all on public.sms_greeting_optouts from anon, authenticated;
