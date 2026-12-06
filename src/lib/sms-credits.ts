import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { orgDb } from "@/lib/org-db";
import type { OrgSettings } from "@/lib/types";

// Prepaid SMS (Kavi, 2026-12-06): a group buys credits from Vimmik, 1 credit = 1 SMS part (what
// Text.lk charges). Every SMS a prepaid group sends takes its credits first; no credits, no SMS.
// Groups made before the 20261206000300 migration have sms_prepaid = false and send as before.

/** Does this group pay for its SMS with credits? Missing before the migration = no. */
export const isPrepaid = (s: OrgSettings) => s.sms_prepaid === true;

/** Credits this group has left, or null when that can't be read (before the migration). */
export async function creditsLeft(orgId: string): Promise<number | null> {
  const { data, error } = await createAdminClient().rpc("sms_credits_left", { p_org: orgId });
  return error ? null : Number(data ?? 0);
}

/** Take the credits for one SMS just before sending it. False = not enough left (nothing taken). */
export async function takeCredits(orgId: string, credits: number, note: string): Promise<boolean> {
  const { data, error } = await createAdminClient().rpc("take_sms_credits", {
    p_org: orgId,
    p_credits: credits,
    p_note: note,
  });
  return !error && !!data;
}

/** Give credits back when the provider refused an SMS they were taken for. */
export async function giveBackCredits(orgId: string, credits: number, note: string) {
  await orgDb(orgId).insert("sms_credit_entries", { credits, kind: "refund", note });
}

/** Take the credits for one SMS when the group is prepaid; a free group always may send. */
export async function chargeSms(org: { id: string }, settings: OrgSettings, credits: number, note: string) {
  if (!isPrepaid(settings)) return { ok: true, taken: 0 };
  const ok = await takeCredits(org.id, credits, note);
  return { ok, taken: ok ? credits : 0 };
}

export type PlatformSettings = { sms_credit_price: number | null; pay_details: string | null };

/** The platform's own settings (price per credit, where to pay). Null before the migration. */
export async function platformSettings(): Promise<PlatformSettings | null> {
  const { data, error } = await createAdminClient()
    .from("platform_settings")
    .select("sms_credit_price, pay_details")
    .eq("id", 1)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as { sms_credit_price: number | string | null; pay_details: string | null };
  return { sms_credit_price: row.sms_credit_price === null ? null : Number(row.sms_credit_price), pay_details: row.pay_details };
}

export type Topup = {
  id: string;
  org_id: string;
  credits: number;
  amount: number;
  reference: string | null;
  status: "pending" | "approved" | "declined" | "cancelled";
  requested_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  created_at: string;
};

/** A group's latest credit requests, newest first. */
export async function groupTopups(orgId: string, limit = 8): Promise<Topup[]> {
  const { data, error } = await orgDb(orgId)
    .select("sms_topups")
    .order("created_at", { ascending: false })
    .limit(limit);
  return error ? [] : ((data ?? []) as Topup[]).map((t) => ({ ...t, amount: Number(t.amount) }));
}
