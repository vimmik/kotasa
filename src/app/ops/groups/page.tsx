import Link from "next/link";
import type { Metadata } from "next";
import { getGroupUsage, requireOpsAdmin, type GroupUsage } from "@/lib/ops";
import { fmtDay } from "@/lib/time";
import { ORG_KINDS } from "@/lib/types";

export const metadata: Metadata = { title: "Groups" };

const kindLabel = (k: string) => ORG_KINDS.find((x) => x.id === k)?.label ?? k;

function SmsPill({ g }: { g: GroupUsage }) {
  if (!g.sms_enabled) return <span className="pill bg-surface-2 text-muted">SMS off</span>;
  if (!g.sms_prepaid) return <span className="pill bg-surface-2 text-ink">SMS free</span>;
  return (
    <span className={`pill ${g.credits_left > 0 ? "bg-brand-soft text-brand-strong" : "bg-danger-soft text-danger"}`}>
      {g.credits_left.toLocaleString("en-LK")} credits
    </span>
  );
}

export default async function OpsGroups() {
  await requireOpsAdmin();
  const groups = await getGroupUsage();
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Groups</h1>
        <p className="text-sm text-muted">{groups.length} groups, most recently active first. Counts only.</p>
      </div>
      <ul className="grid gap-3 md:grid-cols-2">
        {groups.map((g) => (
          <li key={g.org_id}>
            <Link href={`/ops/groups/${g.org_id}`} className="card-link block space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-semibold">{g.name}</div>
                  <div className="text-xs text-muted">
                    {kindLabel(g.kind)} · since {fmtDay(g.created_at.slice(0, 10))}
                  </div>
                </div>
                <SmsPill g={g} />
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted tabular-nums">
                <span>{g.members} people ({g.with_app} with the app)</span>
                <span>{g.expenses_30d} expenses in 30 days</span>
                <span>{g.sms_this_month} SMS this month</span>
                {g.pending_topups > 0 && <span className="font-semibold text-amber-ink">{g.pending_topups} request waiting</span>}
              </div>
              <div className="text-xs text-muted">
                Last activity: {g.last_activity ? fmtDay(g.last_activity.slice(0, 10)) : "none yet"}
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
