import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { orgDb } from "@/lib/org-db";
import { todayColombo } from "@/lib/time";

/**
 * A payment recorded by anyone but the person who got the money waits for them to confirm it, and
 * only then becomes a real payment (confirm_settlement_claim, 20261113). Until then it is not in the
 * ledger, so nobody's balance moves on someone's word alone. Which ones wait: lib/claim-rule.ts.
 */
export type Claim = {
  id: string;
  from_person: string;
  to_person: string;
  amount: number;
  paid_on: string;
  note: string | null;
  recorded_by: string | null;
  status: "pending" | "confirmed" | "declined" | "cancelled";
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
};

type Person = { id: string; registered: boolean; status: string };

/**
 * Who confirms: the receiver. A receiver without the app (or who has left) can't, so then anyone
 * with settle.record_any does (`null` here). Never the person who recorded it (see canDecide).
 */
export function confirmerFor(c: Pick<Claim, "to_person">, people: Map<string, Person>): string | null {
  const to = people.get(c.to_person);
  return to?.registered && to.status === "active" ? to.id : null;
}

export function canDecide(c: Claim, me: string, canRecordAny: boolean, people: Map<string, Person>) {
  if (c.status !== "pending" || c.recorded_by === me) return false;
  const who = confirmerFor(c, people);
  return who ? who === me : canRecordAny;
}

/** Waiting payments, plus ones decided in the last 14 days (so the payer sees "not received"). */
export async function getClaims(orgId: string): Promise<Claim[]> {
  const since = new Date(Date.now() - 14 * 86400_000).toISOString();
  const { data, error } = await orgDb(orgId)
    .select("settlement_claims")
    .or(`status.eq.pending,decided_at.gte.${since}`)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) return []; // before the migration has run
  return ((data ?? []) as Claim[]).map((c) => ({ ...c, amount: Number(c.amount) }));
}

export async function getClaim(orgId: string, id: string): Promise<Claim | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const { data } = await orgDb(orgId).select("settlement_claims").eq("id", id).maybeSingle();
  return data ? { ...(data as Claim), amount: Number((data as Claim).amount) } : null;
}

/** Save a waiting payment. The same form sent twice saves once (client_key); `id` only when it is new. */
export async function createClaim(
  orgId: string,
  c: { from: string; to: string; amount: number; paidOn: string; note: string | null; by: string; key: string | null },
): Promise<{ id?: string; error?: string }> {
  const db = orgDb(orgId);
  const { data: same } = await db
    .select("settlement_claims", "id, client_key")
    .eq("status", "pending")
    .eq("from_person", c.from)
    .eq("to_person", c.to)
    .eq("amount", c.amount)
    .limit(1);
  const found = (same ?? []) as { id: string; client_key: string | null }[];
  if (found.length) return found[0].client_key && found[0].client_key === c.key ? {} : { error: "This payment is already waiting to be confirmed. Record another one of the same amount after that one is confirmed." };
  const { data, error } = await db.insert("settlement_claims", {
    from_person: c.from,
    to_person: c.to,
    amount: c.amount,
    paid_on: c.paidOn,
    note: c.note,
    recorded_by: c.by,
    client_key: c.key,
  }).select("id").single();
  if (error?.code === "23505") return {}; // this form was already saved
  return error ? { error: "Couldn't save the payment. Try again." } : { id: (data as { id: string }).id };
}

/** Confirm: becomes a real payment, once. Returns that payment's id, or null when it wasn't confirmed. */
export async function confirmClaim(orgId: string, id: string, by: string): Promise<string | null> {
  const { data, error } = await createAdminClient().rpc("confirm_settlement_claim", {
    p_org: orgId,
    p_claim: id,
    p_by: by,
    p_today: todayColombo(),
  });
  const row = error ? null : (data as { settlement_id: string | null; status: string }[])[0];
  return row?.status === "confirmed" ? row.settlement_id : null;
}

/** Not received (by the confirmer) or cancelled (by whoever recorded it). Only while waiting; true when it did. */
export async function closeClaim(orgId: string, id: string, by: string, status: "declined" | "cancelled"): Promise<boolean> {
  const { data } = await orgDb(orgId)
    .update("settlement_claims", { status, decided_by: by, decided_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "pending")
    .select("id");
  return !!data?.length;
}
