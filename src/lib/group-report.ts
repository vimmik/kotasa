import "server-only";
// A whole group's week or month: every expense (with who paid and how it was split), meal orders
// per person, totals by category, by payer and by person. Balances and payments only for people who
// already see every balance (canSeeOverview), so a member's report never shows more than the app does.
import { getPairs, listMembers, type Pair } from "@/lib/ledger";
import { getCategories } from "@/lib/org-config";
import { orgDb } from "@/lib/org-db";
import { readAll } from "@/lib/paged";
import { round2, type MemberWithLogin } from "@/lib/types";

export type GroupExpense = {
  id: string;
  title: string;
  amount: number;
  category: string;
  paid_by: string;
  expense_date: string;
  expense_shares: { person_id: string; amount: number }[];
};

export type GroupReport = {
  people: MemberWithLogin[];
  names: Map<string, string>;
  categories: Map<string, { label: string; icon: string }>;
  expenses: GroupExpense[];
  /** meal orders per person: count and amount */
  meals: { personId: string; count: number; amount: number }[];
  totals: { expenses: number; meals: number };
  byCategory: { key: string; amount: number }[];
  byPayer: { personId: string; amount: number }[];
  byPerson: { personId: string; amount: number }[];
  /** only with balances: true */
  payments?: { id: string; date: string; from: string; to: string; amount: number }[];
  pairs?: Pair[];
  balancesAt?: string | null;
};

const sumBy = (list: { k: string; v: number }[]) => {
  const m = new Map<string, number>();
  for (const x of list) m.set(x.k, round2((m.get(x.k) ?? 0) + x.v));
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};

export async function getGroupReport(
  orgId: string,
  period: { from: string; to: string },
  opts: { meals: boolean; balances: boolean; today: string },
): Promise<GroupReport> {
  const db = orgDb(orgId);
  const past = period.to < opts.today;
  const [people, cats, expenses, orders, payments, pairs] = await Promise.all([
    listMembers(orgId, { includeInactive: true }),
    getCategories(orgId, { includeArchived: true }),
    readAll<GroupExpense>((a, b) =>
      db
        .select("expenses", "id, title, amount, category, paid_by, expense_date, expense_shares(person_id, amount)")
        .gte("expense_date", period.from)
        .lte("expense_date", period.to)
        .order("expense_date", { ascending: false })
        .order("id")
        .range(a, b),
    ),
    opts.meals
      ? readAll<{ person_id: string; unit_price: number; qty: number }>((a, b) =>
          db
            .select("orders", "person_id, unit_price, qty")
            .gte("order_date", period.from)
            .lte("order_date", period.to)
            .order("id")
            .range(a, b),
        )
      : Promise.resolve([]),
    opts.balances
      ? // From the ledger, so deleted payments are left out (receiver = debtor, payer = creditor).
        readAll<{ ref_id: string; entry_date: string; debtor: string; creditor: string; amount: number }>((a, b) =>
          db
            .select("ledger", "ref_id, entry_date, debtor, creditor, amount")
            .eq("source", "settlement")
            .gte("entry_date", period.from)
            .lte("entry_date", period.to)
            .order("entry_date", { ascending: false })
            .order("ref_id")
            .range(a, b),
        )
      : Promise.resolve(null),
    // A past period: balances as they stood at its end. This one: as they are now.
    opts.balances ? getPairs(orgId, past ? { until: period.to } : {}) : Promise.resolve(null),
  ]);

  const meals = sumBy(orders.map((o) => ({ k: o.person_id, v: Number(o.unit_price) * o.qty })));
  const mealCount = new Map<string, number>();
  for (const o of orders) mealCount.set(o.person_id, (mealCount.get(o.person_id) ?? 0) + o.qty);
  const mealTotal = round2(meals.reduce((s, [, v]) => s + v, 0));

  return {
    people,
    names: new Map(people.map((p) => [p.id, p.full_name])),
    categories: new Map(cats.map((c) => [c.key, { label: c.label, icon: c.icon }])),
    expenses: expenses.map((e) => ({ ...e, amount: Number(e.amount) })),
    meals: meals.map(([personId, amount]) => ({ personId, amount, count: mealCount.get(personId) ?? 0 })),
    totals: { expenses: round2(expenses.reduce((s, e) => s + Number(e.amount), 0)), meals: mealTotal },
    byCategory: sumBy(expenses.map((e) => ({ k: e.category, v: Number(e.amount) }))).map(([key, amount]) => ({ key, amount })),
    byPayer: sumBy(expenses.map((e) => ({ k: e.paid_by, v: Number(e.amount) }))).map(([personId, amount]) => ({ personId, amount })),
    byPerson: sumBy([
      ...expenses.flatMap((e) => e.expense_shares.map((s) => ({ k: s.person_id, v: Number(s.amount) }))),
      ...orders.map((o) => ({ k: o.person_id, v: Number(o.unit_price) * o.qty })),
    ]).map(([personId, amount]) => ({ personId, amount })),
    ...(payments && pairs
      ? {
          payments: payments.map((p) => ({ id: p.ref_id, date: p.entry_date, from: p.creditor, to: p.debtor, amount: Number(p.amount) })),
          pairs,
          balancesAt: past ? period.to : null,
        }
      : {}),
  };
}
