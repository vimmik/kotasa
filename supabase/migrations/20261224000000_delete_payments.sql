-- Delete a payment recorded by mistake (Kavi, 2026-12-24).
--
-- A payment is never removed from the table: deleted_at / deleted_by mark it, and the ledger view
-- leaves it out. Everything about money reads the ledger (group_balances, pair_balances, history,
-- bills, SMS, reports, the MCP tools), so a deleted payment stops counting everywhere at once.
--
-- What a payment paid for is not stored: lib/between.ts works it out from the ledger, oldest cost
-- first. So taking the payment out of the ledger makes those costs unpaid again, and putting it back
-- pays them again, in the same transaction. created_at never changes, so group_balances replays a
-- restored payment in its old place and the balances come back exactly as they were.
--
-- delete_settlement / restore_settlement check everything themselves (who is asking, closed books),
-- because the app talks to the database with the service role, which RLS policies don't apply to.
-- Browser keys still can't read or change anything: RLS is on with no policies, as on every table.
--
-- Safe on live data and with the app version before it: only new columns, a new table, and the same
-- functions with the same arguments. No existing row changes.

-- ---------- 1. Columns and the log ----------

alter table public.settlements
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid,
  add constraint settlements_org_id_id_key unique (org_id, id),
  add constraint settlements_deleted_by_fkey foreign key (org_id, deleted_by)
    references public.members (org_id, id) on delete set null (deleted_by);

-- Who deleted or restored which payment, and when. Rows are only ever added.
create table public.settlement_events (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.orgs (id) on delete cascade,
  settlement_id uuid not null,
  action        text not null check (action in ('deleted', 'restored')),
  actor         uuid,
  created_at    timestamptz not null default now(),
  foreign key (org_id, settlement_id) references public.settlements (org_id, id) on delete cascade,
  foreign key (org_id, actor) references public.members (org_id, id) on delete set null (actor)
);
create index settlement_events_org_idx on public.settlement_events (org_id, settlement_id, created_at);
alter table public.settlement_events enable row level security;
revoke all on public.settlement_events from anon, authenticated;
grant select, insert, update, delete on public.settlement_events to service_role;

-- Deleting or restoring moves money, so closed dates block it like any other change.
drop trigger settlements_closed on public.settlements;
create trigger settlements_closed before insert or update or delete on public.settlements
  for each row execute function public.guard_closed_books('paid_on', 'paid_on,from_person,to_person,amount,deleted_at');

-- ---------- 2. The ledger leaves deleted payments out ----------

-- As in 20261015, plus "deleted_at is null".
create or replace view public.ledger with (security_invoker = true) as
  select e.org_id, s.person_id as debtor, e.paid_by as creditor, s.amount,
         e.expense_date as entry_date, 'expense'::text as source, e.id as ref_id,
         e.title as label, e.circle_id
  from public.expense_shares s join public.expenses e on e.id = s.expense_id
  where s.person_id <> e.paid_by and s.amount > 0
  union all
  select o.org_id, o.person_id, o.payee_id, o.unit_price * o.qty,
         o.order_date, 'meal', o.id,
         coalesce(ms.label, initcap(o.meal)) || ': ' || o.item_name
           || case when o.qty > 1 then ' x' || o.qty else '' end,
         null::uuid
  from public.orders o
  left join public.org_meal_slots ms on ms.org_id = o.org_id and ms.key = o.meal
  where o.payee_id is not null and o.person_id <> o.payee_id
  union all
  select l.org_id, l.person_id, l.collector_id, l.fee,
         l.week_start + 6, 'sms', l.id, 'SMS fee', null::uuid
  from public.sms_logs l
  where l.status = 'sent' and l.fee > 0 and l.collector_id is not null and l.person_id <> l.collector_id
  union all
  select t.org_id, t.to_person, t.from_person, t.amount,
         t.paid_on, 'settlement', t.id, coalesce(t.note, 'Payment'), null::uuid
  from public.settlements t
  where t.deleted_at is null
  union all
  select e.org_id, e.paid_by, c.member_id, c.amount,
         e.expense_date, 'expense', e.id, e.title || ' (paid part)', e.circle_id
  from public.expense_copayers c join public.expenses e on e.id = c.expense_id
  where c.member_id <> e.paid_by
  union all
  select c.org_id, c.payer_id, c.member_id, c.amount,
         c.pay_date, 'meal', c.id, coalesce(ms.label, initcap(c.meal)) || ' bill (paid part)', null::uuid
  from public.meal_copayers c
  left join public.org_meal_slots ms on ms.org_id = c.org_id and ms.key = c.meal;

revoke all on public.ledger from anon, authenticated;

-- ---------- 3. Delete and restore ----------

-- The person who recorded it, the receiver, or anyone whose role may record any payment (owners and
-- admins by default). Only active members of the payment's own group.
create or replace function public.can_delete_settlement(p_org uuid, p_id uuid, p_by uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from settlements s
    join members m on m.org_id = s.org_id and m.id = p_by and m.status = 'active'
    join org_roles r on r.org_id = m.org_id and r.key = m.role_key
    where s.org_id = p_org and s.id = p_id
      and (s.recorded_by = m.id or s.to_person = m.id or 'settle.record_any' = any (r.permissions)));
$$;

-- status: 'deleted'; or nothing changed because 'already' (deleted before), 'not_found',
-- 'forbidden' or 'closed' (its date is in closed books).
create or replace function public.delete_settlement(p_org uuid, p_id uuid, p_by uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  s settlements%rowtype;
begin
  select * into s from settlements t where t.org_id = p_org and t.id = p_id;
  if not found then
    return 'not_found';
  end if;
  -- The same lock as record_settlement: one change at a time between these two people.
  perform pg_advisory_xact_lock(hashtextextended(
    p_org::text || ':' || least(s.from_person, s.to_person)::text || ':' || greatest(s.from_person, s.to_person)::text, 0));
  select * into s from settlements t where t.org_id = p_org and t.id = p_id for update;
  if not found then
    return 'not_found';
  end if;
  if not can_delete_settlement(p_org, p_id, p_by) then
    return 'forbidden';
  end if;
  if s.deleted_at is not null then
    return 'already';
  end if;
  if exists (select 1 from org_closings c where c.org_id = p_org and c.closed_through >= s.paid_on) then
    return 'closed';
  end if;

  update settlements t set deleted_at = clock_timestamp(), deleted_by = p_by where t.id = s.id;
  insert into settlement_events (org_id, settlement_id, action, actor) values (p_org, s.id, 'deleted', p_by);
  return 'deleted';
end $$;

-- status: 'restored'; or nothing changed because 'already' (not deleted), 'not_found', 'forbidden',
-- 'closed', or 'paid_again': the same person paid the same receiver after this was deleted. That
-- payment took the oldest open costs, the ones this payment had paid, so both would count twice.
create or replace function public.restore_settlement(p_org uuid, p_id uuid, p_by uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  s settlements%rowtype;
begin
  select * into s from settlements t where t.org_id = p_org and t.id = p_id;
  if not found then
    return 'not_found';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(
    p_org::text || ':' || least(s.from_person, s.to_person)::text || ':' || greatest(s.from_person, s.to_person)::text, 0));
  select * into s from settlements t where t.org_id = p_org and t.id = p_id for update;
  if not found then
    return 'not_found';
  end if;
  if not can_delete_settlement(p_org, p_id, p_by) then
    return 'forbidden';
  end if;
  if s.deleted_at is null then
    return 'already';
  end if;
  if exists (select 1 from org_closings c where c.org_id = p_org and c.closed_through >= s.paid_on) then
    return 'closed';
  end if;
  if exists (
    select 1 from settlements t
    where t.org_id = p_org and t.from_person = s.from_person and t.to_person = s.to_person
      and t.deleted_at is null and t.created_at > s.deleted_at
  ) then
    return 'paid_again';
  end if;

  update settlements t set deleted_at = null, deleted_by = null where t.id = s.id;
  insert into settlement_events (org_id, settlement_id, action, actor) values (p_org, s.id, 'restored', p_by);
  return 'restored';
end $$;

revoke execute on function public.can_delete_settlement(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.can_delete_settlement(uuid, uuid, uuid) to service_role;
revoke execute on function public.delete_settlement(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.delete_settlement(uuid, uuid, uuid) to service_role;
revoke execute on function public.restore_settlement(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.restore_settlement(uuid, uuid, uuid) to service_role;

-- ---------- 4. Recording: "a similar payment was already recorded" ----------

-- As in 20261023, but the same payment in the last 24 hours (was 10 minutes) asks first, a deleted
-- one doesn't count, and a form whose payment was deleted since returns 'deleted' (nothing saved).
create or replace function public.record_settlement(
  p_org uuid, p_from uuid, p_to uuid, p_amount numeric, p_paid_on date, p_note text,
  p_by uuid, p_key uuid, p_allow_duplicate boolean default false)
returns table (id uuid, status text, created_at timestamptz)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_id uuid;
  v_at timestamptz;
  v_gone timestamptz;
begin
  -- One payment at a time per pair, so two quick taps can't both pass the checks below.
  perform pg_advisory_xact_lock(hashtextextended(
    p_org::text || ':' || least(p_from, p_to)::text || ':' || greatest(p_from, p_to)::text, 0));

  if p_key is not null then
    select s.id, s.created_at, s.deleted_at into v_id, v_at, v_gone
    from settlements s where s.org_id = p_org and s.client_key = p_key;
    if v_id is not null then
      return query select v_id, case when v_gone is null then 'exists' else 'deleted' end, v_at;
      return;
    end if;
  end if;

  if not p_allow_duplicate then
    select s.id, s.created_at into v_id, v_at from settlements s
    where s.org_id = p_org and s.from_person = p_from and s.to_person = p_to and s.amount = p_amount
      and s.deleted_at is null and s.created_at > now() - interval '24 hours'
    order by s.created_at desc limit 1;
    if v_id is not null then
      return query select v_id, 'duplicate'::text, v_at;
      return;
    end if;
  end if;

  insert into settlements (org_id, from_person, to_person, amount, paid_on, note, recorded_by, client_key)
  values (p_org, p_from, p_to, p_amount, p_paid_on, p_note, p_by, p_key)
  returning settlements.id, settlements.created_at into v_id, v_at;
  return query select v_id, 'saved'::text, v_at;
end $$;

-- ---------- 5. Functions that read settlements themselves ----------

-- Merging two member rows (20261018), plus who deleted or restored a payment.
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

-- /ops counts (20261206000300) without deleted payments.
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
                      + (select count(*) from report_sms_logs l where l.status = 'sent' and l.created_at >= p_month_start),
    'sms_failed_month', (select count(*) from sms_logs l where l.status = 'failed' and l.created_at >= p_month_start)
                        + (select count(*) from report_sms_logs l where l.status = 'failed' and l.created_at >= p_month_start),
    'credits_used_month', (select coalesce(-sum(c.credits), 0) from sms_credit_entries c
                           where c.kind in ('usage', 'refund') and c.created_at >= p_month_start),
    'topups_month', (select coalesce(sum(u.amount), 0) from sms_topups u where u.status = 'approved' and u.decided_at >= p_month_start),
    'pending_topups', (select count(*) from sms_topups u where u.status = 'pending')
  );
$$;
