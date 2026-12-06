// Which one budget a spending row counts in (Kavi, 2026-12-06: never in two at once).
// Pure, so the add forms can show the same answer the server works out.
import { periodRange, type Period } from "@/lib/periods";

export type PickBudget = {
  id: string;
  name: string;
  is_main: boolean;
  period: Period;
  starts_on: string;
  ends_on: string | null;
  /** null = all spending */
  categories: string[] | null;
  archived: boolean;
};

type Row = { counted: boolean; spent_on: string; category: string; budget_id?: string | null };

/** Does a budget take spending from this day? From its first period on and, for a trip, until its last day. */
function covers(b: PickBudget, day: string, payday: number | null) {
  if (b.period === "custom") return day >= b.starts_on && (!b.ends_on || day <= b.ends_on);
  return day >= periodRange(b.period, b.starts_on, { payday, startsOn: b.starts_on }).start;
}

/**
 * The budget a row goes to when nobody picked one: a budget made for its category (a trip's
 * first), else the main budget, else the first budget for all spending.
 */
export function autoBudget<B extends PickBudget>(category: string, day: string, budgets: B[], payday: number | null): B | null {
  const open = budgets.filter((b) => !b.archived && covers(b, day, payday));
  const forCategory = open.filter((b) => b.categories?.includes(category));
  return (
    forCategory.find((b) => b.period === "custom") ??
    forCategory[0] ??
    open.find((b) => b.is_main && !b.categories) ??
    open.find((b) => !b.categories) ??
    null
  );
}

/**
 * The one budget a row counts in: the one picked when it was added, else autoBudget. null = none.
 * `budgets` = the person's active budgets, so a row put in a budget that is gone now stays out
 * of the others.
 */
export function budgetFor(r: Row, budgets: PickBudget[], payday: number | null): string | null {
  if (!r.counted) return null;
  if (r.budget_id) return r.budget_id;
  return autoBudget(r.category, r.spent_on, budgets, payday)?.id ?? null;
}
