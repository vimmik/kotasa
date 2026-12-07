import type { Metadata } from "next";
import { dismissalCounts, getOpsTotals, listAnnouncements, requireOpsAdmin } from "@/lib/ops";
import { fmtDay } from "@/lib/time";
import { AnnouncementCard } from "@/components/announcement-banner";
import { AnnouncementForm, EndAnnouncementForm } from "@/components/ops-forms";

export const metadata: Metadata = { title: "Updates" };

export default async function OpsUpdates() {
  await requireOpsAdmin();
  const [list, totals] = await Promise.all([listAnnouncements(), getOpsTotals()]);
  const closed = await dismissalCounts(list.map((a) => a.id));
  const now = new Date().toISOString();
  const isLive = (a: (typeof list)[number]) => a.starts_at <= now && (!a.ends_at || a.ends_at > now);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Updates</h1>
        <p className="text-sm text-muted">
          A banner for everyone with an account{totals ? ` (${totals.accounts.toLocaleString("en-LK")} people)` : ""}, until they
          close it. Only the newest one shows at a time.
        </p>
      </div>

      <AnnouncementForm />

      {list.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-semibold">Posted</h2>
          {list.map((a) => {
            const live = isLive(a);
            return (
              <div key={a.id} className="card space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="text-muted">
                    {fmtDay(a.created_at.slice(0, 10))}
                    {a.ends_at && ` · ${live ? "until" : "ended"} ${fmtDay(a.ends_at.slice(0, 10))}`} · closed by{" "}
                    {(closed.get(a.id) ?? 0).toLocaleString("en-LK")}
                  </span>
                  <span className={`pill ${live ? "bg-brand-soft text-brand-strong" : "bg-surface-2 text-muted"}`}>
                    {live ? "Showing" : "Ended"}
                  </span>
                </div>
                <AnnouncementCard a={a} preview className="" />
                {live && <EndAnnouncementForm id={a.id} />}
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
