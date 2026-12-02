import "server-only";
// One person's statement in one group for a week or a month: what they spent, who paid, what is
// settled and what is still open (and with whom), payments, and what to settle now. Used by the
// in-app Reports page, the public report link in the weekly / month-end SMS, and their PDF.
import { walkEntries, type Entry } from "@/lib/between";
import { getPairs, listMembers, summarize, type PersonBalance } from "@/lib/ledger";
import { getCategories, getMealSlots } from "@/lib/org-config";
import { orgDb } from "@/lib/org-db";
import { readAll } from "@/lib/paged";
import { payDetailsFor } from "@/lib/pay-details";
import { addDays, daysInMonth, fmtDay, fmtMonth, fmtWeek, isValidDate, weekStart } from "@/lib/time";
import { round2, rs, type LedgerRow, type MemberWithLogin } from "@/lib/types";

// ---------- Periods ----------

export type ReportPeriod = {
  kind: "week" | "month";
  from: string;
  to: string;
  /** "24 Nov - 30 Nov 2026" / "November 2026" */
  label: string;
  /** query string for this period: "week=2026-11-24" / "month=2026-11" */
  query: string;
  prev: string;
  /** null when the next period hasn't started yet */
  next: string | null;
};

type Search = Record<string, string | string[] | undefined>;

/** The week or month a report is for (?week=YYYY-MM-DD or ?month=YYYY-MM); this week by default. */
export function reportPeriod(sp: Search, today: string): ReportPeriod {
  const m = typeof sp.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month) ? sp.month : null;
  if (m) return monthPeriod(m, today);
  const w = typeof sp.week === "string" && isValidDate(sp.week) ? weekStart(sp.week) : weekStart(today);
  return weekPeriod(w, today);
}

export function weekPeriod(ws: string, today: string): ReportPeriod {
  const next = addDays(ws, 7);
  return {
    kind: "week",
    from: ws,
    to: addDays(ws, 6),
    label: `${fmtWeek(ws)} ${addDays(ws, 6).slice(0, 4)}`,
    query: `week=${ws}`,
    prev: `week=${addDays(ws, -7)}`,
    next: next <= today ? `week=${next}` : null,
  };
}

export function monthPeriod(month: string, today: string): ReportPeriod {
  const from = `${month}-01`;
  const to = `${month}-${String(daysInMonth(from)).padStart(2, "0")}`;
  const shift = (n: number) => {
    const [y, mm] = month.split("-").map(Number);
    const d = new Date(Date.UTC(y, mm - 1 + n, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  };
  return {
    kind: "month",
    from,
    to,
    label: fmtMonth(from),
    query: `month=${month}`,
    prev: `month=${shift(-1)}`,
    next: `${shift(1)}-01` <= today ? `month=${shift(1)}` : null,
  };
}

// ---------- Statement ----------

/** One person's part of an item, from my point of view: + they owe me, − I owe them. */
export type Link = { personId: string; value: number; open: number; settledOn: string | null; settledBy: Entry["settledBy"] };

export type StatementItem = {
  key: string;
  kind: "expense" | "meal" | "sms";
  refId: string;
  date: string;
  title: string;
  /** category icon name (expenses) */
  icon?: string;
  /** who paid for it (expense payer / meal payee / SMS collector) */
  paidBy: string | null;
  /** the whole bill (expenses and meal orders) */
  total: number | null;
  /** what I had / consumed */
  myShare: number;
  links: Link[];
};

export type Payment = { key: string; date: string; from: string; to: string; amount: number; note: string };

export type Statement = {
  me: MemberWithLogin;
  people: MemberWithLogin[];
  names: Map<string, string>;
  items: StatementItem[];
  payments: Payment[];
  /** every amount still open with each person, all time (not just this period), newest first */
  open: { personId: string; entries: Entry[]; total: number }[];
  balance: PersonBalance;
  payTo: Map<string, string>;
  totals: { share: number; owedToMe: number; iOwe: number; paid: number; received: number };
};

/** Status of an item as one word for lists and the PDF. */
export function itemStatus(it: { links: Link[] }) {
  const owed = it.links.filter((l) => Math.abs(l.value) >= 0.005);
  if (!owed.length) return { tone: "none" as const, text: "Nothing to settle" };
  const open = round2(owed.reduce((s, l) => s + l.open, 0));
  const whole = round2(owed.reduce((s, l) => s + Math.abs(l.value), 0));
  if (open < 0.005) {
    const last = owed.map((l) => l.settledOn ?? "").sort().at(-1);
    return { tone: "done" as const, text: last ? `Settled ${fmtDay(last)}` : "Settled" };
  }
  return { tone: "open" as const, text: open < whole - 0.004 ? `${rs(open)} open` : "Open" };
}

type ExpenseRow = {
  id: string;
  title: string;
  amount: number;
  category: string;
  paid_by: string;
  expense_date: string;
  expense_shares: { person_id: string; amount: number }[];
};
type OrderRow = { id: string; order_date: string; meal: string; item_name: string; qty: number; unit_price: number; payee_id: string | null };

export async function getStatement(orgId: string, memberId: string, period: { from: string; to: string }): Promise<Statement | null> {
  const db = orgDb(orgId);
  const [people, lines, expenses, orders, pairs, payTo, slots, cats] = await Promise.all([
    listMembers(orgId, { includeInactive: true }),
    // All time: an item's status depends on every payment since.
    readAll<LedgerRow>((a, b) =>
      db
        .select("ledger")
        .or(`debtor.eq.${memberId},creditor.eq.${memberId}`)
        .order("entry_date", { ascending: false })
        .order("ref_id")
        .order("debtor")
        .range(a, b),
    ),
    readAll<ExpenseRow>((a, b) =>
      db
        .select("expenses", "id, title, amount, category, paid_by, expense_date, expense_shares(person_id, amount)")
        .gte("expense_date", period.from)
        .lte("expense_date", period.to)
        .order("expense_date", { ascending: false })
        .order("id")
        .range(a, b),
    ),
    readAll<OrderRow>((a, b) =>
      db
        .select("orders", "id, order_date, meal, item_name, qty, unit_price, payee_id")
        .eq("person_id", memberId)
        .gte("order_date", period.from)
        .lte("order_date", period.to)
        .order("order_date", { ascending: false })
        .order("id")
        .range(a, b),
    ),
    getPairs(orgId),
    payDetailsFor(orgId),
    getMealSlots(orgId, { includeArchived: true }),
    getCategories(orgId, { includeArchived: true }),
  ]);
  const me = people.find((p) => p.id === memberId);
  if (!me) return null;
  const names = new Map(people.map((p) => [p.id, p.full_name]));
  const slotLabel = new Map(slots.map((s) => [s.key, s.label]));
  const catIcon = new Map(cats.map((c) => [c.key, c.icon]));
  for (const l of lines) l.amount = Number(l.amount);

  // Per person, oldest amounts are paid off first (lib/between.ts).
  const byPerson = new Map<string, LedgerRow[]>();
  for (const l of lines) {
    const other = l.debtor === memberId ? l.creditor : l.debtor;
    byPerson.set(other, [...(byPerson.get(other) ?? []), l]);
  }
  const links = new Map<string, Link[]>(); // "source:ref" -> one link per person
  const open: Statement["open"] = [];
  for (const [personId, rows] of byPerson) {
    const entries = walkEntries(rows, memberId);
    for (const e of entries) {
      const k = `${e.source}:${e.rows[0].ref_id}`;
      links.set(k, [...(links.get(k) ?? []), { personId, value: e.value, open: e.open, settledOn: e.settledOn, settledBy: e.settledBy }]);
    }
    const still = entries.filter((e) => e.open > 0.004).reverse();
    if (still.length) open.push({ personId, entries: still, total: round2(entries.reduce((s, e) => s + e.value, 0)) });
  }
  open.sort((a, b) => Math.abs(b.total) - Math.abs(a.total));

  const items: StatementItem[] = [];
  const seen = new Set<string>();
  for (const e of expenses) {
    const share = Number(e.expense_shares.find((s) => s.person_id === memberId)?.amount ?? 0);
    const l = links.get(`expense:${e.id}`) ?? [];
    if (share <= 0 && e.paid_by !== memberId && !l.length) continue;
    seen.add(`expense:${e.id}`);
    items.push({
      key: `expense-${e.id}`,
      kind: "expense",
      refId: e.id,
      date: e.expense_date,
      title: e.title,
      icon: catIcon.get(e.category),
      paidBy: e.paid_by,
      total: Number(e.amount),
      myShare: share,
      links: l,
    });
  }
  for (const o of orders) {
    seen.add(`meal:${o.id}`);
    items.push({
      key: `meal-${o.id}`,
      kind: "meal",
      refId: o.id,
      date: o.order_date,
      title: `${slotLabel.get(o.meal) ?? o.meal}: ${o.item_name}${o.qty > 1 ? ` ×${o.qty}` : ""}`,
      paidBy: o.payee_id,
      total: round2(Number(o.unit_price) * o.qty),
      myShare: round2(Number(o.unit_price) * o.qty),
      links: links.get(`meal:${o.id}`) ?? [],
    });
  }
  // Anything else in the period with someone: SMS fees, parts of a meal bill someone paid.
  const payments: Payment[] = [];
  for (const l of lines) {
    if (l.entry_date < period.from || l.entry_date > period.to) continue;
    if (l.source === "settlement") {
      // stored reversed: the receiver is the debtor
      payments.push({ key: l.ref_id, date: l.entry_date, from: l.creditor, to: l.debtor, amount: l.amount, note: l.label === "Payment" ? "" : l.label });
      continue;
    }
    const k = `${l.source}:${l.ref_id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const mine = lines.filter((x) => x.source === l.source && x.ref_id === l.ref_id);
    items.push({
      key: `${l.source}-${l.ref_id}`,
      kind: l.source as "meal" | "sms",
      refId: l.ref_id,
      date: l.entry_date,
      title: l.label,
      paidBy: l.source === "sms" ? l.creditor : null,
      total: null,
      myShare: l.source === "sms" ? round2(mine.filter((x) => x.debtor === memberId).reduce((s, x) => s + x.amount, 0)) : 0,
      links: links.get(k) ?? [],
    });
  }
  items.sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
  payments.sort((a, b) => b.date.localeCompare(a.date));

  const owed = items.flatMap((i) => i.links).map((l) => l.value);
  return {
    me,
    people,
    names,
    items,
    payments,
    open,
    balance: summarize(memberId, pairs),
    payTo,
    totals: {
      share: round2(items.reduce((s, i) => s + i.myShare, 0)),
      owedToMe: round2(owed.filter((v) => v > 0).reduce((s, v) => s + v, 0)),
      iOwe: round2(-owed.filter((v) => v < 0).reduce((s, v) => s + v, 0)),
      paid: round2(payments.filter((p) => p.from === memberId).reduce((s, p) => s + p.amount, 0)),
      received: round2(payments.filter((p) => p.to === memberId).reduce((s, p) => s + p.amount, 0)),
    },
  };
}
