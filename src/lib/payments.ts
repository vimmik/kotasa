import "server-only";
import { walkEntries, type Entry } from "@/lib/between";
import { getClaims, type Claim } from "@/lib/claims";
import { orgDb } from "@/lib/org-db";
import { readAll } from "@/lib/paged";
import { round2, type LedgerRow } from "@/lib/types";

/** One thing a payment evened out, from my point of view. */
export type Covered = {
  entry: Entry;
  /** how much of it this payment took care of */
  amount: number;
  /** the entry came after the payment (the payment was paid in advance) */
  later: boolean;
};

export type MyPayment = {
  id: string;
  date: string;
  /** the other person */
  with: string;
  /** I paid them (else they paid me) */
  paid: boolean;
  amount: number;
  note: string;
  recordedBy: string | null;
  /** what it paid for, oldest first (first in, first out, lib/between.ts) */
  covered: Covered[];
  /** the part nothing between the two of us has used yet */
  unused: number;
};

/**
 * Every payment I made or got in one group, all time, newest first, each with what it paid for.
 * Per person, older amounts are paid off first (walkEntries), so a payment covers the oldest
 * open costs between the two of us; a payment made before the costs covers those that came after.
 * Also my payments still waiting for someone to confirm them ("paid earlier", lib/claims.ts).
 */
export async function getMyPayments(orgId: string, me: string): Promise<{ payments: MyPayment[]; waiting: Claim[] }> {
  if (!/^[0-9a-f-]{36}$/.test(me)) return { payments: [], waiting: [] };
  const db = orgDb(orgId);
  const [lines, recorded, claims] = await Promise.all([
    readAll<LedgerRow>((a, b) =>
      db
        .select("ledger")
        .or(`debtor.eq.${me},creditor.eq.${me}`)
        .order("entry_date", { ascending: false })
        .order("ref_id")
        .order("debtor")
        .range(a, b),
    ),
    readAll<{ id: string; recorded_by: string | null }>((a, b) =>
      db
        .select("settlements", "id, recorded_by")
        .or(`from_person.eq.${me},to_person.eq.${me}`)
        .order("id")
        .range(a, b),
    ),
    getClaims(orgId),
  ]);
  const by = new Map(recorded.map((r) => [r.id, r.recorded_by]));

  const byPerson = new Map<string, LedgerRow[]>();
  for (const l of lines) {
    l.amount = Number(l.amount);
    const other = l.debtor === me ? l.creditor : l.debtor;
    byPerson.set(other, [...(byPerson.get(other) ?? []), l]);
  }

  const payments: MyPayment[] = [];
  for (const [other, rows] of byPerson) {
    if (!rows.some((r) => r.source === "settlement")) continue;
    const entries = walkEntries(rows, me);
    const byKey = new Map(entries.map((e) => [e.key, e]));
    // Payments made in advance: a later cost took its share out of them.
    const usedLater = new Map<string, Covered[]>();
    for (const e of entries)
      for (const p of e.paidOff) {
        if (byKey.get(p.key)?.source !== "settlement" || e.source === "settlement") continue;
        usedLater.set(p.key, [...(usedLater.get(p.key) ?? []), { entry: e, amount: p.amount, later: true }]);
      }
    for (const e of entries) {
      if (e.source !== "settlement") continue;
      const r = e.rows[0];
      const covered: Covered[] = [
        ...e.paidOff
          .map((p) => ({ entry: byKey.get(p.key)!, amount: p.amount, later: false }))
          // a refund the other way is still a payment, not something it paid for
          .filter((c) => c.entry && c.entry.source !== "settlement"),
        ...(usedLater.get(e.key) ?? []),
      ];
      payments.push({
        id: r.ref_id,
        date: e.date,
        with: other,
        // stored reversed: the receiver is the debtor
        paid: r.creditor === me,
        amount: round2(Math.abs(e.value)),
        note: r.label === "Payment" ? "" : r.label,
        recordedBy: by.get(r.ref_id) ?? null,
        covered,
        unused: e.open,
      });
    }
  }
  payments.sort((a, b) => b.date.localeCompare(a.date) || b.amount - a.amount);

  const waiting = claims.filter((c) => c.status === "pending" && (c.from_person === me || c.to_person === me));
  return { payments, waiting };
}
