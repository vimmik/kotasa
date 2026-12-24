-- Payment SMS (Kavi, 2026-12-24). A payment counts only once the person who got the money confirms it
-- (the app now sends every payment someone else records to settlement_claims, whatever its date).
-- The person who got the money gets an SMS when it is marked as paid; the person who paid gets one
-- when it is marked as received. No SMS fee. They count towards the group's monthly SMS limit, and
-- a prepaid group uses credits for them.
-- Only adds things: older app code never reads this column or table.

-- On for every group, but nothing goes out unless the group's SMS is on (sms_enabled).
alter table public.org_settings
  add column if not exists payment_sms boolean not null default true;

create table if not exists public.payment_sms_logs (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references public.orgs (id) on delete cascade,
  person_id         uuid not null, -- who the SMS is for
  by_person         uuid,          -- who marked or confirmed the payment
  kind              text not null check (kind in ('marked', 'received')),
  ref_id            uuid not null, -- the waiting payment (settlement_claims) or the payment (settlements)
  phone             text not null,
  message           text not null,
  -- sending: saved before the SMS goes out, so the same one is never sent twice.
  -- skipped: not sent, over the monthly limit or out of credits (see provider_response).
  status            text not null check (status in ('sending', 'sent', 'failed', 'skipped')),
  provider_response text,
  created_at        timestamptz not null default now(),
  foreign key (org_id, person_id) references public.members (org_id, id) on delete cascade,
  foreign key (org_id, by_person) references public.members (org_id, id) on delete set null (by_person)
);
create unique index if not exists payment_sms_logs_once_idx
  on public.payment_sms_logs (org_id, kind, ref_id, person_id);
create index if not exists payment_sms_logs_org_created_idx on public.payment_sms_logs (org_id, created_at desc);
alter table public.payment_sms_logs enable row level security;
revoke all on public.payment_sms_logs from anon, authenticated;

-- Merging two member rows (20261224000000), plus waiting payments and payment SMS.
create or replace function public.merge_members(p_org uuid, p_from uuid, p_to uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_from public.members;
  v_to   public.members;
begin
  if p_from = p_to then return; end if;
  -- Merging rewrites history, closed dates included (see guard_closed_books).
  perform set_config('kotasa.allow_closed', 'on', true);
  select * into v_from from public.members where org_id = p_org and id = p_from for update;
  select * into v_to   from public.members where org_id = p_org and id = p_to for update;
  if v_from.id is null or v_to.id is null then
    raise exception 'merge_members: both members must be in this group';
  end if;
  if exists (
    select 1 from public.orders a join public.orders b
      on b.org_id = a.org_id and b.order_date = a.order_date and b.meal = a.meal
    where a.org_id = p_org and a.person_id = p_from and b.person_id = p_to
  ) then
    raise exception 'merge_members: both have a meal order for the same day';
  end if;

  -- Shares in the same expense add up into one.
  update public.expense_shares t set amount = t.amount + f.amount
  from public.expense_shares f
  where t.org_id = p_org and f.org_id = p_org and t.expense_id = f.expense_id
    and t.person_id = p_to and f.person_id = p_from;
  delete from public.expense_shares s
  where s.org_id = p_org and s.person_id = p_from
    and exists (select 1 from public.expense_shares t where t.expense_id = s.expense_id and t.person_id = p_to);
  update public.expense_shares set person_id = p_to where org_id = p_org and person_id = p_from;

  update public.expenses set paid_by = p_to where org_id = p_org and paid_by = p_from;
  update public.expenses set created_by = p_to where org_id = p_org and created_by = p_from;
  update public.budgets set created_by = p_to where org_id = p_org and created_by = p_from;

  update public.orders set person_id = p_to where org_id = p_org and person_id = p_from;
  update public.orders set payee_id = p_to where org_id = p_org and payee_id = p_from;
  update public.orders set created_by = p_to where org_id = p_org and created_by = p_from;

  -- A payment between the two halves of one person means nothing once they are one.
  delete from public.settlements
  where org_id = p_org and ((from_person = p_from and to_person = p_to) or (from_person = p_to and to_person = p_from));
  update public.settlements set from_person = p_to where org_id = p_org and from_person = p_from;
  update public.settlements set to_person = p_to where org_id = p_org and to_person = p_from;
  update public.settlements set recorded_by = p_to where org_id = p_org and recorded_by = p_from;
  update public.settlements set deleted_by = p_to where org_id = p_org and deleted_by = p_from;
  update public.settlement_events set actor = p_to where org_id = p_org and actor = p_from;

  -- Payments waiting to be confirmed move too (they went away with the member row before).
  delete from public.settlement_claims
  where org_id = p_org and ((from_person = p_from and to_person = p_to) or (from_person = p_to and to_person = p_from));
  update public.settlement_claims set from_person = p_to where org_id = p_org and from_person = p_from;
  update public.settlement_claims set to_person = p_to where org_id = p_org and to_person = p_from;
  update public.settlement_claims set recorded_by = p_to where org_id = p_org and recorded_by = p_from;
  update public.settlement_claims set decided_by = p_to where org_id = p_org and decided_by = p_from;
  update public.payment_sms_logs set person_id = p_to where org_id = p_org and person_id = p_from;
  update public.payment_sms_logs set by_person = p_to where org_id = p_org and by_person = p_from;

  update public.sms_logs set person_id = p_to where org_id = p_org and person_id = p_from;
  update public.sms_logs set collector_id = p_to where org_id = p_org and collector_id = p_from;
  update public.org_settings set collector_id = p_to where org_id = p_org and collector_id = p_from;

  update public.meal_payers set member_id = p_to where org_id = p_org and member_id = p_from;
  update public.meal_payers set set_by = p_to where org_id = p_org and set_by = p_from;
  delete from public.meal_joins j
  where j.org_id = p_org and j.member_id = p_from
    and exists (select 1 from public.meal_joins t
                where t.org_id = p_org and t.join_date = j.join_date and t.meal = j.meal and t.member_id = p_to);
  update public.meal_joins set member_id = p_to where org_id = p_org and member_id = p_from;
  update public.meal_joins set created_by = p_to where org_id = p_org and created_by = p_from;

  delete from public.circle_members c
  where c.org_id = p_org and c.member_id = p_from
    and exists (select 1 from public.circle_members t where t.circle_id = c.circle_id and t.member_id = p_to);
  update public.circle_members set member_id = p_to where org_id = p_org and member_id = p_from;
  update public.circles set created_by = p_to where org_id = p_org and created_by = p_from;

  -- Co-payers (20261015): one person can't owe themselves; the same person twice adds up.
  update public.expense_copayers t set amount = t.amount + f.amount
  from public.expense_copayers f
  where t.org_id = p_org and f.org_id = p_org and t.expense_id = f.expense_id
    and t.member_id = p_to and f.member_id = p_from;
  delete from public.expense_copayers c
  where c.org_id = p_org and c.member_id = p_from
    and exists (select 1 from public.expense_copayers t where t.expense_id = c.expense_id and t.member_id = p_to);
  update public.expense_copayers set member_id = p_to where org_id = p_org and member_id = p_from;
  delete from public.expense_copayers c using public.expenses e
  where c.org_id = p_org and e.id = c.expense_id and c.member_id = e.paid_by;
  delete from public.meal_copayers
  where org_id = p_org and ((payer_id = p_from and member_id = p_to) or (payer_id = p_to and member_id = p_from));
  update public.meal_copayers set payer_id = p_to where org_id = p_org and payer_id = p_from;
  update public.meal_copayers t set amount = t.amount + f.amount
  from public.meal_copayers f
  where t.org_id = p_org and f.org_id = p_org and t.pay_date = f.pay_date and t.meal = f.meal
    and t.member_id = p_to and f.member_id = p_from;
  delete from public.meal_copayers c
  where c.org_id = p_org and c.member_id = p_from
    and exists (select 1 from public.meal_copayers t
                where t.org_id = p_org and t.pay_date = c.pay_date and t.meal = c.meal and t.member_id = p_to);
  update public.meal_copayers set member_id = p_to where org_id = p_org and member_id = p_from;

  delete from public.org_invites where org_id = p_org and member_id = p_from; -- its claim links
  update public.org_invites set created_by = p_to where org_id = p_org and created_by = p_from;
  update public.members set created_by = p_to where org_id = p_org and created_by = p_from;

  -- Closed balances (20261018): same rules as shares, the same person twice adds up.
  update public.org_closings set closed_by = p_to where org_id = p_org and closed_by = p_from;
  insert into public.org_closing_balances (closing_id, org_id, debtor, creditor, amount)
  select x.closing_id, p_org, x.d, x.c, sum(x.amount)
  from (select b.closing_id,
               case when b.debtor = p_from then p_to else b.debtor end as d,
               case when b.creditor = p_from then p_to else b.creditor end as c,
               b.amount
        from public.org_closing_balances b
        where b.org_id = p_org and (b.debtor = p_from or b.creditor = p_from)) x
  where x.d <> x.c
  group by x.closing_id, x.d, x.c
  on conflict (closing_id, debtor, creditor)
    do update set amount = public.org_closing_balances.amount + excluded.amount;
  delete from public.org_closing_balances
  where org_id = p_org and (debtor = p_from or creditor = p_from);

  delete from public.members where org_id = p_org and id = p_from;

  -- The one that stays keeps its own details and fills the gaps from the duplicate.
  update public.members set
    phone      = coalesce(phone, v_from.phone),
    email      = coalesce(email, v_from.email),
    profile_id = coalesce(profile_id, v_from.profile_id),
    status     = case when status = 'inactive' and v_from.status = 'active' then 'active'::person_status else status end
  where org_id = p_org and id = p_to;
end $$;

-- /ops counts (20261224000000), plus payment SMS.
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
      + (select count(*)::int from report_sms_logs l where l.org_id = o.id and l.status = 'sent' and l.created_at >= p_month_start)
      + (select count(*)::int from payment_sms_logs l where l.org_id = o.id and l.status = 'sent' and l.created_at >= p_month_start),
    (select count(*)::int from sms_logs l where l.org_id = o.id and l.status = 'failed' and l.created_at >= p_month_start)
      + (select count(*)::int from report_sms_logs l where l.org_id = o.id and l.status = 'failed' and l.created_at >= p_month_start)
      + (select count(*)::int from payment_sms_logs l where l.org_id = o.id and l.status = 'failed' and l.created_at >= p_month_start),
    (select count(*)::int from expenses e where e.org_id = o.id and e.created_at >= now() - interval '30 days'),
    (select count(*)::int from settlements t where t.org_id = o.id and t.deleted_at is null and t.created_at >= now() - interval '30 days'),
    greatest((select max(e.created_at) from expenses e where e.org_id = o.id),
             (select max(r.created_at) from orders r where r.org_id = o.id),
             (select max(t.created_at) from settlements t where t.org_id = o.id and t.deleted_at is null)),
    (select count(*)::int from sms_topups u where u.org_id = o.id and u.status = 'pending')
  from orgs o
  left join org_settings s on s.org_id = o.id;
$$;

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
        union select t.org_id from settlements t where t.deleted_at is null and t.created_at >= now() - interval '7 days') x),
    'me_users_30d', (select count(distinct pe.profile_id) from personal_expenses pe where pe.created_at >= now() - interval '30 days'),
    'sms_sent_month', (select count(*) from sms_logs l where l.status = 'sent' and l.created_at >= p_month_start)
                      + (select count(*) from report_sms_logs l where l.status = 'sent' and l.created_at >= p_month_start)
                      + (select count(*) from payment_sms_logs l where l.status = 'sent' and l.created_at >= p_month_start),
    'sms_failed_month', (select count(*) from sms_logs l where l.status = 'failed' and l.created_at >= p_month_start)
                        + (select count(*) from report_sms_logs l where l.status = 'failed' and l.created_at >= p_month_start)
                        + (select count(*) from payment_sms_logs l where l.status = 'failed' and l.created_at >= p_month_start),
    'credits_used_month', (select coalesce(-sum(c.credits), 0) from sms_credit_entries c
                           where c.kind in ('usage', 'refund') and c.created_at >= p_month_start),
    'topups_month', (select coalesce(sum(u.amount), 0) from sms_topups u where u.status = 'approved' and u.decided_at >= p_month_start),
    'pending_topups', (select count(*) from sms_topups u where u.status = 'pending')
  );
$$;
