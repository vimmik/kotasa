-- Paying part of a balance moved other people's balances too (Kavi, 2026-12-06).
--
-- With "Fewest payments" on, group_balances simplified everything, payments included, from
-- scratch on every call. A payment changes the debts between people, so the next run could route
-- the chains differently. Nimal owed Kasun 1,300 and paid him 500. He was then told he owed
-- Kasun 500 (not 800) and Dilini 300, and other people's lines moved too. Nets were right, but
-- it looked as if more had come off than he paid.
--
-- Now:
-- 1. The plan is worked out from everything except payments: expenses, meals, SMS fees and the
--    frozen balances of a close, simplified as before (chains, then pass_through).
-- 2. Payments are applied one at a time, in the order they were recorded, each to the balances
--    as they stood just before it (the plan plus the payments before it), which is what people
--    were shown when they paid. A payment on a line takes exactly that much off that line and
--    leaves every other line alone.
-- 3. Only what a payment can't take off a line between the same two people (paying someone you
--    weren't shown a balance with, or more than it) is new: it is routed with the balances held
--    fixed (simplify_with_frozen's rule), then pass_through.
-- "Known" pairs (who may be told to pay whom) now come from expenses, meals and SMS fees only,
-- so a payment can't change the plan through them either. They are read once per call
-- (known_pairs) and passed to the *_k functions; the old functions are thin wrappers.
-- Nets never change (they always equal the raw ledger). With "Fewest payments" off, nothing
-- changes: balances are plain pairs.

-- People who share an expense, meal or SMS fee line, both ways ("x:y" -> true).
create or replace function public.known_pairs(p_org uuid, p_until date)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(k.key, true), '{}')
  from (select l.debtor::text || ':' || l.creditor::text as key from ledger l
        where l.org_id = p_org and l.entry_date <= p_until and l.source <> 'settlement'
        union
        select l.creditor::text || ':' || l.debtor::text from ledger l
        where l.org_id = p_org and l.entry_date <= p_until and l.source <> 'settlement') k;
$$;

-- simplify_flows (20261018) with the known pairs and collector passed in.
create or replace function public.simplify_flows_k(p_flow jsonb, p_known jsonb, p_coll text)
returns jsonb language plpgsql immutable set search_path = public as $$
declare
  v_flow  jsonb := p_flow;
  v_xz numeric;
  r record;
  i int := 0;
begin
  loop
    i := i + 1;
    exit when i > 10000; -- each step cuts the total moved by >= 0.01, so this is only a guard

    with f as (
      select split_part(e.key, ':', 1) as d, split_part(e.key, ':', 2) as c, e.value::numeric as a
      from jsonb_each_text(v_flow) e where e.value::numeric >= 0.01
    )
    select f1.d as x, f1.c as y, f2.c as z, least(f1.a, f2.a) as m into r
    from f f1 join f f2 on f2.d = f1.c and f2.c <> f1.d
    where p_known ? (f1.d || ':' || f2.c) or f2.c = p_coll
    order by (p_known ? (f1.d || ':' || f2.c)) desc, least(f1.a, f2.a) desc, f1.d, f1.c, f2.c
    limit 1;
    exit when not found;

    v_xz := coalesce((v_flow->>(r.x || ':' || r.z))::numeric, 0) + r.m
            - coalesce((v_flow->>(r.z || ':' || r.x))::numeric, 0);
    v_flow := v_flow || jsonb_build_object(
      r.x || ':' || r.y, (v_flow->>(r.x || ':' || r.y))::numeric - r.m,
      r.y || ':' || r.z, (v_flow->>(r.y || ':' || r.z))::numeric - r.m,
      r.x || ':' || r.z, greatest(v_xz, 0),
      r.z || ':' || r.x, greatest(-v_xz, 0));
  end loop;
  return v_flow;
end $$;

-- simplify_with_frozen (20261023) with the known pairs and collector passed in.
create or replace function public.simplify_with_frozen_k(p_flow jsonb, p_frozen jsonb, p_known jsonb, p_coll text)
returns jsonb language plpgsql immutable set search_path = public as $$
declare
  v_flow   jsonb := p_flow;
  v_frozen jsonb := p_frozen;
  v_xz numeric;
  r record;
  i int := 0;
begin
  loop
    i := i + 1;
    exit when i > 10000; -- each step cuts the total owed by >= 0.01, so this is only a guard

    with f as (
      select split_part(e.key, ':', 1) as d, split_part(e.key, ':', 2) as c, e.value::numeric as a, false as fixed
      from jsonb_each_text(v_flow) e where e.value::numeric >= 0.01
      union all
      select split_part(e.key, ':', 1), split_part(e.key, ':', 2), e.value::numeric, true
      from jsonb_each_text(v_frozen) e where e.value::numeric >= 0.01
    )
    select f1.d as x, f1.c as y, f2.c as z, least(f1.a, f2.a) as m, f2.fixed as fixed into r
    from f f1 join f f2 on f2.d = f1.c and f2.c <> f1.d
    where not f1.fixed
      and (p_known ? (f1.d || ':' || f2.c) or f2.c = p_coll
           -- X and Z already have a balance between them (this also breaks up circles)
           or exists (select 1 from f f3 where (f3.d = f1.d and f3.c = f2.c) or (f3.d = f2.c and f3.c = f1.d)))
    order by (p_known ? (f1.d || ':' || f2.c)) desc, f2.fixed, least(f1.a, f2.a) desc, f1.d, f1.c, f2.c
    limit 1;
    exit when not found;

    v_xz := coalesce((v_flow->>(r.x || ':' || r.z))::numeric, 0) + r.m
            - coalesce((v_flow->>(r.z || ':' || r.x))::numeric, 0);
    v_flow := v_flow || jsonb_build_object(
      r.x || ':' || r.y, (v_flow->>(r.x || ':' || r.y))::numeric - r.m,
      r.x || ':' || r.z, greatest(v_xz, 0),
      r.z || ':' || r.x, greatest(-v_xz, 0));
    if r.fixed then
      v_frozen := v_frozen || jsonb_build_object(r.y || ':' || r.z, (v_frozen->>(r.y || ':' || r.z))::numeric - r.m);
    else
      v_flow := v_flow || jsonb_build_object(r.y || ':' || r.z, (v_flow->>(r.y || ':' || r.z))::numeric - r.m);
    end if;
  end loop;
  return jsonb_build_object('flow', v_flow, 'frozen', v_frozen);
end $$;

-- pass_through (20261113) with the known pairs passed in.
create or replace function public.pass_through_k(p_flow jsonb, p_known jsonb)
returns jsonb language plpgsql immutable set search_path = public as $$
declare
  v_flow  jsonb := p_flow;
  v_xz numeric;
  r record;
  i int := 0;
begin
  loop
    i := i + 1;
    exit when i > 10000; -- each step cuts the total moved by >= 0.01, so this is only a guard

    with f as (
      select split_part(e.key, ':', 1) as d, split_part(e.key, ':', 2) as c, e.value::numeric as a
      from jsonb_each_text(v_flow) e where e.value::numeric >= 0.01
    ),
    net as (
      select t.p, sum(t.v) as v
      from (select f.c as p, f.a as v from f union all select f.d, -f.a from f) t
      group by t.p
    )
    select n.d as x, o.d as y, o.c as z, least(n.a, o.a) as m into r
    from f o
    join net on net.p = o.d and net.v >= -0.005
    join f n on n.c = o.d and n.d <> o.c
    order by (p_known ? (n.d || ':' || o.c)) desc, least(n.a, o.a) desc, n.d, o.d, o.c
    limit 1;
    exit when not found;

    v_xz := coalesce((v_flow->>(r.x || ':' || r.z))::numeric, 0) + r.m
            - coalesce((v_flow->>(r.z || ':' || r.x))::numeric, 0);
    v_flow := v_flow || jsonb_build_object(
      r.x || ':' || r.y, (v_flow->>(r.x || ':' || r.y))::numeric - r.m,
      r.y || ':' || r.z, (v_flow->>(r.y || ':' || r.z))::numeric - r.m,
      r.x || ':' || r.z, greatest(v_xz, 0),
      r.z || ':' || r.x, greatest(-v_xz, 0));
  end loop;
  return v_flow;
end $$;

-- The old entry points, same arguments, now on the functions above.
create or replace function public.simplify_flows(p_org uuid, p_flow jsonb, p_until date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  return simplify_flows_k(p_flow, known_pairs(p_org, p_until),
                          (select s.collector_id::text from org_settings s where s.org_id = p_org));
end $$;

create or replace function public.simplify_with_frozen(p_org uuid, p_flow jsonb, p_frozen jsonb, p_until date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  return simplify_with_frozen_k(p_flow, p_frozen, known_pairs(p_org, p_until),
                                (select s.collector_id::text from org_settings s where s.org_id = p_org));
end $$;

create or replace function public.pass_through(p_org uuid, p_flow jsonb, p_until date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  return pass_through_k(p_flow, known_pairs(p_org, p_until));
end $$;

-- Two sets of flows ("debtor:creditor" -> amount), netted per pair.
create or replace function public.net_flows(p_a jsonb, p_b jsonb)
returns jsonb language sql immutable set search_path = public as $$
  with rows as (
    select split_part(e.key, ':', 1)::uuid as d, split_part(e.key, ':', 2)::uuid as c, e.value::numeric as v
    from jsonb_each_text(coalesce(p_a, '{}')) e
    union all
    select split_part(e.key, ':', 1)::uuid, split_part(e.key, ':', 2)::uuid, e.value::numeric
    from jsonb_each_text(coalesce(p_b, '{}')) e
  ),
  net as (
    select least(d, c) as a, greatest(d, c) as b, sum(case when d < c then v else -v end) as v
    from rows group by 1, 2
  )
  select coalesce(jsonb_object_agg(case when v > 0 then a || ':' || b else b || ':' || a end, abs(v))
                    filter (where abs(v) >= 0.01), '{}')
  from net;
$$;

create or replace function public.group_balances(
  p_org uuid, p_until date default '9999-12-31', p_circle uuid default null)
returns table (debtor uuid, creditor uuid, amount numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_simplify boolean;
  v_close    uuid;
  v_from     date;
  v_frozen   jsonb;
  v_flow     jsonb;
  v_both     jsonb;
  v_final    jsonb;
  v_known    jsonb;
  v_coll     text;
  v_line     numeric;
  v_key      text;
  r          record;
begin
  if p_circle is not null then
    return query select p.debtor, p.creditor, p.amount from pair_balances(p_org, p_until, p_circle) p;
    return;
  end if;
  v_simplify := coalesce((select s.simplify_debts from org_settings s where s.org_id = p_org), false);
  select c.id, c.closed_through into v_close, v_from
  from org_closings c where c.org_id = p_org and c.closed_through <= p_until
  order by c.closed_through desc limit 1;

  -- What everyone owes, per pair. When simplifying, payments are left out here and come off
  -- the plan afterwards (step 2 below); without it they are netted in, as before.
  if v_close is null then
    select coalesce(jsonb_object_agg(case when x.v > 0 then x.a || ':' || x.b else x.b || ':' || x.a end, abs(x.v))
                      filter (where abs(x.v) >= 0.01), '{}')
      into v_flow
    from (select least(l.debtor, l.creditor) as a, greatest(l.debtor, l.creditor) as b,
                 sum(case when l.debtor < l.creditor then l.amount else -l.amount end) as v
          from ledger l
          where l.org_id = p_org and l.entry_date <= p_until
            and (not v_simplify or l.source <> 'settlement')
          group by 1, 2) x;
    v_frozen := '{}';
  else
    -- Per pair (a < b), signed: + means a owes b.
    with
    frozen as (
      select least(b.debtor, b.creditor) as a, greatest(b.debtor, b.creditor) as b,
             sum(case when b.debtor < b.creditor then b.amount else -b.amount end) as v
      from org_closing_balances b where b.closing_id = v_close group by 1, 2
    ),
    since as (
      select least(l.debtor, l.creditor) as a, greatest(l.debtor, l.creditor) as b,
             sum(case when l.source = 'settlement' and not v_simplify
                      then case when l.debtor < l.creditor then l.amount else -l.amount end else 0 end) as paid,
             sum(case when l.source <> 'settlement'
                      then case when l.debtor < l.creditor then l.amount else -l.amount end else 0 end) as rest
      from ledger l
      where l.org_id = p_org and l.entry_date > v_from and l.entry_date <= p_until
      group by 1, 2
    ),
    j as (
      select coalesce(f.a, s.a) as a, coalesce(f.b, s.b) as b,
             coalesce(f.v, 0) as f, coalesce(s.paid, 0) as p, coalesce(s.rest, 0) as r
      from frozen f full join since s on s.a = f.a and s.b = f.b
    ),
    -- A payment the other way pays off the frozen amount first; only what's left over is new.
    paid as (
      select a, b, r,
             case when f * p < 0 then (case when abs(p) <= abs(f) then f + p else 0 end) else f end as f,
             case when f * p < 0 then (case when abs(p) <= abs(f) then 0 else f + p end) else p end as p
      from j
    ),
    -- Then anything else new the other way nets against what's left of it.
    applied as (
      select a, b,
             case when f * (p + r) < 0 then (case when abs(p + r) <= abs(f) then f + p + r else 0 end) else f end as f,
             case when f * (p + r) < 0 then (case when abs(p + r) <= abs(f) then 0 else f + p + r end) else p + r end as n
      from paid
    )
    select
      coalesce(jsonb_object_agg(case when x.f > 0 then x.a || ':' || x.b else x.b || ':' || x.a end, abs(x.f))
                 filter (where abs(x.f) >= 0.01), '{}'),
      coalesce(jsonb_object_agg(case when x.n > 0 then x.a || ':' || x.b else x.b || ':' || x.a end, abs(x.n))
                 filter (where abs(x.n) >= 0.01), '{}')
      into v_frozen, v_flow
    from applied x;
  end if;

  if not v_simplify then
    v_final := net_flows(v_frozen, v_flow);
  else
    v_known := known_pairs(p_org, p_until);
    select s.collector_id::text into v_coll from org_settings s where s.org_id = p_org;

    -- 1. The plan, from everything but payments.
    if v_close is null then
      v_flow := simplify_flows_k(v_flow, v_known, v_coll);
    else
      v_both := simplify_with_frozen_k(v_flow, v_frozen, v_known, v_coll);
      v_flow := v_both->'flow';
      v_frozen := v_both->'frozen';
    end if;
    v_final := pass_through_k(net_flows(v_frozen, v_flow), v_known);

    -- 2. Payments (since the close, if any), one at a time in the order they were recorded,
    -- each against the balances as they stood just before it.
    for r in
      select s.from_person::text as payer, s.to_person::text as payee, s.amount
      from settlements s
      where s.org_id = p_org and s.paid_on <= p_until and (v_from is null or s.paid_on > v_from)
      order by s.created_at, s.id
    loop
      v_key := r.payer || ':' || r.payee;
      v_line := coalesce((v_final->>v_key)::numeric, 0);
      if v_line >= r.amount - 0.005 then
        -- On a line: exactly that much comes off it.
        v_final := case when v_line - r.amount >= 0.01 then v_final || jsonb_build_object(v_key, v_line - r.amount)
                        else v_final - v_key end;
      else
        -- 3. More than the line (or no line): the rest is new, the payee owes it back to the payer,
        -- routed with everything else held fixed.
        v_final := v_final - v_key;
        v_both := simplify_with_frozen_k(jsonb_build_object(r.payee || ':' || r.payer, r.amount - v_line),
                                         v_final, v_known, v_coll);
        v_final := pass_through_k(net_flows(v_both->'frozen', v_both->'flow'), v_known);
      end if;
    end loop;
    -- Someone who paid more than they owed overall must not be left with anything to pay.
    v_final := pass_through_k(v_final, v_known);
  end if;

  return query
    select split_part(e.key, ':', 1)::uuid, split_part(e.key, ':', 2)::uuid, round(e.value::numeric, 2)
    from jsonb_each_text(v_final) e
    where e.value::numeric >= 0.01;
end $$;

revoke execute on function public.group_balances(uuid, date, uuid) from public, anon, authenticated;
grant execute on function public.group_balances(uuid, date, uuid) to service_role;

revoke execute on function public.known_pairs(uuid, date) from public, anon, authenticated;
grant execute on function public.known_pairs(uuid, date) to service_role;
revoke execute on function public.simplify_flows_k(jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.simplify_flows_k(jsonb, jsonb, text) to service_role;
revoke execute on function public.simplify_with_frozen_k(jsonb, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.simplify_with_frozen_k(jsonb, jsonb, jsonb, text) to service_role;
revoke execute on function public.pass_through_k(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.pass_through_k(jsonb, jsonb) to service_role;
revoke execute on function public.net_flows(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.net_flows(jsonb, jsonb) to service_role;
