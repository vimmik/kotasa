import { WhatsappLogo } from "@phosphor-icons/react/ssr";
import { requirePermission } from "@/lib/auth";
import { buildWeeklyMessages, smsFrequency, smsParts, smsScheduleText } from "@/lib/sms";
import { orgDb } from "@/lib/org-db";
import { paymentSmsOn } from "@/lib/payment-sms";
import { displayPhone } from "@/lib/phone";
import { buildReportMessages, hasReportSettings } from "@/lib/report-sms";
import { creditsLeft, groupTopups, isPrepaid, platformSettings, type Topup } from "@/lib/sms-credits";
import { fmtDay, fmtMoment, isValidDate, todayColombo, WEEKDAYS, weekStart } from "@/lib/time";
import { rs } from "@/lib/types";
import { ReportSmsForm, SMS_FORM_ID, SmsSendForm, SmsTestForm } from "@/components/sms-form";
import { BuyCreditsForm, CancelTopupButton } from "@/components/sms-credits";
import { WeekNav } from "@/components/week-nav";

export default async function SmsPage(props: PageProps<"/g/[slug]/admin/sms">) {
  const { slug } = await props.params;
  const ctx = await requirePermission(slug, "sms.send");
  const { settings } = ctx;
  const sp = await props.searchParams;
  const w = typeof sp.week === "string" && isValidDate(sp.week) ? weekStart(sp.week) : weekStart(todayColombo());
  const today = todayColombo();
  const prepaid = isPrepaid(settings);
  const [previews, { data: logRows }, weeklyReports, monthlyReports, paymentRows, credits] = await Promise.all([
    buildWeeklyMessages(w, ctx),
    orgDb(ctx.org.id).select("sms_logs").eq("week_start", w).order("created_at", { ascending: false }),
    hasReportSettings(settings) ? buildReportMessages(ctx, "weekly", today) : Promise.resolve([]),
    hasReportSettings(settings) ? buildReportMessages(ctx, "monthly", today) : Promise.resolve([]),
    settings.payment_sms !== undefined
      ? orgDb(ctx.org.id).select("payment_sms_logs", "id, message, status, provider_response, created_at, member:members!payment_sms_logs_org_id_person_id_fkey(full_name)").order("created_at", { ascending: false }).limit(8)
      : Promise.resolve({ data: [] }),
    prepaid
      ? Promise.all([creditsLeft(ctx.org.id), groupTopups(ctx.org.id), platformSettings()])
      : Promise.resolve(null),
  ]);
  const reports = [
    { kind: "weekly" as const, list: weeklyReports },
    { kind: "monthly" as const, list: monthlyReports },
  ];
  const logs = (logRows ?? []) as {
    id: string;
    person_id: string;
    created_at: string;
    status: string;
    trigger: string;
    provider_response: string | null;
  }[];
  const paymentLogs = (paymentRows.data ?? []) as unknown as PaymentLog[];
  const rows = previews.filter((p) => p.totalOwe > 0 || p.alreadySent).sort((a, b) => b.totalOwe - a.totalOwe);
  const names = new Map(previews.map((p) => [p.personId, p.name]));
  const totalDue = rows.reduce((s, r) => s + r.totalOwe, 0);
  // Credits one run to everyone still due this period would use.
  const runCredits = rows.filter((r) => r.phone && !r.alreadySent).reduce((s, r) => s + smsParts(r.message), 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">SMS</h1>
          <p className="text-sm text-muted">
            Auto-sends {smsScheduleText(settings)} from {String(settings.sms_send_hour).padStart(2, "0")}:00 to everyone who
            owes money. Sent early? They&apos;re skipped{smsFrequency(settings) === "daily" ? " that day" : ""}. SMS fee{" "}
            {rs(settings.sms_fee)}, at most once a week.
          </p>
        </div>
        <WeekNav base={`${ctx.base}/admin/sms?`} ws={w} />
      </div>

      <p className="text-sm">
        {rows.length} people owe a total of <b>{rs(totalDue)}</b> right now.
      </p>

      {credits && (
        <CreditsCard left={credits[0]} topups={credits[1]} price={credits[2]?.sms_credit_price ?? null} payDetails={credits[2]?.pay_details ?? null} runCredits={runCredits} />
      )}

      <SmsSendForm week={w} smsEnabled={settings.sms_enabled} />

      <ul className="card divide-y divide-line py-1">
        {rows.length === 0 && <li className="py-4 text-sm text-muted">Nobody owes anything. Nice.</li>}
        {rows.map((r) => (
          <li key={r.personId} className="flex gap-3 py-3">
            <input
              type="checkbox"
              name="person_ids"
              value={r.personId}
              form={SMS_FORM_ID}
              defaultChecked={!r.alreadySent && !!r.phone}
              disabled={!r.phone}
              className="mt-1 size-4 accent-[var(--brand)]"
              aria-label={`Send to ${r.name}`}
            />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{r.name}</span>
                <span className="text-xs text-muted">{displayPhone(r.phone) || "no mobile number"}</span>
                {r.alreadySent && <span className="pill bg-brand-soft text-brand-strong">Sent</span>}
              </div>
              <p className="rounded-lg bg-surface-2 px-2.5 py-1.5 text-xs break-words">{r.message}</p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <p className="text-[11px] text-muted">{r.message.length} chars · {smsParts(r.message)} SMS</p>
                {r.phone && (
                  <a
                    href={`https://wa.me/${r.phone}?text=${encodeURIComponent(r.whatsappMessage)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-brand-strong hover:underline"
                    title="Opens WhatsApp with the message typed in (free, no SMS fee)"
                  >
                    <WhatsappLogo size={14} aria-hidden="true" /> Send on WhatsApp
                  </a>
                )}
              </div>
            </div>
            <span className="font-semibold text-danger tabular-nums">{rs(r.totalOwe + r.fee)}</span>
          </li>
        ))}
      </ul>

      {hasReportSettings(settings) && (
        <section className="card space-y-3">
          <div>
            <h2 className="font-semibold">Report SMS</h2>
            <p className="text-sm text-muted">
              {settings.report_weekly
                ? `Weekly report: every ${WEEKDAYS[(settings.report_weekday ?? 6) - 1]} from ${String(settings.report_hour ?? 18).padStart(2, "0")}:00. `
                : "Weekly report is off. "}
              {settings.report_monthly ? "Month-end report: on the last day of each month. " : "Month-end report is off. "}
              A link to each person&apos;s own report with a PDF download, to everyone who had something that period. No SMS
              fee. Turn them on or off in Settings › Bill and SMS.
            </p>
          </div>
          {reports.map((r) => (
            <div key={r.kind} className="space-y-2 border-t border-line pt-3">
              <p className="text-sm">
                <b>{r.kind === "weekly" ? "This week" : "This month"}</b>: {r.list.length} {r.list.length === 1 ? "person" : "people"}{" "}
                had something, {r.list.filter((x) => x.alreadySent).length} already got it.
              </p>
              {r.list[0] && <p className="rounded-lg bg-surface-2 px-2.5 py-1.5 text-xs break-words">{r.list[0].message}</p>}
              <ReportSmsForm
                kind={r.kind}
                label={r.kind === "weekly" ? "weekly report" : "month report"}
                due={r.list.filter((x) => !x.alreadySent && x.phone).length}
              />
            </div>
          ))}
        </section>
      )}

      {settings.payment_sms !== undefined && <PaymentSmsCard on={paymentSmsOn(settings)} logs={paymentLogs} />}

      <SmsTestForm phone={displayPhone(ctx.member.phone) || null} />

      <section className="card">
        <h2 className="font-semibold">Log</h2>
        {(logs ?? []).length === 0 ? (
          <p className="mt-1 text-sm text-muted">No SMS this week yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {(logs ?? []).map((l) => (
              <li key={l.id} className="py-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span>
                    <b>{names.get(l.person_id) ?? "?"}</b> · {fmtDay(l.created_at.slice(0, 10))}
                  </span>
                  <span
                    className={`pill ${l.status === "sent" ? "bg-brand-soft text-brand-strong" : l.status === "failed" ? "bg-danger-soft text-danger" : "bg-amber-soft text-amber-ink"}`}
                  >
                    {l.status === "dry_run" ? "dry run" : l.status} · {l.trigger}
                  </span>
                </div>
                {l.status === "failed" && <p className="mt-1 text-xs break-all text-danger">{l.provider_response}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

type PaymentLog = {
  id: string;
  message: string;
  status: "sending" | "pushed" | "sent" | "failed" | "skipped";
  provider_response: string | null;
  created_at: string;
  member: { full_name: string } | null;
};

const PAYMENT_SMS_STATUS: Record<PaymentLog["status"], { label: string; cls: string }> = {
  sending: { label: "sending", cls: "bg-surface-2 text-muted" },
  pushed: { label: "notification", cls: "bg-info-soft text-info-ink" },
  sent: { label: "sent", cls: "bg-brand-soft text-brand-strong" },
  failed: { label: "failed", cls: "bg-danger-soft text-danger" },
  skipped: { label: "not sent", cls: "bg-amber-soft text-amber-ink" },
};

/** SMS about single payments (lib/payment-sms.ts): on or off, and the latest ones. */
function PaymentSmsCard({ on, logs }: { on: boolean; logs: PaymentLog[] }) {
  return (
    <section className="card space-y-2">
      <div>
        <h2 className="font-semibold">Payment SMS</h2>
        <p className="text-sm text-muted">
          {on ? "On. " : "Off. "}
          When a payment is marked as paid, the person who got the money gets an SMS. When they mark it as received
          or not received, the person who paid gets one. People who turned notifications on in the app get a
          notification instead. No SMS fee. Turn it on or off in Settings › Bill and SMS.
        </p>
      </div>
      {logs.length > 0 && (
        <ul className="divide-y divide-line border-t border-line">
          {logs.map((l) => (
            <li key={l.id} className="space-y-1 py-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span>
                  <b>{l.member?.full_name ?? "?"}</b> · {fmtMoment(l.created_at)}
                </span>
                <span className={`pill ${PAYMENT_SMS_STATUS[l.status].cls}`}>{PAYMENT_SMS_STATUS[l.status].label}</span>
              </div>
              <p className="text-xs break-words text-muted">{l.message}</p>
              {(l.status === "failed" || l.status === "skipped") && l.provider_response && (
                <p className="text-xs break-all text-danger">{l.provider_response}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const TOPUP_STATUS: Record<Topup["status"], { label: string; cls: string }> = {
  pending: { label: "Waiting for check", cls: "bg-amber-soft text-amber-ink" },
  approved: { label: "Added", cls: "bg-brand-soft text-brand-strong" },
  declined: { label: "Not received", cls: "bg-danger-soft text-danger" },
  cancelled: { label: "Cancelled", cls: "bg-surface-2 text-muted" },
};

/** Prepaid groups: credits left, recent requests, and the form to buy more. */
function CreditsCard({
  left,
  topups,
  price,
  payDetails,
  runCredits,
}: {
  left: number | null;
  topups: Topup[];
  price: number | null;
  payDetails: string | null;
  runCredits: number;
}) {
  const n = left ?? 0;
  return (
    <section id="credits" className="card space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-prose">
          <h2 className="font-semibold">SMS credits</h2>
          <p className="text-sm text-muted">
            Every SMS this group sends uses credits: 1 for a normal SMS, 2 to 4 for a long one. With none left, nothing goes
            out until you buy more.
          </p>
        </div>
        <p className="text-right">
          <span className={`block text-3xl font-semibold tabular-nums ${n <= 0 ? "text-danger" : ""}`}>{n.toLocaleString("en-LK")}</span>
          <span className="text-xs text-muted">credits left</span>
        </p>
      </div>
      {runCredits > 0 && (
        <p className={`rounded-xl px-3 py-2 text-sm ${n < runCredits ? "bg-amber-soft text-amber-ink" : "bg-surface-2"}`}>
          Sending to everyone who owes right now uses about <b>{runCredits}</b> credits.
          {n < runCredits && " That's more than you have, so some won't get theirs."}
        </p>
      )}
      {topups.length > 0 && (
        <ul className="divide-y divide-line text-sm">
          {topups.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                <b>{t.credits.toLocaleString("en-LK")} credits</b> · {rs(t.amount)} · {fmtDay(t.created_at.slice(0, 10))}
                {t.decision_note && <span className="block text-xs text-muted">{t.decision_note}</span>}
              </span>
              <span className="flex items-center gap-3">
                <span className={`pill ${TOPUP_STATUS[t.status].cls}`}>{TOPUP_STATUS[t.status].label}</span>
                {t.status === "pending" && <CancelTopupButton id={t.id} />}
              </span>
            </li>
          ))}
        </ul>
      )}
      <BuyCreditsForm price={price} payDetails={payDetails} />
    </section>
  );
}
