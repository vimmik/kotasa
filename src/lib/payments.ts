import "server-only";
import { walkEntries, type Entry } from "@/lib/between";
import { getClaims, type Claim } from "@/lib/claims";
import { orgDb } from "@/lib/org-db";
import { readAll } from "@/lib/paged";
import { createAdminClient } from "@/lib/supabase/server";
import { round2, type LedgerRow, type Settlement } from "@/lib/types";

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
  /** when it was recorded (tells two otherwise equal payments apart) */
  recordedAt: string | null;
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
    readAll<{ id: string; recorded_by: string | null; created_at: string }>((a, b) =>
      db
        .select("settlements", "id, recorded_by, created_at")
        .or(`from_person.eq.${me},to_person.eq.${me}`)
        .order("id")
        .range(a, b),
    ),
    getClaims(orgId),
  ]);
  const by = new Map(recorded.map((r) => [r.id, r]));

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
        recordedBy: by.get(r.ref_id)?.recorded_by ?? null,
        recordedAt: by.get(r.ref_id)?.created_at ?? null,
        covered,
        unused: e.open,
      });
    }
  }
  payments.sort((a, b) => b.date.localeCompare(a.date) || b.amount - a.amount);

  const waiting = claims.filter((c) => c.status === "pending" && (c.from_person === me || c.to_person === me));
  return { payments, waiting };
}

// ---------------- Deleting a payment recorded by mistake (20261224) ----------------

export type PaymentEvent = { action: "deleted" | "restored"; by: string | null; at: string };

/** A payment as recorded, without what it paid for. */
export type PaymentRow = {
  id: string;
  date: string;
  from: string;
  to: string;
  amount: number;
  note: string;
  recordedBy: string | null;
  recordedAt: string;
};

export type DeletedPayment = PaymentRow & { deletedAt: string; deletedBy: string | null };

/**
 * Who may delete (and restore) a payment: whoever recorded it, the receiver, or anyone who may
 * record any payment (owners and admins by default). delete_settlement() checks the same again.
 */
export function canDeletePayment(p: { recordedBy: string | null; to: string }, me: string, canRecordAny: boolean) {
  return canRecordAny || p.recordedBy === me || p.to === me;
}

const toRow = (s: Settlement): PaymentRow => ({
  id: s.id,
  date: s.paid_on,
  from: s.from_person,
  to: s.to_person,
  amount: Number(s.amount),
  note: s.note ?? "",
  recordedBy: s.recorded_by,
  recordedAt: s.created_at,
});

/**
 * The rest of the Payments page: live payments between two other people (all of them with
 * `canRecordAny`, else the ones I recorded), deleted payments I paid, got, recorded or may delete,
 * and who deleted or restored each one. Newest first.
 */
export async function getOtherPayments(orgId: string, me: string, canRecordAny: boolean) {
  const db = orgDb(orgId);
  const mine = `from_person.eq.${me},to_person.eq.${me},recorded_by.eq.${me}`;
  const [rows, log] = await Promise.all([
    readAll<Settlement>((a, b) => {
      const q = db.select("settlements");
      return (canRecordAny ? q : q.or(mine)).order("paid_on", { ascending: false }).order("id").range(a, b);
    }),
    // No log before the 20261224 migration has run: then nothing was deleted either.
    readAll<{ settlement_id: string; action: PaymentEvent["action"]; actor: string | null; created_at: string }>((a, b) =>
      db.select("settlement_events", "id, settlement_id, action, actor, created_at").order("created_at").order("id").range(a, b),
    ).catch(() => []),
  ]);

  const events = new Map<string, PaymentEvent[]>();
  for (const e of log) {
    const list = events.get(e.settlement_id) ?? [];
    list.push({ action: e.action, by: e.actor, at: e.created_at });
    events.set(e.settlement_id, list);
  }
  return {
    others: rows.filter((s) => !s.deleted_at && s.from_person !== me && s.to_person !== me).map(toRow),
    deleted: rows
      .filter((s) => s.deleted_at)
      .map((s): DeletedPayment => ({ ...toRow(s), deletedAt: s.deleted_at!, deletedBy: s.deleted_by ?? null }))
      .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt)),
    events,
  };
}

/** One payment of this group, deleted or not. */
export async function getPayment(orgId: string, id: string): Promise<PaymentRow | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const { data } = await orgDb(orgId).select("settlements").eq("id", id).maybeSingle();
  return data ? toRow(data as Settlement) : null;
}

export type PaymentChange = "deleted" | "restored" | "already" | "not_found" | "forbidden" | "closed" | "paid_again" | "failed";

/**
 * Delete or restore in one transaction (delete_settlement / restore_settlement, 20261224): the
 * database checks who is asking and closed books, and writes the log. What the payment paid for
 * follows by itself, because that is worked out from the ledger.
 */
export async function changePayment(orgId: string, id: string, by: string, change: "delete" | "restore"): Promise<PaymentChange> {
  const { data, error } = await createAdminClient().rpc(`${change}_settlement`, { p_org: orgId, p_id: id, p_by: by });
  return error ? "failed" : (data as PaymentChange);
}

/** The same payment (payer, receiver, amount) recorded in the last 24 hours, if there is one. */
export async function findSimilarPayment(orgId: string, p: { from: string; to: string; amount: number }): Promise<{ createdAt: string } | null> {
  const { data } = await orgDb(orgId)
    .select("settlements")
    .eq("from_person", p.from)
    .eq("to_person", p.to)
    .eq("amount", p.amount)
    .gt("created_at", new Date(Date.now() - 86400_000).toISOString())
    .order("created_at", { ascending: false });
  const found = ((data ?? []) as Settlement[]).find((s) => !s.deleted_at);
  return found ? { createdAt: found.created_at } : null;
}
