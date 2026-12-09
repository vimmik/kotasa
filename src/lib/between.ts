// What is between two members of one group, explained. Pure functions (no database), so the
// same numbers back the in-app page (g/[slug]/with/[id]) and the public bill (b/[token]/with/[id]).
//
// "Directly between you two" = every ledger line between just these two, netted (pair_balances).
// "To settle now" = group_balances, which may move money along chains ("fewest payments") or carry
// closed balances forward. The difference is explained with the chains that caused it.
import { round2, type LedgerRow } from "@/lib/types";

type PairLike = { debtor: string; creditor: string; amount: number };

const EPS = 0.005;

/** One thing that happened between the two people (an expense's lines are one entry). */
export type Entry = {
  key: string;
  rows: LedgerRow[];
  date: string;
  source: LedgerRow["source"];
  /** + the other person owes me (from my point of view) */
  value: number;
  /** what was directly between the two right after this entry, + they owe me */
  after: number;
  /** the part of |value| nothing has evened out yet (0 = settled) */
  open: number;
  /** the day it was fully evened out, and whether a payment did it */
  settledOn: string | null;
  settledBy: "payment" | "other" | null;
  /** the older open amounts this entry evened out, oldest first (so a payment says what it paid for) */
  paidOff: { key: string; amount: number }[];
};

/**
 * Every entry between me and one other person, oldest first, with a running balance and what is
 * still open. Older amounts are evened out first (first in, first out): a payment, or a cost the
 * other way, pays off the oldest open amounts. So "still open" reads like an unpaid-bills list.
 */
export function walkEntries(rows: LedgerRow[], me: string): Entry[] {
  const byKey = new Map<string, Entry>();
  for (const r of rows) {
    // Meal lines are one order each; only expenses have several lines under one id.
    const key = r.source === "expense" ? `expense-${r.ref_id}` : `${r.source}-${r.ref_id}-${r.debtor}-${r.creditor}`;
    const e = byKey.get(key) ?? {
      key,
      rows: [],
      date: r.entry_date,
      source: r.source,
      value: 0,
      after: 0,
      open: 0,
      settledOn: null,
      settledBy: null,
      paidOff: [],
    };
    e.rows.push(r);
    e.value += r.creditor === me ? Number(r.amount) : -Number(r.amount);
    byKey.set(key, e);
  }
  // Same day: costs before payments (a payment usually covers what was there that day).
  const list = [...byKey.values()]
    .map((e, i) => ({ e: { ...e, value: round2(e.value) }, i }))
    .sort(
      (a, b) =>
        a.e.date.localeCompare(b.e.date) ||
        Number(a.e.source === "settlement") - Number(b.e.source === "settlement") ||
        b.i - a.i, // rows come newest first
    )
    .map((x) => x.e);

  let balance = 0;
  const queue: Entry[] = []; // open amounts, all the same sign
  for (const e of list) {
    balance = round2(balance + e.value);
    e.after = balance;
    if (Math.abs(e.value) < EPS) continue;
    let left = Math.abs(e.value);
    const sign = Math.sign(e.value);
    while (left > EPS && queue.length && Math.sign(queue[0].value) !== sign) {
      const head = queue[0];
      const use = Math.min(head.open, left);
      head.open = round2(head.open - use);
      left = round2(left - use);
      e.paidOff.push({ key: head.key, amount: round2(use) });
      if (head.open < EPS) {
        head.open = 0;
        head.settledOn = e.date;
        head.settledBy = e.source === "settlement" ? "payment" : "other";
        queue.shift();
      }
    }
    e.open = round2(left);
    if (left > EPS) queue.push(e);
    else {
      e.open = 0;
      e.settledOn = e.date;
      e.settledBy = e.source === "settlement" ? "payment" : "other";
    }
  }
  return list;
}

export type Bucket = { kind: LedgerRow["source"]; sign: 1 | -1; total: number; count: number };

/** All-time totals by kind and direction; they add up to what is directly between the two. */
export function buckets(entries: Entry[]): Bucket[] {
  const order: LedgerRow["source"][] = ["expense", "meal", "sms", "settlement"];
  const out = new Map<string, Bucket>();
  for (const e of entries) {
    if (Math.abs(e.value) < EPS) continue;
    const sign = e.value > 0 ? 1 : -1;
    const k = `${e.source}:${sign}`;
    const b = out.get(k) ?? { kind: e.source, sign, total: 0, count: 0 };
    b.total = round2(b.total + e.value);
    b.count += 1;
    out.set(k, b);
  }
  return [...out.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || b.sign - a.sign);
}

/** "x owes y" as one signed number per pair of people. */
function signed(pairs: PairLike[]) {
  const m = new Map<string, number>();
  for (const p of pairs) {
    const [a, b] = p.debtor < p.creditor ? [p.debtor, p.creditor] : [p.creditor, p.debtor];
    const v = p.debtor < p.creditor ? Number(p.amount) : -Number(p.amount);
    m.set(`${a}|${b}`, (m.get(`${a}|${b}`) ?? 0) + v);
  }
  return (x: string, y: string) => {
    if (x === y) return 0;
    return x < y ? (m.get(`${x}|${y}`) ?? 0) : -(m.get(`${y}|${x}`) ?? 0);
  };
}

/** A debt that one move changed: `from` pays `to` less (it was passing through) or more (the shortcut). */
export type Link = { from: string; to: string };

/**
 * One move of money that changed what two people settle. `before`: the debts it replaced, as
 * chains of people (A pays B, B pays C = [A, B, C]). `now`: who pays whom instead. A move with
 * nothing in `now` is money that went round in a circle and cancelled out.
 */
export type Chain = { amount: number; before: string[][]; now: Link[] };

/**
 * Why "to settle now" between me and `other` isn't what is directly between us. Compares every
 * pair's settle amount with its direct amount; the changes add up to zero for each person (nets
 * never change), so they split into loops. Each loop through me and `other` is one move.
 * `rest` is what no loop explains (for example a close of the books); usually 0.
 */
export function explainMoves(me: string, other: string, direct: PairLike[], settle: PairLike[]) {
  const d = signed(direct);
  const s = signed(settle);
  const people = new Set<string>();
  for (const p of [...direct, ...settle]) people.add(p.debtor).add(p.creditor);

  // w.get(a).get(b) > 0: a owes b more now than directly (or b owes a less).
  const w = new Map<string, Map<string, number>>();
  const ids = [...people];
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j < ids.length; j++) {
      const [a, b] = [ids[i], ids[j]];
      const diff = round2(s(a, b) - d(a, b));
      if (Math.abs(diff) < EPS) continue;
      const [x, y] = diff > 0 ? [a, b] : [b, a];
      if (!w.has(x)) w.set(x, new Map());
      w.get(x)!.set(y, Math.abs(diff));
    }

  // + other owes me more than directly.
  const moved = round2(s(other, me) - d(other, me));
  const [start, end] = moved > 0 ? [other, me] : [me, other]; // the change itself: start -> end
  w.get(start)?.delete(end);
  let remaining = Math.abs(moved);
  const chains: Chain[] = [];

  for (let guard = 0; remaining > EPS && guard < 50; guard++) {
    // Shortest way back from `end` to `start`, so a loop is as small as it can be.
    const prev = new Map<string, string>([[end, ""]]);
    const todo = [end];
    while (todo.length && !prev.has(start)) {
      const x = todo.shift()!;
      for (const [y, v] of w.get(x) ?? []) {
        if (v < EPS || prev.has(y)) continue;
        prev.set(y, x);
        todo.push(y);
      }
    }
    if (!prev.has(start)) break;
    const path: string[] = [start];
    for (let x = start; x !== end; x = prev.get(x)!) path.unshift(prev.get(x)!);
    // path: end -> ... -> start
    let m = remaining;
    for (let i = 0; i + 1 < path.length; i++) m = Math.min(m, w.get(path[i])!.get(path[i + 1])!);
    m = round2(m);
    if (m < EPS) break;
    for (let i = 0; i + 1 < path.length; i++) {
      const row = w.get(path[i])!;
      row.set(path[i + 1], round2(row.get(path[i + 1])! - m));
    }
    remaining = round2(remaining - m);
    chains.push(toChain([start, ...path], m, d));
  }

  // The same move found twice (in two parts) reads as one.
  const merged: Chain[] = [];
  for (const c of chains) {
    const same = merged.find((x) => JSON.stringify([x.before, x.now]) === JSON.stringify([c.before, c.now]));
    if (same) same.amount = round2(same.amount + c.amount);
    else merged.push(c);
  }
  return { moved, chains: merged, rest: round2(Math.sign(moved) * remaining) };
}

/** A loop a -> b -> ... -> a (each step: owes more / is owed less) as the debts it replaced. */
function toChain(loop: string[], amount: number, d: (x: string, y: string) => number): Chain {
  // Each step a -> b: if b owed a directly, b now pays a less (that debt was passing through);
  // otherwise a pays b more (the shortcut).
  const steps = loop.slice(0, -1).map((a, i) => {
    const b = loop[i + 1];
    return d(b, a) > EPS ? { from: b, to: a, less: true } : { from: a, to: b, less: false };
  });
  // Read backwards, the debts that were passing through line up in the order money flows.
  steps.reverse();
  const lastNew = steps.map((x) => !x.less).lastIndexOf(true);
  const ordered = lastNew < 0 ? steps : [...steps.slice(lastNew + 1), ...steps.slice(0, lastNew + 1)];

  const before: string[][] = [];
  for (const x of ordered.filter((y) => y.less)) {
    const last = before.at(-1);
    if (last && last.at(-1) === x.from) last.push(x.to);
    else before.push([x.from, x.to]);
  }
  const now = ordered.filter((x) => !x.less).map((x) => ({ from: x.from, to: x.to }));
  return { amount, before, now };
}
