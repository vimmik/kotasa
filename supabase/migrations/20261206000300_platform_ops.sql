-- Kotasa's own admin panel, /ops, for the platform admin (Kavi, 2026-12-06).
--
-- Decisions (Kavi):
-- - SMS is prepaid. A group buys SMS credits from Vimmik (1 credit = 1 SMS part, which is what
--   Text.lk charges), the platform admin approves the payment, and every SMS sent uses credits.
--   No credits, no SMS. The SMS fee inside a group (owed to its collector) is unchanged.
-- - Updates reach everyone with an account as an in-app banner.
-- - The panel shows usage only: counts. Never anyone's expenses, balances or Me data.
-- - The only admin is the profile with profiles.is_platform_admin (set by hand in SQL).
--
-- Safe with the old app code: new tables, and a new column with a default. Groups that exist
-- today keep sending SMS without credits (sms_prepaid = false) until the admin switches them.

-- The platform's own settings: one row.
create table public.platform_settings (
  id int primary key default 1 check (id = 1),
  -- Rs per credit; null = not set yet (groups can't buy credits until it is)
  sms_credit_price numeric(12,2) check (sms_credit_price is null or sms_credit_price > 0),
  -- where groups send the money for credits (bank account)
  pay_details text check (pay_details is null or length(pay_details) <= 300),
  updated_at timestamptz not null default now()
);
insert into public.platform_settings (id) values (1) on conflict (id) do nothing;

alter table public.org_settings add column if not exists sms_prepaid boolean not null default true;
-- Groups made before this keep free SMS until the admin switches them in /ops.
update public.org_settings set sms_prepaid = false;

-- A group asks for credits after paying; the platform admin approves or declines.
create table public.sms_topups (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  credits int not null check (credits > 0 and credits <= 100000),
  amount numeric(12,2) not null check (amount >= 0),
  -- bank reference or a note from whoever paid
  reference text check (reference is null or length(reference) <= 120),
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled')),
  requested_by uuid references public.profiles (id) on delete set null,
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 200),
  created_at timestamptz not null default now()
);
create index sms_topups_org_idx on public.sms_topups (org_id, created_at desc);
create index sms_topups_pending_idx on public.sms_topups (created_at) where status = 'pending';

-- Credits: + bought (topup) or given (gift), - used by one SMS (usage), + given back when that
-- SMS failed (refund), either way for a correction (adjust). What's left = the sum.
create table public.sms_credit_entries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  credits int not null check (credits <> 0),
  kind text not null check (kind in ('topup', 'gift', 'usage', 'refund', 'adjust')),
  note text check (note is null or length(note) <= 200),
  topup_id uuid references public.sms_topups (id) on delete set null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index sms_credit_entries_org_idx on public.sms_credit_entries (org_id, created_at desc);
-- A top-up adds its credits once.
create unique index sms_credit_entries_topup_key on public.sms_credit_entries (topup_id) where topup_id is not null;

-- In-app updates for everyone with an account (a banner until they close it).
create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(title) between 1 and 120),
  body text check (body is null or length(body) <= 600),
  link text check (link is null or (length(link) <= 300 and (link like 'https://%' or link like '/%'))),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index announcements_live_idx on public.announcements (starts_at desc);

create table public.announcement_dismissals (
  announcement_id uuid not null references public.announcements (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  dismissed_at timestamptz not null default now(),
  primary key (announcement_id, profile_id)
);

-- Every change made from /ops.
create table public.ops_audit (
  id uuid primary key default gen_random_uuid(),
  actor uuid references public.profiles (id) on delete set null,
  action text not null,
  org_id uuid references public.orgs (id) on delete set null,
  details jsonb,
  created_at timestamptz not null default now()
);
create index ops_audit_created_idx on public.ops_audit (created_at desc);

-- Same rule as every other table: RLS on, no policies, so browser keys read nothing.
alter table public.platform_settings enable row level security;
alter table public.sms_topups enable row level security;
alter table public.sms_credit_entries enable row level security;
alter table public.announcements enable row level security;
alter table public.announcement_dismissals enable row level security;
alter table public.ops_audit enable row level security;

-- Credits a group has left.
create or replace function public.sms_credits_left(p_org uuid)
returns int language sql stable security definer set search_path = public as $$
  select coalesce(sum(credits), 0)::int from sms_credit_entries where org_id = p_org;
$$;

-- Take the credits for one SMS just before sending it. Null (and nothing taken) when there
-- aren't enough. One at a time per group, so two sends at once can't both spend the last credit.
create or replace function public.take_sms_credits(p_org uuid, p_credits int, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_credits is null or p_credits < 1 then
    raise exception 'credits must be at least 1';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('sms_credits:' || p_org::text, 0));
  if sms_credits_left(p_org) < p_credits then
    return null;
  end if;
  insert into sms_credit_entries (org_id, credits, kind, note)
  values (p_org, -p_credits, 'usage', left(p_note, 200))
  returning id into v_id;
  return v_id;
end $$;

-- Approve a pending top-up: its credits are added exactly once. False if it wasn't pending.
create or replace function public.approve_sms_topup(p_topup uuid, p_by uuid, p_note text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_org uuid; v_credits int; v_ref text;
begin
  update sms_topups
     set status = 'approved', decided_by = p_by, decided_at = now(), decision_note = nullif(left(p_note, 200), '')
   where id = p_topup and status = 'pending'
  returning org_id, credits, reference into v_org, v_credits, v_ref;
  if not found then
    return false;
  end if;
  insert into sms_credit_entries (org_id, credits, kind, note, topup_id, created_by)
  values (v_org, v_credits, 'topup', left('Ref ' || v_ref, 200), p_topup, p_by);
  return true;
end $$;

-- One row per group, counts only (no amounts owed, no expense details): the /ops groups list.
create or replace function public.ops_group_usage(p_month_start timestamptz)
returns table (
  org_id uuid, name text, slug text, kind text, created_at timestamptz,
  members int, with_app int, sms_enabled boolean, sms_prepaid boolean, credits_left int,
  sms_this_month int, sms_failed_this_month int, expenses_30d int, payments_30d int,
  last_activity timestamptz, pending_topups int)
language sql stable security definer set search_path = public as $$
  select o.id, o.name, o.slug, o.kind, o.created_at,
    (select count(*)::int from members m where m.org_id = o.id and m.status = 'active'),
    (select count(*)::int from members m where m.org_id = o.id and m.status = 'active' and m.profile_id is not null),
    coalesce(s.sms_enabled, false), coalesce(s.sms_prepaid, false),
    (select coalesce(sum(c.credits), 0)::int from sms_credit_entries c where c.org_id = o.id),
    (select count(*)::int from sms_logs l where l.org_id = o.id and l.status = 'sent' and l.created_at >= p_month_start)
      + (select count(*)::int from report_sms_logs l where l.org_id = o.id and l.status = 'sent' and l.created_at >= p_month_start),
    (select count(*)::int from sms_logs l where l.org_id = o.id and l.status = 'failed' and l.created_at >= p_month_start)
      + (select count(*)::int from report_sms_logs l where l.org_id = o.id and l.status = 'failed' and l.created_at >= p_month_start),
    (select count(*)::int from expenses e where e.org_id = o.id and e.created_at >= now() - interval '30 days'),
    (select count(*)::int from settlements t where t.org_id = o.id and t.created_at >= now() - interval '30 days'),
    greatest((select max(e.created_at) from expenses e where e.org_id = o.id),
             (select max(r.created_at) from orders r where r.org_id = o.id),
             (select max(t.created_at) from settlements t where t.org_id = o.id)),
    (select count(*)::int from sms_topups u where u.org_id = o.id and u.status = 'pending')
  from orgs o
  left join org_settings s on s.org_id = o.id;
$$;

-- Platform-wide counts for the /ops overview.
create or replace function public.ops_totals(p_month_start timestamptz)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'accounts', (select count(distinct l.profile_id) from profile_logins l),
    'accounts_7d', (select count(*) from profiles p where p.created_at >= now() - interval '7 days'
                      and exists (select 1 from profile_logins l where l.profile_id = p.id)),
    'accounts_30d', (select count(*) from profiles p where p.created_at >= now() - interval '30 days'
                       and exists (select 1 from profile_logins l where l.profile_id = p.id)),
    'guests', (select count(*) from members m where m.profile_id is null and m.status = 'active'),
    'groups', (select count(*) from orgs),
    'groups_30d', (select count(*) from orgs o where o.created_at >= now() - interval '30 days'),
    'active_groups_7d', (select count(distinct x.org_id) from (
        select e.org_id from expenses e where e.created_at >= now() - interval '7 days'
        union select r.org_id from orders r where r.created_at >= now() - interval '7 days'
        union select t.org_id from settlements t where t.created_at >= now() - interval '7 days') x),
    'me_users_30d', (select count(distinct pe.profile_id) from personal_expenses pe where pe.created_at >= now() - interval '30 days'),
    'sms_sent_month', (select count(*) from sms_logs l where l.status = 'sent' and l.created_at >= p_month_start)
                      + (select count(*) from report_sms_logs l where l.status = 'sent' and l.created_at >= p_month_start),
    'sms_failed_month', (select count(*) from sms_logs l where l.status = 'failed' and l.created_at >= p_month_start)
                        + (select count(*) from report_sms_logs l where l.status = 'failed' and l.created_at >= p_month_start),
    'credits_used_month', (select coalesce(-sum(c.credits), 0) from sms_credit_entries c
                           where c.kind in ('usage', 'refund') and c.created_at >= p_month_start),
    'topups_month', (select coalesce(sum(u.amount), 0) from sms_topups u where u.status = 'approved' and u.decided_at >= p_month_start),
    'pending_topups', (select count(*) from sms_topups u where u.status = 'pending')
  );
$$;

revoke execute on function public.sms_credits_left(uuid) from public, anon, authenticated;
grant execute on function public.sms_credits_left(uuid) to service_role;
revoke execute on function public.take_sms_credits(uuid, int, text) from public, anon, authenticated;
grant execute on function public.take_sms_credits(uuid, int, text) to service_role;
revoke execute on function public.approve_sms_topup(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.approve_sms_topup(uuid, uuid, text) to service_role;
revoke execute on function public.ops_group_usage(timestamptz) from public, anon, authenticated;
grant execute on function public.ops_group_usage(timestamptz) to service_role;
revoke execute on function public.ops_totals(timestamptz) from public, anon, authenticated;
grant execute on function public.ops_totals(timestamptz) to service_role;
