import { NextResponse, type NextRequest } from "next/server";
import { groupsWithAutoClose, groupsWithSmsOn } from "@/lib/accounts";
import { runDueCampaign } from "@/lib/campaigns";
import { closeBooks, closedThrough } from "@/lib/closing";
import { isReportTime, sendReportSms, type ReportRunSummary } from "@/lib/report-sms";
import { isSmsDay, sendWeeklySms, type SmsRunSummary } from "@/lib/sms";
import { addDays, isoWeekday, nowColombo, weekStart } from "@/lib/time";

// Called every hour by Supabase pg_cron (migration 20261027000000_hourly_sms_cron).
// Sends on each group's SMS day (every day, its billing weekday, or its day of the month), at/after
// the configured hour, and skips anyone who already got this period's SMS (e.g. sent manually earlier).
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const started = Date.now();
  const now = nowColombo();
  const force = request.nextUrl.searchParams.get("force") === "1";
  const week = weekStart(now.date);

  // Groups with "Close every week" on close their books up to yesterday, on the same day and
  // hour as the SMS. Already closed that far = nothing to do, so reruns are safe too.
  const closed: Record<string, string> = {};
  const through = addDays(now.date, -1);
  for (const { org, settings } of await groupsWithAutoClose()) {
    if (!force && (isoWeekday(now.date) !== settings.billing_weekday || now.hour < settings.sms_send_hour)) continue;
    const last = await closedThrough(org.id);
    if (last && last >= through) continue;
    const { error } = await closeBooks(org.id, through, null, "Weekly close");
    closed[org.slug] = error ? `error: ${error.message.slice(0, 200)}` : `closed up to ${through}`;
  }

  // Each group has its own billing day and hour. Already-sent people are skipped, so running
  // this more than once a day is safe.
  const results: Record<string, SmsRunSummary | string> = {};
  for (const group of await groupsWithSmsOn()) {
    const { org, settings } = group;
    if (!force && !isSmsDay(settings, now.date)) {
      results[org.slug] = "not an SMS day";
      continue;
    }
    if (!force && now.hour < settings.sms_send_hour) {
      results[org.slug] = "too early";
      continue;
    }
    try {
      results[org.slug] = await sendWeeklySms({ weekStart: week, group, trigger: "schedule" });
    } catch (e) {
      results[org.slug] = `error: ${String(e).slice(0, 200)}`;
    }
  }
  // Report SMS (weekly and month-end), separate from the balance SMS and without a fee. Each person
  // gets one per period, so reruns within the day are safe. ?force=1 does not send these.
  const reports: Record<string, ReportRunSummary | string> = {};
  for (const group of await groupsWithSmsOn()) {
    for (const kind of ["weekly", "monthly"] as const) {
      if (!isReportTime(group.settings, kind, now.date, now.hour)) continue;
      try {
        reports[`${group.org.slug}:${kind}`] = await sendReportSms({ group, kind, date: now.date, trigger: "schedule" });
      } catch (e) {
        reports[`${group.org.slug}:${kind}`] = `error: ${String(e).slice(0, 200)}`;
      }
    }
  }
  // A greeting from Kotasa (/ops › Greetings), last so it never holds up a bill. Whatever doesn't fit
  // in this run goes out in the next one.
  let greeting: Awaited<ReturnType<typeof runDueCampaign>> | string = null;
  try {
    greeting = await runDueCampaign(started + 240_000);
  } catch (e) {
    greeting = `error: ${String(e).slice(0, 200)}`;
  }
  return NextResponse.json({ ok: true, week, groups: results, closed, reports, greeting });
}
