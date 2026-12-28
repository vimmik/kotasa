import type { Metadata } from "next";
import { appUrl } from "@/lib/brand";
import { campaignCost, greetingOptouts, listCampaigns } from "@/lib/campaigns";
import { NEW_YEAR } from "@/lib/greeting";
import { requireOpsAdmin } from "@/lib/ops";
import { fmtMoment } from "@/lib/time";
import { CancelGreetingForm, GreetingForm, GreetingOptoutForm } from "@/components/ops-greetings";

export const metadata: Metadata = { title: "Greetings" };

const STATUS = {
  scheduled: "bg-amber-soft text-amber-ink",
  done: "bg-brand-soft text-brand-strong",
  cancelled: "bg-surface-2 text-muted",
};

export default async function OpsGreetings() {
  const admin = await requireOpsAdmin();
  const [cost, list, optouts] = await Promise.all([campaignCost(NEW_YEAR.message), listCampaigns(), greetingOptouts()]);
  const waiting = list.some((c) => c.status === "scheduled");

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Greetings</h1>
        <p className="text-sm text-muted">
          One SMS from Kotasa to every mobile number in it, people without the app too. Vimmik pays for these: no group&apos;s
          credits, limit or SMS fee change.
        </p>
      </div>

      {!cost ? (
        <p className="card text-sm">Greetings need the latest database update (20261228000000). Run it, then come back.</p>
      ) : waiting ? null : (
        <GreetingForm
          defaults={NEW_YEAR}
          people={cost.people}
          parts={cost.parts}
          link={appUrl()}
          me={admin.full_name}
        />
      )}

      {list.map((c) => (
        <section key={c.id} className="card space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">{c.name}</h2>
            <span className={`pill ${STATUS[c.status]}`}>{c.status === "scheduled" && c.queued_at ? "sending" : c.status}</span>
          </div>
          <p className="rounded-lg bg-surface-2 px-3 py-2 text-sm break-words">{c.message}</p>
          <p className="text-sm text-muted">
            {fmtMoment(c.send_at)} · {c.counts.sent} sent · {c.counts.queued} waiting · {c.counts.failed} failed
            {c.counts.sending > 0 && ` · ${c.counts.sending} in progress`}
          </p>
          {c.status === "scheduled" && <CancelGreetingForm id={c.id} />}
        </section>
      ))}

      {cost && <GreetingOptoutForm count={optouts} />}
    </div>
  );
}
