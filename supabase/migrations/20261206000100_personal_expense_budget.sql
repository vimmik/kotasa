-- Me: each spending entry counts in one budget only (Kavi, 2026-12-06).
--
-- Before, an entry counted in every budget whose categories took it, so with a main budget
-- ("all spending") and a "Trip" budget, the same Rs 5,000 dinner used up both. Now the person
-- can pick the budget when adding an entry (budget_id). An entry with no budget picked goes to one
-- budget by a fixed rule in lib/personal.ts (budgetFor): a budget for its category, else the main one.
--
-- Safe with the old app code: the column is nullable, and personal_spend only gains a column.

-- (profile_id, id) so an entry can only point at one of its own person's budgets.
alter table public.personal_budgets
  add constraint personal_budgets_profile_id_id_key unique (profile_id, id);

alter table public.personal_expenses add column if not exists budget_id uuid;

-- Deleting a budget hands its entries back to the automatic rule. (Removing a budget in the app
-- archives it; its entries then stay out of the other budgets.)
alter table public.personal_expenses
  add constraint personal_expenses_budget_fk foreign key (profile_id, budget_id)
  references public.personal_budgets (profile_id, id) on delete set null (budget_id);

create index if not exists personal_expenses_budget_idx
  on public.personal_expenses (budget_id) where budget_id is not null;

-- Same as 20261013000000_personal.sql, plus budget_id (own entries only; group shares have none).
-- The return type changes, so the function has to be dropped first.
drop function if exists public.personal_spend(uuid, date, date);

create function public.personal_spend(p_profile uuid, p_from date, p_to date)
returns table (
  source text, ref_id uuid, org_id uuid, org_name text, org_slug text, spent_on date,
  amount numeric, category text, title text, currency text, counted boolean, created_at timestamptz,
  budget_id uuid)
language sql stable security definer set search_path = public as $$
  with me as (
    select currency from profiles where id = p_profile
  ), mine as (
    select m.id as member_id, m.org_id, o.name, o.slug, o.currency
    from members m join orgs o on o.id = m.org_id
    where m.profile_id = p_profile
      and not exists (select 1 from personal_group_feed f
                      where f.profile_id = p_profile and f.org_id = m.org_id and not f.enabled)
  ), raw as (
    select 'manual'::text as source, e.id as ref_id, null::uuid as org_id, null::text as org_name,
           null::text as org_slug, e.spent_on, e.amount, e.category as cat, null::text as org_cat,
           e.title, (select currency from me) as currency, e.created_at, e.budget_id
    from personal_expenses e
    where e.profile_id = p_profile and e.spent_on between p_from and p_to
    union all
    select 'expense', e.id, mi.org_id, mi.name, mi.slug, e.expense_date, s.amount, null, e.category,
           e.title, mi.currency, e.created_at, null::uuid
    from mine mi
    join expense_shares s on s.org_id = mi.org_id and s.person_id = mi.member_id
    join expenses e on e.org_id = s.org_id and e.id = s.expense_id
    where s.amount > 0 and e.expense_date between p_from and p_to
    union all
    select 'meal', o.id, mi.org_id, mi.name, mi.slug, o.order_date, o.unit_price * o.qty, null, '__meal',
           coalesce(ms.label, initcap(o.meal)) || ': ' || o.item_name
             || case when o.qty > 1 then ' x' || o.qty else '' end,
           mi.currency, o.created_at, null::uuid
    from mine mi
    join orders o on o.org_id = mi.org_id and o.person_id = mi.member_id
    left join org_meal_slots ms on ms.org_id = o.org_id and ms.key = o.meal
    where o.order_date between p_from and p_to
    union all
    select 'sms', l.id, mi.org_id, mi.name, mi.slug, l.week_start + 6, l.fee, null, '__sms',
           'SMS fee', mi.currency, l.created_at, null::uuid
    from mine mi
    join sms_logs l on l.org_id = mi.org_id and l.person_id = mi.member_id
    where l.status = 'sent' and l.fee > 0 and l.collector_id is not null
      and l.week_start + 6 between p_from and p_to
  )
  select r.source, r.ref_id, r.org_id, r.org_name, r.org_slug, r.spent_on, r.amount,
         coalesce(r.cat, map.personal_key, dflt.key, 'other'),
         r.title, r.currency, r.currency = (select currency from me), r.created_at, r.budget_id
  from raw r
  left join personal_category_map map
    on map.profile_id = p_profile and map.org_id = r.org_id and map.org_category = r.org_cat
  left join personal_categories dflt
    on dflt.profile_id = p_profile and dflt.key = personal_default_key(r.org_cat)
  order by r.spent_on desc, r.created_at desc;
$$;

revoke execute on function public.personal_spend(uuid, date, date) from public, anon, authenticated;
grant execute on function public.personal_spend(uuid, date, date) to service_role;
