import "server-only";
import { closedThrough } from "@/lib/closing";
import { orgDb } from "@/lib/org-db";
import { getPairs, listMembers, summarize } from "@/lib/ledger";
import { appUrl, BRAND } from "@/lib/brand";
import { payDetailsFor } from "@/lib/pay-details";
import { pushOnce } from "@/lib/push";
import { chargeSms, giveBackCredits } from "@/lib/sms-credits";
import { isUnicode, smsParts } from "@/lib/sms-parts";
import { addDays, daysInMonth, fmtDay, fmtMonth, fmtWeek, isoWeekday, todayColombo } from "@/lib/time";
import { round2, type Org, type OrgSettings, type SmsFrequency } from "@/lib/types";

export { smsParts };

/** What the SMS functions need to know about a group. */
export type SmsGroup = { org: Org; settings: OrgSettings };

type SendResult = { ok: boolean; response: string };

/** Longest message we send (4 SMS parts); the bill link has the full breakdown anyway. */
export const SMS_MAX_CHARS = 621;

/** "textlk" (default) or "notifylk", from SMS_PROVIDER. */
function smsProvider() {
  return process.env.SMS_PROVIDER === "notifylk" ? "notifylk" : "textlk";
}

export function sendSms(to94: string, message: string): Promise<SendResult> {
  if (message.length > SMS_MAX_CHARS) {
    return Promise.resolve({ ok: false, response: `Message is ${message.length} characters; the limit is ${SMS_MAX_CHARS}` });
  }
  return smsProvider() === "notifylk" ? sendViaNotifyLk(to94, message) : sendViaTextLk(to94, message);
}

async function readResult(res: Response): Promise<SendResult> {
  const text = await res.text();
  let ok = res.ok;
  try {
    ok = ok && JSON.parse(text).status === "success";
  } catch {
    ok = false;
  }
  return { ok, response: text.slice(0, 500) };
}

/**
 * Send one SMS through Text.lk (https://text.lk/docs/send-sms/, checked 2026-10-10).
 * Env: TEXTLK_API_KEY, TEXTLK_SENDER_ID ("TextLKDemo" until your own sender ID is approved)
 */
async function sendViaTextLk(to94: string, message: string): Promise<SendResult> {
  const apiKey = process.env.TEXTLK_API_KEY;
  const sender = process.env.TEXTLK_SENDER_ID || "TextLKDemo";
  if (!apiKey) return { ok: false, response: "TEXTLK_API_KEY not set" };
  try {
    const res = await fetch("https://app.text.lk/api/v3/sms/send", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ recipient: to94, sender_id: sender, type: isUnicode(message) ? "unicode" : "plain", message }),
      cache: "no-store",
    });
    return await readResult(res);
  } catch (e) {
    return { ok: false, response: String(e).slice(0, 500) };
  }
}

/**
 * Send one SMS through Notify.lk (https://developer.notify.lk/api-endpoints/, checked 2026-10-10).
 * Env: NOTIFY_USER_ID, NOTIFY_API_KEY, NOTIFY_SENDER_ID ("NotifyDEMO" while testing, case-sensitive)
 */
async function sendViaNotifyLk(to94: string, message: string): Promise<SendResult> {
  const userId = process.env.NOTIFY_USER_ID;
  const apiKey = process.env.NOTIFY_API_KEY;
  const sender = process.env.NOTIFY_SENDER_ID || "NotifyDEMO";
  if (!userId || !apiKey) return { ok: false, response: "NOTIFY_USER_ID / NOTIFY_API_KEY not set" };
  const params = new URLSearchParams({ user_id: userId, api_key: apiKey, sender_id: sender, to: to94, message });
  if (isUnicode(message)) params.set("type", "unicode");
  try {
    // POST so the API key stays out of URLs and request logs.
    const res = await fetch("https://app.notify.lk/api/v1/send", { method: "POST", body: params, cache: "no-store" });
    return await readResult(res);
  } catch (e) {
    return { ok: false, response: String(e).slice(0, 500) };
  }
}

/**
 * One-off test SMS so an admin can check the provider keys before turning SMS on.
 * A prepaid group pays for it with credits like any other SMS.
 */
export async function sendTestSms(to94: string, group: SmsGroup): Promise<SendResult & { noCredits?: boolean }> {
  const message = `${BRAND.name} test SMS for ${group.org.name}. If you got this, SMS sending works.`;
  const charge = await chargeSms(group.org, group.settings, smsParts(message), "Test SMS");
  if (!charge.ok) return { ok: false, response: "No SMS credits left", noCredits: true };
  const res = await sendSms(to94, message);
  if (!res.ok && charge.taken) await giveBackCredits(group.org.id, charge.taken, "Test SMS failed");
  return res;
}

const n = (x: number) => round2(x).toLocaleString("en-LK");

/** How often this group's SMS goes out (weekly before the 20261112 migration). */
export const smsFrequency = (s: OrgSettings): SmsFrequency => s.sms_frequency ?? "weekly";

/** Is `date` a day the scheduled SMS goes out? Monthly on the 29th-31st means the last day of shorter months. */
export function isSmsDay(s: OrgSettings, date: string): boolean {
  const f = smsFrequency(s);
  if (f === "daily") return true;
  if (f === "weekly") return isoWeekday(date) === s.billing_weekday;
  return Number(date.slice(8, 10)) === Math.min(s.billing_monthday ?? 31, daysInMonth(date));
}

/** When the current SMS period started (Colombo midnight, as a timestamp) and its name for {week}. */
function currentPeriod(f: SmsFrequency, weekStart: string) {
  const today = todayColombo();
  if (f === "daily") return { since: `${today}T00:00:00+05:30`, label: fmtDay(today) };
  if (f === "monthly") return { since: `${today.slice(0, 7)}-01T00:00:00+05:30`, label: fmtMonth(today) };
  return { since: null, label: fmtWeek(weekStart) };
}

/** Plain-words schedule for the admin pages: "every Friday", "every day", "on the last day of each month". */
export function smsScheduleText(s: OrgSettings) {
  const f = smsFrequency(s);
  if (f === "daily") return "every day";
  if (f === "weekly") return `every ${["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][s.billing_weekday - 1]}`;
  const d = s.billing_monthday ?? 31;
  return d >= 29 ? "on the last day of each month" : `on day ${d} of each month`;
}

export function renderTemplate(
  tpl: string,
  v: { name: string; week: string; oweLines: string; total: number; link: string; group: string },
) {
  return tpl
    .replaceAll("{period}", v.week)
    .replaceAll("{name}", v.name.split(" ")[0])
    .replaceAll("{full_name}", v.name)
    .replaceAll("{week}", v.week)
    .replaceAll("{owe_lines}", v.oweLines)
    .replaceAll("{total}", n(v.total))
    .replaceAll("{link}", v.link)
    .replaceAll("{group}", v.group)
    .replaceAll("{office}", v.group) // older templates
    .replaceAll("{app}", BRAND.name);
}

export type SmsPreview = {
  personId: string;
  name: string;
  phone: string | null;
  totalOwe: number;
  fee: number;
  alreadySent: boolean;
  message: string;
  whatsappMessage: string;
  /** set when they have the app: the notification that goes with the SMS */
  profileId: string | null;
  /** "Rs.1,200 to Kavi, Rs.300 to Mahesh", without the SMS fee */
  owes: string;
};

/**
 * Build the current message for everyone in the group (used for preview and sending).
 * `alreadySent` = had one this period (today / this week / this month, by the group's frequency).
 * The SMS fee is charged at most once a week per person, whatever the frequency.
 */
export async function buildWeeklyMessages(weekStart: string, g: SmsGroup): Promise<SmsPreview[]> {
  const { org, settings } = g;
  const period = currentPeriod(smsFrequency(settings), weekStart);
  const sentPeriodQuery = period.since
    ? orgDb(org.id).select("sms_logs", "person_id").eq("status", "sent").gte("created_at", period.since)
    : null;
  const [people, pairs, { data: sent }, through, payTo, periodRows] = await Promise.all([
    listMembers(org.id),
    getPairs(org.id),
    orgDb(org.id).select("sms_logs", "person_id").eq("week_start", weekStart).eq("status", "sent"),
    closedThrough(org.id),
    payDetailsFor(org.id),
    sentPeriodQuery,
  ]);
  // The fee is dated the week's last day; once that day is closed it can't be added any more.
  const weekClosed = !!through && addDays(weekStart, 6) <= through;
  const names = new Map(people.map((p) => [p.id, p.full_name.split(" ")[0]]));
  const sentThisWeek = new Set((sent ?? []).map((s) => s.person_id));
  const sentThisPeriod = periodRows ? new Set((periodRows.data ?? []).map((s) => s.person_id)) : sentThisWeek;
  const collector = settings.collector_id;

  return people.map((p) => {
    const b = summarize(p.id, pairs);
    const alreadySent = sentThisPeriod.has(p.id);
    const fee = !sentThisWeek.has(p.id) && !weekClosed && collector && collector !== p.id ? Number(settings.sms_fee) : 0;
    const render = (smsFee: number) => {
      const lines = new Map(b.owes.map((o) => [o.personId, o.amount]));
      if (smsFee && collector) lines.set(collector, (lines.get(collector) ?? 0) + smsFee);
      // "Rs.1,200 to Kavi (BOC 8012345678)": where to send it, when the person has added bank details.
      const oweLines = (withBank: boolean) =>
        [...lines.entries()]
          .map(([id, amt]) => `Rs.${n(amt)} to ${names.get(id) ?? "?"}${withBank && payTo.has(id) ? ` (${payTo.get(id)})` : ""}`)
          .join(", ");
      const vars = {
        name: p.full_name,
        week: period.label,
        oweLines: oweLines(true) || "nothing to pay",
        total: b.totalOwe + smsFee,
        link: `${appUrl()}/b/${p.view_token}`,
        group: org.name,
      };
      // Owing many people can push past the SMS limit: drop the bank details, then the names
      // (the bill link has the breakdown and bank details anyway).
      for (const owe of [vars.oweLines, oweLines(false) || "nothing to pay", `${lines.size} people (see link)`]) {
        const message = renderTemplate(settings.sms_template, { ...vars, oweLines: owe });
        if (message.length <= SMS_MAX_CHARS) return message;
      }
      return renderTemplate(settings.sms_template, { ...vars, oweLines: `${lines.size} people (see link)` });
    };
    return {
      personId: p.id,
      name: p.full_name,
      phone: p.phone,
      totalOwe: b.totalOwe,
      fee,
      alreadySent,
      message: render(fee),
      // WhatsApp is free, so no SMS fee in that message.
      whatsappMessage: render(0),
      profileId: p.profile_id,
      owes: b.owes.map((o) => `Rs.${n(o.amount)} to ${names.get(o.personId) ?? "?"}`).join(", "),
    };
  });
}

export type SmsRunSummary = {
  sent: number;
  failed: number;
  dryRun: number;
  skipped: number;
  capped: number;
  /** not sent: the group pays with credits and has none left */
  noCredits: number;
  /** notifications that went out next to the SMS */
  pushed: number;
};

/** SMS actually sent by this group so far this calendar month (Colombo time), report and payment SMS included. */
export async function sentThisMonth(orgId: string) {
  const monthStart = `${todayColombo().slice(0, 7)}-01T00:00:00+05:30`;
  const [{ count }, reports, payments] = await Promise.all([
    orgDb(orgId).select("sms_logs", "id", { count: "exact", head: true }).eq("status", "sent").gte("created_at", monthStart),
    // report_sms_logs comes with the 20261202 migration; before it there are none.
    orgDb(orgId).select("report_sms_logs", "id", { count: "exact", head: true }).eq("status", "sent").gte("created_at", monthStart),
    // payment_sms_logs comes with 20261224000100.
    orgDb(orgId).select("payment_sms_logs", "id", { count: "exact", head: true }).eq("status", "sent").gte("created_at", monthStart),
  ]);
  return (count ?? 0) + (reports.error ? 0 : (reports.count ?? 0)) + (payments.error ? 0 : (payments.count ?? 0));
}

/**
 * Send the group's SMS (daily, weekly or monthly; logged under the week it went out in).
 * - memberIds given (manual): send to exactly those people.
 * - Otherwise (scheduled): everyone who owes something and hasn't had this period's SMS yet.
 * - The SMS fee is charged at most once per person per week, owed to the collector.
 */
export async function sendWeeklySms(opts: {
  weekStart: string;
  group: SmsGroup;
  trigger: "manual" | "schedule";
  memberIds?: string[];
}): Promise<SmsRunSummary> {
  const { weekStart, group, trigger, memberIds } = opts;
  const { org, settings } = group;
  const db = orgDb(org.id);
  const previews = await buildWeeklyMessages(weekStart, group);
  const summary: SmsRunSummary = { sent: 0, failed: 0, dryRun: 0, skipped: 0, capped: 0, noCredits: 0, pushed: 0 };
  // Safety net while SMS is free to groups: never send more than the monthly cap.
  let budgetLeft = settings.sms_enabled ? settings.sms_monthly_cap - (await sentThisMonth(org.id)) : Infinity;

  const period = currentPeriod(smsFrequency(settings), weekStart);
  const pushKey = `balance:${period.since?.slice(0, 10) ?? weekStart}`;

  for (const p of previews) {
    if (memberIds ? !memberIds.includes(p.personId) : p.alreadySent || p.totalOwe <= 0) {
      if (!memberIds) summary.skipped++;
      continue;
    }
    // People with the app get a notification too, next to the SMS (and without a number, instead of it).
    const status = await smsOne(p);
    if (!settings.sms_enabled) continue;
    const fee = status === "sent" && p.fee ? ` + Rs.${n(p.fee)} SMS fee` : "";
    const pushed = await pushOnce(
      org.id,
      { id: p.personId, profileId: p.profileId },
      pushKey,
      {
        title: `${org.name}: ${p.totalOwe > 0 ? `you owe Rs.${n(p.totalOwe)}` : "you're all settled"}`,
        body: `${p.owes || "Nothing to pay"}${fee}`,
        url: `/g/${org.slug}`,
      },
      trigger === "manual",
    );
    if (pushed) summary.pushed++;
  }
  return summary;

  /** Send one person's SMS, log it and count it. Null = no SMS went out and nothing was logged. */
  async function smsOne(p: SmsPreview) {
    if (!p.phone) {
      summary.skipped++;
      return null;
    }

    let status: "sent" | "failed" | "dry_run";
    let response: string;
    if (settings.sms_enabled && budgetLeft <= 0) {
      summary.capped++;
      return null;
    }
    if (!settings.sms_enabled) {
      status = "dry_run";
      response = "SMS sending is OFF in settings (dry run)";
    } else {
      // A prepaid group pays first; no credits, no SMS (and nothing logged, so it goes out later).
      const charge = await chargeSms(org, settings, smsParts(p.message), "Balance SMS");
      if (!charge.ok) {
        summary.noCredits++;
        return null;
      }
      const res = await sendSms(p.phone, p.message);
      status = res.ok ? "sent" : "failed";
      response = res.response;
      if (res.ok) budgetLeft--;
      else if (charge.taken) await giveBackCredits(org.id, charge.taken, "Balance SMS failed");
    }

    await db.insert("sms_logs", {
      person_id: p.personId,
      collector_id: settings.collector_id,
      week_start: weekStart,
      phone: p.phone,
      message: p.message,
      fee: status === "sent" ? p.fee : 0,
      status,
      provider_response: response,
      trigger,
    });
    if (status === "sent") summary.sent++;
    else if (status === "failed") summary.failed++;
    else summary.dryRun++;
    return status;
  }
}
