import "server-only";
import webpush from "web-push";
import { createAdminClient } from "@/lib/supabase/server";
import { BRAND } from "@/lib/brand";
import { orgDb } from "@/lib/org-db";
import type { PushSub } from "@/lib/push-rule";

// Phone notifications (Kavi, 2026-12-28), free, for people with the app who turned them on.
// Payments: a notification instead of the SMS. Weekly / monthly: a notification next to the SMS.
// Needs VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY; without them nobody can turn them on and every
// SMS goes out as before.

/** Devices one person can have; the oldest go first. */
const MAX_DEVICES = 8;

export const pushKey = () => (process.env.VAPID_PRIVATE_KEY && process.env.VAPID_PUBLIC_KEY) || null;

export type PushMessage = {
  title: string;
  body: string;
  /** a page in Kotasa, "/g/office" */
  url: string;
  /** a newer one with the same tag replaces the older one on the phone */
  tag: string;
};

/** Save this device for the signed-in person. Returns its id (kept in a cookie, for logging out). */
export async function saveSubscription(profileId: string, sub: PushSub, userAgent: string | null): Promise<string | null> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("push_subscriptions")
    .upsert(
      { ...sub, profile_id: profileId, user_agent: userAgent?.slice(0, 300) ?? null, updated_at: new Date().toISOString() },
      { onConflict: "endpoint" },
    )
    .select("id")
    .single();
  if (error || !data) return null;
  const { data: old } = await db
    .from("push_subscriptions")
    .select("id")
    .eq("profile_id", profileId)
    .order("updated_at", { ascending: false })
    .range(MAX_DEVICES, MAX_DEVICES + 50);
  if (old?.length) await db.from("push_subscriptions").delete().in("id", old.map((o) => o.id));
  return (data as { id: string }).id;
}

/** Turned off, or logged out: this device gets nothing more. */
export async function removeSubscription(id: string) {
  await createAdminClient().from("push_subscriptions").delete().eq("id", id);
}

/** Send to every device of one person. True when at least one push service took it. Never throws. */
export async function pushTo(profileId: string | null | undefined, msg: PushMessage): Promise<boolean> {
  const publicKey = pushKey();
  if (!publicKey || !profileId) return false;
  try {
    const db = createAdminClient();
    const { data } = await db.from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("profile_id", profileId);
    const results = await Promise.all(
      ((data ?? []) as (PushSub & { id: string })[]).map(async (s) => {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(msg), {
            vapidDetails: { subject: `mailto:${BRAND.contactEmail}`, publicKey, privateKey: process.env.VAPID_PRIVATE_KEY! },
            TTL: 3 * 86400,
            urgency: "high",
            timeout: 10_000,
          });
          return true;
        } catch (e) {
          // Gone: uninstalled, or notifications blocked on that phone.
          const status = (e as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) await removeSubscription(s.id);
          else console.error("push failed", status ?? String(e).slice(0, 200));
          return false;
        }
      }),
    );
    return results.some(Boolean);
  } catch (e) {
    console.error("push failed", String(e).slice(0, 200));
    return false;
  }
}

/**
 * A weekly / monthly notification: once per person and period (`key`), however often the cron runs.
 * `again` = an admin pressed send, so it goes out even if this period's already did.
 */
export async function pushOnce(
  orgId: string,
  person: { id: string; profileId: string | null },
  key: string,
  msg: Omit<PushMessage, "tag">,
  again = false,
): Promise<boolean> {
  if (!pushKey() || !person.profileId) return false;
  const { error } = await orgDb(orgId).insert("push_logs", { person_id: person.id, key });
  if (error && !(again && error.code === "23505")) return false;
  return pushTo(person.profileId, { ...msg, tag: `${orgId}:${key}` });
}
