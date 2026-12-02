-- Weekly and month-end report SMS (Kavi, 2026-12-02).
-- Separate from the balance SMS: everyone with activity in the period gets a link to their own
-- report for that week / month (with a PDF download). No SMS fee is added for these.
-- Only adds things: older app code never reads these columns or this table.

alter table public.org_settings
  add column if not exists report_weekly  boolean not null default false,
  add column if not exists report_monthly boolean not null default false,
  add column if not exists report_weekday int not null default 6 check (report_weekday between 1 and 7),
  add column if not exists report_hour    int not null default 18 check (report_hour between 0 and 23);

create table if not exists public.report_sms_logs (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references public.orgs (id) on delete cascade,
  person_id         uuid not null,
  kind              text not null check (kind in ('weekly', 'monthly')),
  period_start      date not null, -- the week's Monday, or the month's 1st
  phone             text,
  message           text not null,
  status            text not null check (status in ('sent', 'failed', 'dry_run')),
  provider_response text,
  trigger           text not null default 'schedule' check (trigger in ('schedule', 'manual')),
  created_at        timestamptz not null default now(),
  foreign key (org_id, person_id) references public.members (org_id, id) on delete cascade
);
create index if not exists report_sms_logs_org_period_idx on public.report_sms_logs (org_id, kind, period_start);
-- One sent report per person per period, even if the hourly run overlaps itself.
create unique index if not exists report_sms_logs_once_idx
  on public.report_sms_logs (org_id, person_id, kind, period_start) where status = 'sent';
alter table public.report_sms_logs enable row level security;
