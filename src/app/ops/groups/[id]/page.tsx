import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ArrowLeft } from "@phosphor-icons/react/ssr";
import { creditEntries, getGroupUsage, listTopups, requireOpsAdmin, type CreditEntry } from "@/lib/ops";
import { fmtDay } from "@/lib/time";
import { ORG_KINDS, rs } from "@/lib/types";
import { DecideTopupForm, GiveCreditsForm, PrepaidForm } from "@/components/ops-forms";

export const metadata: Metadata = { title: "Group" };

const KIND: Record<CreditEntry["kind"], string> = {
  topup: "Bought",
  gift: "Given",
  usage: "Used",
  refund: "Given back (SMS failed)",
  adjust: "Taken back",
};

export default async function OpsGroup(props: PageProps<"/ops/groups/[id]">) {
  await requireOpsAdmin();
  const { id } = await props.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [groups, entries, pending, done] = await Promise.all([
    getGroupUsage(),
    creditEntries(id),
    listTopups({ pending: true, orgId: id }),
    listTopups({ pending: false, orgId: id, limit: 10 }),
  ]);
  const g = groups.find((x) => x.org_id === id);
  if (!g) notFound();

  return (
    <div className="space-y-4">
      <Link href="/ops/groups" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ArrowLeft size={14} aria-hidden="true" /> Groups
      </Link>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{g.name}</h1>
        <p className="text-sm text-muted">
          {ORG_KINDS.find((k) => k.id === g.kind)?.label ?? g.kind} · since {fmtDay(g.created_at.slice(0, 10))} · last activity{" "}
          {g.last_activity ? fmtDay(g.last_activity.slice(0, 10)) : "none yet"}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="card">
          <p className="text-xs text-muted">People</p>
          <p className="text-xl font-semibold tabular-nums">{g.members}</p>
          <p className="text-xs text-muted">{g.with_app} with the app</p>
        </div>
        <div className="card">
          <p className="text-xs text-muted">30 days</p>
          <p className="text-xl font-semibold tabular-nums">{g.expenses_30d}</p>
          <p className="text-xs text-muted">expenses, {g.payments_30d} payments</p>
        </div>
        <div className="card">
          <p className="text-xs text-muted">SMS this month</p>
          <p className="text-xl font-semibold tabular-nums">{g.sms_this_month}</p>
          <p className="text-xs text-muted">{g.sms_failed_this_month ? `${g.sms_failed_this_month} failed` : "none failed"}</p>
        </div>
        <div className="card">
          <p className="text-xs text-muted">SMS credits</p>
          <p className={`text-xl font-semibold tabular-nums ${g.sms_prepaid && g.credits_left <= 0 ? "text-danger" : ""}`}>
            {g.sms_prepaid ? g.credits_left.toLocaleString("en-LK") : "Free"}
          </p>
          <p className="text-xs text-muted">SMS is {g.sms_enabled ? "on" : "off"}</p>
        </div>
      </div>

      <section className="card space-y-3">
        <div>
          <h2 className="font-semibold">SMS payment</h2>
          <p className="text-sm text-muted">
            {g.sms_prepaid
              ? "Prepaid: every SMS this group sends uses its credits. With none left, nothing goes out."
              : "Free: this group sends SMS without credits, and you pay Text.lk for them."}
          </p>
        </div>
        <PrepaidForm orgId={g.org_id} prepaid={g.sms_prepaid} name={g.name} />
      </section>

      {pending.length > 0 && (
        <section className="card space-y-3">
          <h2 className="font-semibold">Waiting for you</h2>
          {pending.map((t) => (
            <div key={t.id} className="space-y-2 border-t border-line pt-3 first:border-0 first:pt-0">
              <p className="text-sm">
                <b>{t.credits.toLocaleString("en-LK")} credits</b> for <b>{rs(t.amount)}</b> · ref “{t.reference}” ·{" "}
                {t.requester ?? "someone"}, {fmtDay(t.created_at.slice(0, 10))}
              </p>
              <DecideTopupForm id={t.id} />
            </div>
          ))}
        </section>
      )}

      <section className="card space-y-3">
        <h2 className="font-semibold">Give or take back credits</h2>
        <GiveCreditsForm orgId={g.org_id} />
      </section>

      <section className="card space-y-2">
        <h2 className="font-semibold">Credit history</h2>
        {entries.length === 0 ? (
          <p className="text-sm text-muted">No credits yet.</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {entries.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-2 py-1.5">
                <span className="min-w-0">
                  {KIND[e.kind]}
                  {e.note && <span className="text-muted"> · {e.note}</span>}
                  <span className="block text-xs text-muted">{fmtDay(e.created_at.slice(0, 10))}</span>
                </span>
                <span className={`shrink-0 font-semibold tabular-nums ${e.credits < 0 ? "text-muted" : "text-brand-strong"}`}>
                  {e.credits > 0 ? "+" : ""}
                  {e.credits.toLocaleString("en-LK")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {done.length > 0 && (
        <section className="card space-y-2">
          <h2 className="font-semibold">Past requests</h2>
          <ul className="divide-y divide-line text-sm">
            {done.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span>
                  {t.credits.toLocaleString("en-LK")} credits · {rs(t.amount)} · {fmtDay(t.created_at.slice(0, 10))}
                </span>
                <span className="pill bg-surface-2 text-muted">{t.status}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
