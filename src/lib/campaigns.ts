import "server-only";
// Greeting SMS from Kotasa to every mobile number in it (Kavi, 2026-12-28: New Year 2027). Made and
// approved in /ops by the platform admin, sent by the hourly cron. Vimmik pays: no group's credits,
// limit or SMS fee are touched. One SMS per number, however many groups the person is in.
import { appUrl } from "@/lib/brand";
import { greetingAudience, renderGreeting, type GreetingPerson } from "@/lib/greeting";
import { readAll } from "@/lib/paged";
import { sendSms } from "@/lib/sms";
import { smsParts } from "@/lib/sms-parts";
import { createAdminClient } from "@/lib/supabase/server";

export type Campaign = {
  id: string;
  name: string;
  message: string;
  send_at: string;
  status: "scheduled" | "done" | "cancelled";
  queued_at: string | null;
  created_at: string;
};

export type CampaignCounts = Record<"queued" | "sending" | "sent" | "failed", number>;

/** Everyone's number once: people with an account, and active members (guests too). */
async function audience() {
  const db = createAdminClient();
  const [accounts, members, optouts] = await Promise.all([
    readAll<GreetingPerson>((a, b) =>
      db.from("profiles").select("phone, name:full_name").not("phone", "is", null).order("id").range(a, b),
    ),
    readAll<GreetingPerson>((a, b) =>
      db.from("members").select("phone, name:full_name").eq("status", "active").not("phone", "is", null).order("id").range(a, b),
    ),
    readAll<{ phone: string }>((a, b) => db.from("sms_greeting_optouts").select("phone").order("phone").range(a, b)),
  ]);
  return greetingAudience([...accounts, ...members], new Set(optouts.map((o) => o.phone)));
}

/** How many people a message would reach and how many SMS parts it costs. Null before the migration. */
export async function campaignCost(message: string): Promise<{ people: number; parts: number } | null> {
  try {
    const list = await audience();
    const link = appUrl();
    return { people: list.length, parts: list.reduce((s, p) => s + smsParts(renderGreeting(message, { name: p.name, link })), 0) };
  } catch {
    return null;
  }
}

export async function listCampaigns(): Promise<(Campaign & { counts: CampaignCounts })[]> {
  const db = createAdminClient();
  const { data } = await db.from("sms_campaigns").select("*").order("created_at", { ascending: false }).limit(10);
  return Promise.all(
    ((data ?? []) as Campaign[]).map(async (c) => {
      const statuses = ["queued", "sending", "sent", "failed"] as const;
      const counts = await Promise.all(
        statuses.map((s) =>
          db.from("sms_campaign_messages").select("id", { count: "exact", head: true }).eq("campaign_id", c.id).eq("status", s),
        ),
      );
      return { ...c, counts: Object.fromEntries(statuses.map((s, i) => [s, counts[i].count ?? 0])) as CampaignCounts };
    }),
  );
}

/** Put one row per person in the queue. Safe to run again; nobody who got this greeting before is added. */
async function queue(c: Campaign) {
  const db = createAdminClient();
  const [people, had] = await Promise.all([
    audience(),
    readAll<{ phone: string }>((a, b) =>
      db
        .from("sms_campaign_messages")
        .select("id, phone, sms_campaigns!inner(name)")
        .eq("sms_campaigns.name", c.name)
        .neq("campaign_id", c.id)
        .in("status", ["sent", "sending"])
        .order("id")
        .range(a, b),
    ),
  ]);
  const done = new Set(had.map((h) => h.phone));
  const link = appUrl();
  const rows = people
    .filter((p) => !done.has(p.phone))
    .map((p) => ({ campaign_id: c.id, phone: p.phone, message: renderGreeting(c.message, { name: p.name, link }) }));
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db
      .from("sms_campaign_messages")
      .upsert(rows.slice(i, i + 500), { onConflict: "campaign_id,phone", ignoreDuplicates: true });
    if (error) throw new Error(error.message);
  }
  const { error } = await db.from("sms_campaigns").update({ queued_at: new Date().toISOString() }).eq("id", c.id);
  if (error) throw new Error(error.message);
}

/**
 * Send the greeting that is due, in small batches until `until` (ms). What is left goes out on the
 * next run. Each row is claimed before its SMS, so two runs at once never text anyone twice.
 */
export async function runDueCampaign(until: number): Promise<{ sent: number; failed: number } | null> {
  const db = createAdminClient();
  const due = async () => {
    const { data } = await db
      .from("sms_campaigns")
      .select("*")
      .eq("status", "scheduled")
      .lte("send_at", new Date().toISOString())
      .maybeSingle();
    return data as Campaign | null;
  };
  const c = await due();
  if (!c) return null;
  if (!c.queued_at) await queue(c);
  const total = { sent: 0, failed: 0 };
  while (Date.now() < until) {
    if ((await due())?.id !== c.id) return total; // cancelled meanwhile
    const { data: next, error } = await db.from("sms_campaign_messages").select("id").eq("campaign_id", c.id).eq("status", "queued").limit(5);
    if (error) return total;
    if (!next.length) {
      await db.from("sms_campaigns").update({ status: "done" }).eq("id", c.id).eq("status", "scheduled");
      return total;
    }
    const { data: mine } = await db
      .from("sms_campaign_messages")
      .update({ status: "sending" })
      .in("id", next.map((r) => r.id as string))
      .eq("status", "queued")
      .select("id, phone, message");
    await Promise.all(
      ((mine ?? []) as { id: string; phone: string; message: string }[]).map(async (m) => {
        const res = await sendSms(m.phone, m.message);
        total[res.ok ? "sent" : "failed"]++;
        await db
          .from("sms_campaign_messages")
          .update({ status: res.ok ? "sent" : "failed", provider_response: res.response })
          .eq("id", m.id);
      }),
    );
  }
  return total;
}

export async function greetingOptouts(): Promise<number> {
  const { count } = await createAdminClient().from("sms_greeting_optouts").select("phone", { count: "exact", head: true });
  return count ?? 0;
}
