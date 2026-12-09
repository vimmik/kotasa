import Link from "next/link";
import type { Metadata } from "next";
import { ClockCounterClockwise, DownloadSimple } from "@phosphor-icons/react/ssr";
import { requireMember } from "@/lib/auth";
import { getLedgerFor, listMembers } from "@/lib/ledger";
import { expenseIconMap } from "@/lib/org-config";
import { ActivityList } from "@/components/activity";
import { EmptyState, PageHeader } from "@/components/bits";

export const metadata: Metadata = { title: "Your activity" };

/** Everything in this group that involves you, newest first (Home › Recent activity › See all). */
export default async function ActivityPage(props: PageProps<"/g/[slug]/activity">) {
  const { slug } = await props.params;
  const { org, member: me, base } = await requireMember(slug);
  const [people, rows] = await Promise.all([
    listMembers(org.id, { includeInactive: true }),
    getLedgerFor(org.id, me.id, { limit: 200 }),
  ]);
  const names = new Map(people.map((p) => [p.id, p.full_name]));
  const icons = await expenseIconMap(
    org.id,
    rows.filter((r) => r.source === "expense").map((r) => r.ref_id),
  );

  return (
    <div className="stagger mx-auto max-w-2xl space-y-5">
      <PageHeader
        title="Your activity"
        sub={`Expenses, meals and payments in ${org.name} that involve you`}
        action={
          rows.length > 0 && (
            // A plain link: this is a file download from a route handler, not a page.
            <a href={`${base}/export?type=history`} download className="btn-ghost px-3 py-1.5 text-sm">
              <DownloadSimple size={14} aria-hidden="true" /> CSV
            </a>
          )
        }
      />
      {rows.length === 0 ? (
        <EmptyState
          icon={ClockCounterClockwise}
          title="Nothing yet"
          body="Expenses, meals and payments that involve you will show up here."
          action={<Link href={`${base}/expenses/new`} className="btn-primary">Add expense</Link>}
        />
      ) : (
        <div className="card py-1">
          <ActivityList rows={rows} me={me.id} names={names} icons={icons} base={base} max={100} />
        </div>
      )}
      <p className="text-center text-sm text-muted">
        Just the payments, and what each one was for?{" "}
        <Link href={`${base}/payments`} className="font-semibold text-brand">
          See Payments
        </Link>
        <br />
        Want a week or a month on one page?{" "}
        <Link href={`${base}/report`} className="font-semibold text-brand">
          See Reports
        </Link>
      </p>
    </div>
  );
}
