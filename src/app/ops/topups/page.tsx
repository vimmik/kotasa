import Link from "next/link";
import type { Metadata } from "next";
import { Coins } from "@phosphor-icons/react/ssr";
import { listTopups, requireOpsAdmin } from "@/lib/ops";
import { fmtDay } from "@/lib/time";
import { rs } from "@/lib/types";
import { EmptyState } from "@/components/bits";
import { DecideTopupForm } from "@/components/ops-forms";

export const metadata: Metadata = { title: "Credit requests" };

const STATUS: Record<string, string> = {
  approved: "bg-brand-soft text-brand-strong",
  declined: "bg-danger-soft text-danger",
  cancelled: "bg-surface-2 text-muted",
};

export default async function OpsTopups() {
  await requireOpsAdmin();
  const [pending, done] = await Promise.all([listTopups({ pending: true }), listTopups({ pending: false, limit: 30 })]);
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Credit requests</h1>
        <p className="text-sm text-muted">
          A group pays you, then asks for the credits. Check the payment came in, then add them. Oldest first.
        </p>
      </div>

      {pending.length === 0 ? (
        <EmptyState icon={Coins} title="Nothing waiting" body="New requests show up here." />
      ) : (
        <ul className="space-y-3">
          {pending.map((t) => (
            <li key={t.id} className="card space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <Link href={`/ops/groups/${t.org_id}`} className="font-semibold hover:underline">{t.org_name}</Link>
                  <p className="text-sm text-muted">
                    {t.requester ?? "Someone"} · {fmtDay(t.created_at.slice(0, 10))}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xl font-semibold tabular-nums">{rs(t.amount)}</p>
                  <p className="text-xs text-muted">{t.credits.toLocaleString("en-LK")} credits</p>
                </div>
              </div>
              <p className="rounded-xl bg-surface-2 px-3 py-2 text-sm">
                Reference: <b className="break-words">{t.reference}</b>
              </p>
              <DecideTopupForm id={t.id} />
            </li>
          ))}
        </ul>
      )}

      {done.length > 0 && (
        <section className="card space-y-2">
          <h2 className="font-semibold">Done</h2>
          <ul className="divide-y divide-line text-sm">
            {done.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  <b>{t.org_name}</b> · {t.credits.toLocaleString("en-LK")} credits · {rs(t.amount)}
                  <span className="block text-xs text-muted">
                    {fmtDay(t.created_at.slice(0, 10))}
                    {t.decision_note && ` · ${t.decision_note}`}
                  </span>
                </span>
                <span className={`pill ${STATUS[t.status] ?? "bg-surface-2 text-muted"}`}>{t.status}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
