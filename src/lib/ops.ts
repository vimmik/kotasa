import "server-only";
import { notFound } from "next/navigation";
import { getCurrentProfile } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/server";
import { todayColombo } from "@/lib/time";
import type { Announcement } from "@/lib/announcements";
import { creditsLeft, type Topup } from "@/lib/sms-credits";
import type { Profile } from "@/lib/types";

// /ops: Kotasa's own admin panel (Kavi, 2026-12-06). Only the platform admin
// (profiles.is_platform_admin, set by hand in SQL) gets in; anyone else gets a 404.
// Usage only: counts, SMS and credits. Never anyone's expenses, balances or Me data.

/** The platform admin, or null for anyone else. */
export async function opsAdmin(): Promise<Profile | null> {
  const p = await getCurrentProfile();
  return p?.is_platform_admin === true ? p : null;
}

/** Pages: the platform admin, else 404 (so /ops can't be told apart from a missing page). */
export async function requireOpsAdmin(): Promise<Profile> {
  const p = await opsAdmin();
  if (!p) notFound();
  return p;
}

const monthStart = () => `${todayColombo().slice(0, 7)}-01T00:00:00+05:30`;

export type OpsTotals = {
  accounts: number;
  accounts_7d: number;
  accounts_30d: number;
  guests: number;
  groups: number;
  groups_30d: number;
  active_groups_7d: number;
  me_users_30d: number;
  sms_sent_month: number;
  sms_failed_month: number;
  credits_used_month: number;
  topups_month: number;
  pending_topups: number;
};

export async function getOpsTotals(): Promise<OpsTotals | null> {
  const { data, error } = await createAdminClient().rpc("ops_totals", { p_month_start: monthStart() });
  if (error || !data) return null;
  const t = data as Record<string, number | string>;
  return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Number(v)])) as OpsTotals;
}

export type GroupUsage = {
  org_id: string;
  name: string;
  slug: string;
  kind: string;
  created_at: string;
  members: number;
  with_app: number;
  sms_enabled: boolean;
  sms_prepaid: boolean;
  credits_left: number;
  sms_this_month: number;
  sms_failed_this_month: number;
  expenses_30d: number;
  payments_30d: number;
  last_activity: string | null;
  pending_topups: number;
};

/** Every group with its counts, most recently active first. */
export async function getGroupUsage(): Promise<GroupUsage[]> {
  const { data, error } = await createAdminClient().rpc("ops_group_usage", { p_month_start: monthStart() });
  if (error) return [];
  return ((data ?? []) as GroupUsage[]).sort(
    (a, b) => (b.last_activity ?? b.created_at).localeCompare(a.last_activity ?? a.created_at),
  );
}

export type CreditEntry = {
  id: string;
  credits: number;
  kind: "topup" | "gift" | "usage" | "refund" | "adjust";
  note: string | null;
  created_at: string;
};

/** A group's credit history, newest first. */
export async function creditEntries(orgId: string, limit = 40): Promise<CreditEntry[]> {
  const { data } = await createAdminClient()
    .from("sms_credit_entries")
    .select("id, credits, kind, note, created_at")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data ?? []) as CreditEntry[];
}

export type OpsTopup = Topup & { org_name: string; requester: string | null };

/** Credit requests: the pending ones (oldest first), or the latest of all (newest first). */
export async function listTopups(opts: { pending: boolean; orgId?: string; limit?: number }): Promise<OpsTopup[]> {
  let q = createAdminClient()
    .from("sms_topups")
    .select("*, orgs!sms_topups_org_id_fkey(name), profiles!sms_topups_requested_by_fkey(full_name)")
    .order("created_at", { ascending: opts.pending })
    .limit(opts.limit ?? 50);
  q = opts.pending ? q.eq("status", "pending") : q.neq("status", "pending");
  if (opts.orgId) q = q.eq("org_id", opts.orgId);
  const { data } = await q;
  type Row = Topup & { orgs: { name: string } | null; profiles: { full_name: string } | null };
  return ((data ?? []) as Row[]).map(({ orgs, profiles, ...t }) => ({
    ...t,
    amount: Number(t.amount),
    org_name: orgs?.name ?? "?",
    requester: profiles?.full_name ?? null,
  }));
}

export type AuditRow = {
  id: string;
  action: string;
  details: Record<string, unknown> | null;
  created_at: string;
  actor_name: string | null;
  org_name: string | null;
};

export async function auditLog(limit = 60): Promise<AuditRow[]> {
  const { data } = await createAdminClient()
    .from("ops_audit")
    .select("id, action, details, created_at, profiles!ops_audit_actor_fkey(full_name), orgs!ops_audit_org_id_fkey(name)")
    .order("created_at", { ascending: false })
    .limit(limit);
  type Row = Omit<AuditRow, "actor_name" | "org_name"> & {
    profiles: { full_name: string } | null;
    orgs: { name: string } | null;
  };
  return ((data ?? []) as unknown as Row[]).map(({ profiles, orgs, ...r }) => ({
    ...r,
    actor_name: profiles?.full_name ?? null,
    org_name: orgs?.name ?? null,
  }));
}

export async function listAnnouncements(limit = 30): Promise<Announcement[]> {
  const { data } = await createAdminClient()
    .from("announcements")
    .select("id, title, body, link, starts_at, ends_at, created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data ?? []) as Announcement[];
}

/** How many people closed each update. */
export async function dismissalCounts(ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const { data } = await createAdminClient().from("announcement_dismissals").select("announcement_id").in("announcement_id", ids);
  const counts = new Map<string, number>();
  for (const d of (data ?? []) as { announcement_id: string }[]) counts.set(d.announcement_id, (counts.get(d.announcement_id) ?? 0) + 1);
  return counts;
}

// ---------------- Changes (each one is written to ops_audit) ----------------

type Result = { error?: string };

async function audit(actor: Profile, action: string, orgId: string | null, details: Record<string, unknown>) {
  await createAdminClient().from("ops_audit").insert({ actor: actor.id, action, org_id: orgId, details });
}

/** Approve (adds the credits once) or decline a pending credit request. */
export async function decideTopup(admin: Profile, id: string, approve: boolean, note: string): Promise<Result> {
  const db = createAdminClient();
  const { data: t } = await db.from("sms_topups").select("org_id, credits, amount, status").eq("id", id).maybeSingle();
  const topup = t as { org_id: string; credits: number; amount: number; status: string } | null;
  if (!topup) return { error: "That request doesn't exist" };
  if (topup.status !== "pending") return { error: "That request was already handled" };
  if (approve) {
    const { data, error } = await db.rpc("approve_sms_topup", { p_topup: id, p_by: admin.id, p_note: note });
    if (error || !data) return { error: "That request was already handled" };
  } else {
    const { data, error } = await db
      .from("sms_topups")
      .update({ status: "declined", decided_by: admin.id, decided_at: new Date().toISOString(), decision_note: note || null })
      .eq("id", id)
      .eq("status", "pending")
      .select("id");
    if (error || !data?.length) return { error: "That request was already handled" };
  }
  await audit(admin, approve ? "topup.approve" : "topup.decline", topup.org_id, {
    topup: id,
    credits: topup.credits,
    amount: Number(topup.amount),
    note: note || undefined,
  });
  return {};
}

/** Give (or, with a minus number, take back) credits by hand. */
export async function giveCredits(admin: Profile, orgId: string, credits: number, note: string): Promise<Result> {
  if (credits < 0) {
    // Never below zero: a group can't owe credits.
    const left = await creditsLeft(orgId);
    if (left === null) return { error: "Couldn't read this group's credits. Try again." };
    if (-credits > left) return { error: `This group has only ${left} credits left, so take back ${left} at most.` };
  }
  const { error } = await createAdminClient()
    .from("sms_credit_entries")
    .insert({ org_id: orgId, credits, kind: credits > 0 ? "gift" : "adjust", note: note || null, created_by: admin.id });
  if (error) return { error: "Couldn't save that. Try again." };
  await audit(admin, credits > 0 ? "credits.give" : "credits.take", orgId, { credits, note: note || undefined });
  return {};
}

/** Prepaid (SMS needs credits) or free for one group. */
export async function setPrepaid(admin: Profile, orgId: string, prepaid: boolean): Promise<Result> {
  const { data, error } = await createAdminClient()
    .from("org_settings")
    .update({ sms_prepaid: prepaid })
    .eq("org_id", orgId)
    .select("org_id");
  if (error || !data?.length) return { error: "Couldn't change it. Try again." };
  await audit(admin, prepaid ? "sms.prepaid_on" : "sms.prepaid_off", orgId, {});
  return {};
}

export async function savePlatformSettings(admin: Profile, price: number | null, payDetails: string | null): Promise<Result> {
  const { error } = await createAdminClient()
    .from("platform_settings")
    .update({ sms_credit_price: price, pay_details: payDetails, updated_at: new Date().toISOString() })
    .eq("id", 1);
  if (error) return { error: "Couldn't save the settings. Try again." };
  await audit(admin, "settings.save", null, { sms_credit_price: price, pay_details: payDetails });
  return {};
}

export async function createAnnouncement(
  admin: Profile,
  a: { title: string; body: string | null; link: string | null; ends_at: string | null },
): Promise<Result> {
  const { data, error } = await createAdminClient()
    .from("announcements")
    .insert({ ...a, created_by: admin.id })
    .select("id")
    .single();
  if (error) return { error: "Couldn't post the update. Try again." };
  await audit(admin, "update.post", null, { announcement: (data as { id: string }).id, title: a.title });
  return {};
}

/** Stop showing an update now. */
export async function endAnnouncement(admin: Profile, id: string): Promise<Result> {
  const { data, error } = await createAdminClient()
    .from("announcements")
    .update({ ends_at: new Date().toISOString() })
    .eq("id", id)
    .select("title");
  if (error || !data?.length) return { error: "Couldn't end that update" };
  await audit(admin, "update.end", null, { announcement: id, title: (data[0] as { title: string }).title });
  return {};
}

// ---------------- Greeting SMS (lib/campaigns.ts sends them) ----------------

export async function scheduleCampaign(admin: Profile, c: { name: string; message: string; send_at: string }): Promise<Result> {
  const { data, error } = await createAdminClient()
    .from("sms_campaigns")
    .insert({ ...c, created_by: admin.id })
    .select("id")
    .single();
  if (error?.code === "23505") return { error: "A greeting is already waiting. Cancel it first." };
  if (error) return { error: "Couldn't schedule it. Try again." };
  await audit(admin, "greeting.schedule", null, { campaign: (data as { id: string }).id, name: c.name, send_at: c.send_at });
  return {};
}

/** Stop a greeting: anyone who didn't get it yet won't. */
export async function cancelCampaign(admin: Profile, id: string): Promise<Result> {
  const { data, error } = await createAdminClient()
    .from("sms_campaigns")
    .update({ status: "cancelled" })
    .eq("id", id)
    .eq("status", "scheduled")
    .select("name");
  if (error || !data?.length) return { error: "That greeting already finished or was cancelled" };
  await audit(admin, "greeting.cancel", null, { campaign: id, name: (data[0] as { name: string }).name });
  return {};
}

/** Someone asked for no more greetings. Their group's bill SMS is not affected. */
export async function addGreetingOptout(admin: Profile, phone: string): Promise<Result> {
  const { error } = await createAdminClient().from("sms_greeting_optouts").upsert({ phone }, { onConflict: "phone" });
  if (error) return { error: "Couldn't save that. Try again." };
  await audit(admin, "greeting.optout", null, { phone_ends: phone.slice(-3) });
  return {};
}
