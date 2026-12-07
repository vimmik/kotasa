import Link from "next/link";
import type { Metadata } from "next";
import { ArrowRight, WarningCircle } from "@phosphor-icons/react/ssr";
import { getGroupUsage, getOpsTotals, requireOpsAdmin } from "@/lib/ops";
import { rs } from "@/lib/types";

export const metadata: Metadata = { title: "Overview" };

const num = (n: number) => n.toLocaleString("en-LK");

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-muted">{sub}</p>}
    </div>
  );
}

export default async function OpsOverview() {
  await requireOpsAdmin();
  const [t, groups] = await Promise.all([getOpsTotals(), getGroupUsage()]);
  if (!t) {
    return (
      <p className="card text-sm text-muted">
        The numbers need the latest database update (20261206000300_platform_ops). They show once it has run.
      </p>
    );
  }
  const outOfCredits = groups.filter((g) => g.sms_enabled && g.sms_prepaid && g.credits_left <= 0);
  const failing = groups.filter((g) => g.sms_failed_this_month > 0);
  const busiest = [...groups].sort((a, b) => b.expenses_30d + b.payments_30d - (a.expenses_30d + a.payments_30d)).slice(0, 5);

  return (
    <div className="stagger space-y-4">
      <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>

      {t.pending_topups > 0 && (
        <Link href="/ops/topups" className="card-link flex items-center gap-3 border-amber bg-amber-soft text-amber-ink">
          <WarningCircle size={20} weight="duotone" aria-hidden="true" />
          <span className="flex-1 font-semibold">
            {t.pending_topups} credit {t.pending_topups === 1 ? "request is" : "requests are"} waiting for you
          </span>
          <ArrowRight size={18} aria-hidden="true" />
        </Link>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="People with the app" value={num(t.accounts)} sub={`+${num(t.accounts_7d)} this week, +${num(t.accounts_30d)} in 30 days`} />
        <Stat label="Guests (SMS only)" value={num(t.guests)} sub="Added by name and mobile" />
        <Stat label="Groups" value={num(t.groups)} sub={`${num(t.active_groups_7d)} active this week, +${num(t.groups_30d)} in 30 days`} />
        <Stat label="Using Me" value={num(t.me_users_30d)} sub="Added spending in 30 days" />
        <Stat label="SMS this month" value={num(t.sms_sent_month)} sub={t.sms_failed_month ? `${num(t.sms_failed_month)} failed` : "None failed"} />
        <Stat label="Credits used this month" value={num(t.credits_used_month)} sub="By prepaid groups" />
        <Stat label="Credits sold this month" value={rs(t.topups_month)} sub="Approved requests" />
        <Stat label="Requests waiting" value={num(t.pending_topups)} />
      </div>

      {(outOfCredits.length > 0 || failing.length > 0) && (
        <section className="card space-y-2">
          <h2 className="font-semibold">Needs a look</h2>
          <ul className="divide-y divide-line text-sm">
            {outOfCredits.map((g) => (
              <li key={`c-${g.org_id}`} className="flex items-center justify-between gap-2 py-2">
                <Link href={`/ops/groups/${g.org_id}`} className="font-medium hover:underline">{g.name}</Link>
                <span className="pill bg-danger-soft text-danger">SMS on, no credits</span>
              </li>
            ))}
            {failing.map((g) => (
              <li key={`f-${g.org_id}`} className="flex items-center justify-between gap-2 py-2">
                <Link href={`/ops/groups/${g.org_id}`} className="font-medium hover:underline">{g.name}</Link>
                <span className="pill bg-amber-soft text-amber-ink">{g.sms_failed_this_month} SMS failed this month</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">Busiest groups (30 days)</h2>
          <Link href="/ops/groups" className="text-sm font-semibold text-brand-strong hover:underline">All groups</Link>
        </div>
        <ul className="divide-y divide-line text-sm">
          {busiest.map((g) => (
            <li key={g.org_id} className="flex items-center justify-between gap-2 py-2">
              <Link href={`/ops/groups/${g.org_id}`} className="min-w-0 truncate font-medium hover:underline">{g.name}</Link>
              <span className="shrink-0 text-muted tabular-nums">
                {g.expenses_30d} expenses · {g.payments_30d} payments · {g.members} people
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
