-- "Fewest payments" chained through debts that were already paid (Kavi, 2026-12-06).
--
-- 20261206000000 (stable payments) worked out the plan from every expense, meal and SMS fee ever
-- recorded, then took the payments off it. A debt that had been paid long ago still made chains.
-- In the office, Mahesh once owed Kavi for lunches and paid it all. Then Mahesh bought Pramila's
-- lunch, and she was told to pay Kavi for it ("Pramila -> Mahesh -> Kavi"), although nobody owed
-- Kavi anything along that chain any more. Totals were right; who to pay made no sense.
--
-- Now group_balances replays the group in the order things were recorded, starting from the
-- frozen balances of the latest close (or nothing):
-- 1. Everything recorded between two payments (expenses, meals, SMS fees) is added to the
--    balances as they stood, simplified with those balances held fixed (simplify_with_frozen's
--    rule: a chain may run through a balance only as its second step, W owes X something new and
--    X still owes Y -> W pays Y), then pass_through. So a chain only goes through a debt that is
--    still open at that moment.
-- 2. Each payment comes off the balances as they stood just before it, exactly as in
--    20261206000000: on a line, exactly that much comes off that line and nothing else moves;
--    whatever doesn't fit a line between the same two people is routed with the rest held fixed.
-- The balances after each step are what the app showed at that moment.
-- Nets never change (they always equal the raw ledger). With "Fewest payments" off nothing
-- changes: balances are plain pairs.
--
-- Order: when each line was recorded (created_at of its expense, meal order, SMS or payment).
-- A meal co-payer row has no created_at; it counts from the start of its day.
-- Same arguments and result as before, so the app code needs no change.

create or replace function public.group_balances(
  p_org uuid, p_until date default '9999-12-31', p_circle uuid default null)
returns table (debtor uuid, creditor uuid, amount numeric)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_simplify boolean;
  v_close    uuid;
  v_from     date;
  v_state    jsonb;
  v_both     jsonb;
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

  if not v_simplify then
    -- Plain pairs: the frozen balances of the close (if any) and everything since, netted per pair.
    return query
      with rows as (
        select b.debtor as d, b.creditor as c, b.amount as v
        from org_closing_balances b where b.closing_id = v_close
        union all
        select l.debtor, l.creditor, l.amount
        from ledger l
        where l.org_id = p_org and l.entry_date <= p_until and (v_from is null or l.entry_date > v_from)
      ),
      net as (
        select least(d, c) as a, greatest(d, c) as b, sum(case when d < c then v else -v end) as v
        from rows group by 1, 2
      )
      select case when v > 0 then a else b end, case when v > 0 then b else a end, round(abs(v), 2)
      from net where abs(v) >= 0.01;
    return;
  end if;

  v_known := known_pairs(p_org, p_until);
  select s.collector_id::text into v_coll from org_settings s where s.org_id = p_org;

  -- Start: the frozen balances of the close, or nothing.
  select coalesce(jsonb_object_agg(x.k, x.v) filter (where x.v >= 0.01), '{}') into v_state
  from (select b.debtor::text || ':' || b.creditor::text as k, sum(b.amount) as v
        from org_closing_balances b where b.closing_id = v_close group by 1) x;

  for r in
    with lines as (
      select l.debtor, l.creditor, l.amount, l.source, l.ref_id,
             coalesce(x.created_at, o.created_at, sl.created_at, t.created_at,
                      l.entry_date::timestamp at time zone 'Asia/Colombo') as ts
      from ledger l
      left join expenses x     on l.source = 'expense'    and x.id = l.ref_id
      left join orders o       on l.source = 'meal'       and o.id = l.ref_id
      left join sms_logs sl    on l.source = 'sms'        and sl.id = l.ref_id
      left join settlements t  on l.source = 'settlement' and t.id = l.ref_id
      where l.org_id = p_org and l.entry_date <= p_until and (v_from is null or l.entry_date > v_from)
    ),
    -- seg = how many payments were recorded up to and including this line.
    numbered as (
      select lines.*,
             count(*) filter (where source = 'settlement')
               over (order by ts, ref_id rows between unbounded preceding and current row) as seg
      from lines
    ),
    -- Everything recorded after payment number seg (and before the next), per pair (a < b).
    seg_pairs as (
      select seg, least(n.debtor, n.creditor) as a, greatest(n.debtor, n.creditor) as b,
             sum(case when n.debtor < n.creditor then n.amount else -n.amount end) as v
      from numbered n where n.source <> 'settlement'
      group by 1, 2, 3
    ),
    steps as (
      select seg, 1 as kind, null::text as payer, null::text as payee, null::numeric as amount,
             coalesce(jsonb_object_agg(case when v > 0 then a || ':' || b else b || ':' || a end, abs(v))
                        filter (where abs(v) >= 0.01), '{}') as flow
      from seg_pairs group by seg
      union all
      -- A payment from X to Y is the ledger line "Y owes X".
      select seg, 0, n.creditor::text, n.debtor::text, n.amount, null::jsonb
      from numbered n where n.source = 'settlement'
    )
    select * from steps order by seg, kind
  loop
    if r.kind = 1 then
      -- 1. New lines since the last payment, chained only through balances still open now.
      if r.flow <> '{}'::jsonb then
        v_both := simplify_with_frozen_k(r.flow, v_state, v_known, v_coll);
        v_state := pass_through_k(net_flows(v_both->'frozen', v_both->'flow'), v_known);
      end if;
    else
      -- 2. A payment, against the balances as they stood just before it.
      v_key := r.payer || ':' || r.payee;
      v_line := coalesce((v_state->>v_key)::numeric, 0);
      if v_line >= r.amount - 0.005 then
        -- On a line: exactly that much comes off it.
        v_state := case when v_line - r.amount >= 0.01 then v_state || jsonb_build_object(v_key, v_line - r.amount)
                        else v_state - v_key end;
      else
        -- More than the line (or no line): the rest is new, the payee owes it back to the payer,
        -- routed with everything else held fixed.
        v_state := v_state - v_key;
        v_both := simplify_with_frozen_k(jsonb_build_object(r.payee || ':' || r.payer, r.amount - v_line),
                                         v_state, v_known, v_coll);
        v_state := pass_through_k(net_flows(v_both->'frozen', v_both->'flow'), v_known);
      end if;
    end if;
  end loop;
  -- Someone who paid more than they owed overall must not be left with anything to pay.
  v_state := pass_through_k(v_state, v_known);

  return query
    select split_part(e.key, ':', 1)::uuid, split_part(e.key, ':', 2)::uuid, round(e.value::numeric, 2)
    from jsonb_each_text(v_state) e
    where e.value::numeric >= 0.01;
end $$;

revoke execute on function public.group_balances(uuid, date, uuid) from public, anon, authenticated;
grant execute on function public.group_balances(uuid, date, uuid) to service_role;
