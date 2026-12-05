-- Me: put an entry in one budget (Kavi, 2026-12-05).
-- With two or more budgets, an entry used to count in every budget whose categories it fits. Now an
-- entry can be put in one budget, and then it counts in that budget only. A budget can also be set to
-- "Only what I put in it", so it never picks up entries by category (a trip fund next to the monthly budget).
-- Only adds things: older app code never reads these columns.

alter table public.personal_budgets
  add column if not exists picked_only boolean not null default false;

-- The composite key lets an entry point at a budget of the same profile only.
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'personal_budgets_profile_id_id_key') then
    alter table public.personal_budgets add constraint personal_budgets_profile_id_id_key unique (profile_id, id);
  end if;
end $$;

alter table public.personal_expenses
  add column if not exists budget_id uuid;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'personal_expenses_budget_fk') then
    alter table public.personal_expenses
      add constraint personal_expenses_budget_fk foreign key (profile_id, budget_id)
      references public.personal_budgets (profile_id, id) on delete set null (budget_id);
  end if;
end $$;

create index if not exists personal_expenses_budget_idx
  on public.personal_expenses (budget_id) where budget_id is not null;
