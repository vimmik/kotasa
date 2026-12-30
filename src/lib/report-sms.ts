import "server-only";
// Report SMS (Kavi, 2026-12-02): separate from the balance SMS. Every week (report_weekday, from
// report_hour) and on the last day of each month, everyone with activity in that week / month gets
// a link to their own report (/b/<token>/report, with a PDF download). No SMS fee is added for
// these. They count towards the group's monthly SMS limit, and each person gets one per period.
import { getPairs, listMembers, summarize } from "@/lib/ledger";
import { appUrl, BRAND } from "@/lib/brand";
import { orgDb } from "@/lib/org-db";
import { readAll } from "@/lib/paged";
import { pushOnce } from "@/lib/push";
import { sendSms, sentThisMonth, SMS_MAX_CHARS, smsParts, type SmsGroup } from "@/lib/sms";
import { chargeSms, giveBackCredits } from "@/lib/sms-credits";
import { addDays, daysInMonth, fmtMonth, fmtWeek, isoWeekday, weekStart } from "@/lib/time";
import { round2, type OrgSettings } from "@/lib/types";

export type ReportKind = "weekly" | "monthly";

/** Are the report settings there yet (the 20261202 migration)? */
export const hasReportSettings = (s: OrgSettings) => s.report_weekly !== undefined;

/** Is it time for this group's weekly / month-end report (Colombo `date` and `hour`)? */
export function isReportTime(s: OrgSettings, kind: ReportKind, date: string, hour: number) {
  if (!hasReportSettings(s) || hour < (s.report_hour ?? 18)) return false;
  if (kind === "weekly") return !!s.report_weekly && isoWeekday(date) === (s.report_weekday ?? 6);
  return !!s.report_monthly && Number(date.slice(8, 10)) === daysInMonth(date);
}

/** The period a report sent on `date` covers: the week it's in (Monday first), or its month. */
export function reportPeriodFor(kind: ReportKind, date: string) {
  if (kind === "weekly") {
    const from = weekStart(date);
    return { start: from, from, to: addDays(from, 6), label: `week (${fmtWeek(from)})`, query: `week=${from}` };
  }
  const from = `${date.slice(0, 7)}-01`;
  return {
    start: from,
    from,
    to: `${date.slice(0, 7)}-${String(daysInMonth(from)).padStart(2, "0")}`,
    label: `${fmtMonth(from)} report`,
    query: `month=${date.slice(0, 7)}`,
  };
}

export type ReportPreview = {
  personId: string;
  name: string;
  phone: string | null;
  share: number;
  alreadySent: boolean;
  message: string;
  /** set when they have the app: the notification that goes with the SMS */
  profileId: string | null;
  pushText: string;
};

const n = (x: number) => round2(x).toLocaleString("en-LK");

/** Everyone with something in the period (an expense share, paying, a meal order or a payment), and their message. */
export async function buildReportMessages(g: SmsGroup, kind: ReportKind, date: string): Promise<ReportPreview[]> {
  const { org } = g;
  const p = reportPeriodFor(kind, date);
  const db = orgDb(org.id);
  const [people, pairs, expenses, orders, payments, sent] = await Promise.all([
    listMembers(org.id),
    getPairs(org.id),
    readAll<{ paid_by: string; expense_shares: { person_id: string; amount: number }[] }>((a, b) =>
      db
        .select("expenses", "id, paid_by, expense_shares(person_id, amount)")
        .gte("expense_date", p.from)
        .lte("expense_date", p.to)
        .order("id")
        .range(a, b),
    ),
    readAll<{ person_id: string; unit_price: number; qty: number }>((a, b) =>
      db.select("orders", "id, person_id, unit_price, qty").gte("order_date", p.from).lte("order_date", p.to).order("id").range(a, b),
    ),
    // Payments from the ledger, so deleted ones are left out (receiver = debtor, payer = creditor).
    readAll<{ debtor: string; creditor: string }>((a, b) =>
      db
        .select("ledger", "ref_id, debtor, creditor")
        .eq("source", "settlement")
        .gte("entry_date", p.from)
        .lte("entry_date", p.to)
        .order("ref_id")
        .range(a, b),
    ),
    db.select("report_sms_logs", "person_id").eq("kind", kind).eq("period_start", p.start).eq("status", "sent"),
  ]);
  const share = new Map<string, number>();
  const active = new Set<string>();
  const add = (id: string, v: number) => share.set(id, round2((share.get(id) ?? 0) + v));
  for (const e of expenses) {
    active.add(e.paid_by);
    for (const s of e.expense_shares) {
      if (Number(s.amount) <= 0) continue;
      active.add(s.person_id);
      add(s.person_id, Number(s.amount));
    }
  }
  for (const o of orders) {
    active.add(o.person_id);
    add(o.person_id, Number(o.unit_price) * o.qty);
  }
  for (const t of payments) active.add(t.creditor).add(t.debtor);
  const sentTo = new Set(((sent.data ?? []) as { person_id: string }[]).map((x) => x.person_id));

  return people
    .filter((m) => active.has(m.id))
    .map((m) => {
      const b = summarize(m.id, pairs);
      const mine = share.get(m.id) ?? 0;
      const now =
        b.net < -0.004 ? `You owe Rs.${n(-b.net)} now.` : b.net > 0.004 ? `You're owed Rs.${n(b.net)}.` : "You're all settled.";
      let message = `${BRAND.name}: Hi ${m.full_name.split(" ")[0]}, your ${org.name} ${p.label}: your share Rs.${n(mine)}. ${now} Details + PDF: ${appUrl()}/b/${m.view_token}/report?${p.query}`;
      if (message.length > SMS_MAX_CHARS) message = `${BRAND.name}: your ${org.name} ${p.label}: ${appUrl()}/b/${m.view_token}/report?${p.query}`;
      return { personId: m.id, name: m.full_name, phone: m.phone, share: mine, alreadySent: sentTo.has(m.id), message, profileId: m.profile_id, pushText: `Your share: Rs.${n(mine)}. ${now}` };
    });
}

export type ReportRunSummary = {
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

/** Send this period's report SMS to everyone due one (or to `memberIds`). Never adds an SMS fee. */
export async function sendReportSms(opts: {
  group: SmsGroup;
  kind: ReportKind;
  date: string;
  trigger: "schedule" | "manual";
  memberIds?: string[];
}): Promise<ReportRunSummary> {
  const { group, kind, date, trigger, memberIds } = opts;
  const { org, settings } = group;
  const p = reportPeriodFor(kind, date);
  const previews = await buildReportMessages(group, kind, date);
  const summary: ReportRunSummary = { sent: 0, failed: 0, dryRun: 0, skipped: 0, capped: 0, noCredits: 0, pushed: 0 };
  let budgetLeft = settings.sms_enabled ? settings.sms_monthly_cap - (await sentThisMonth(org.id)) : Infinity;

  for (const r of previews) {
    if (memberIds && !memberIds.includes(r.personId)) continue;
    // One report per person per period, sent by hand or on schedule.
    if (r.alreadySent) {
      summary.skipped++;
      continue;
    }
    await smsOne(r);
    if (!settings.sms_enabled) continue;
    const pushed = await pushOnce(
      org.id,
      { id: r.personId, profileId: r.profileId },
      `report:${kind}:${p.start}`,
      { title: `Your ${org.name} ${p.label}`, body: r.pushText, url: `/g/${org.slug}/report?${p.query}` },
      trigger === "manual",
    );
    if (pushed) summary.pushed++;
  }
  return summary;

  async function smsOne(r: ReportPreview) {
    if (!r.phone) {
      summary.skipped++;
      return;
    }
    if (settings.sms_enabled && budgetLeft <= 0) {
      summary.capped++;
      return;
    }
    let status: "sent" | "failed" | "dry_run" = "dry_run";
    let response = "SMS sending is OFF in settings (dry run)";
    let taken = 0;
    if (settings.sms_enabled) {
      // A prepaid group pays first; no credits, no SMS.
      const charge = await chargeSms(org, settings, smsParts(r.message), "Report SMS");
      if (!charge.ok) {
        summary.noCredits++;
        return;
      }
      taken = charge.taken;
      const res = await sendSms(r.phone, r.message);
      status = res.ok ? "sent" : "failed";
      response = res.response;
      if (res.ok) budgetLeft--;
      else if (taken) await giveBackCredits(org.id, taken, "Report SMS failed");
    }
    const { error } = await orgDb(org.id).insert("report_sms_logs", {
      person_id: r.personId,
      kind,
      period_start: p.start,
      phone: r.phone,
      message: r.message,
      status,
      provider_response: response,
      trigger,
    });
    // A second "sent" row for the same period is refused by the unique index: count it once.
    if (error && status === "sent") {
      summary.skipped++;
      return;
    }
    if (status === "sent") summary.sent++;
    else if (status === "failed") summary.failed++;
    else summary.dryRun++;
  }
}
