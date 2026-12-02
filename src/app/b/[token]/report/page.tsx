import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { memberByViewToken } from "@/lib/accounts";
import { getStatement, reportPeriod } from "@/lib/statement";
import { todayColombo } from "@/lib/time";
import { BillShell } from "@/components/bill-shell";
import { DevelopedBy } from "@/components/brand";
import { StatementView, type StatementShow } from "@/components/statement-view";

export const metadata: Metadata = { title: "Your report", robots: { index: false, follow: false } };

// Public, read-only report for one member (the link in the weekly and month-end report SMS):
// their own statement for a week or a month, with a PDF download. Only their own lines.
export default function BillReportPage(props: PageProps<"/b/[token]/report">) {
  return (
    <BillShell>
      <Report params={props.params} searchParams={props.searchParams} />
    </BillShell>
  );
}

async function Report({
  params,
  searchParams,
}: {
  params: PageProps<"/b/[token]/report">["params"];
  searchParams: PageProps<"/b/[token]/report">["searchParams"];
}) {
  const { token } = await params;
  if (!/^[0-9a-f]{24}$/.test(token)) notFound();
  const found = await memberByViewToken(token);
  if (!found || found.member.status !== "active") notFound();
  const { member: me, org } = found;
  const sp = await searchParams;
  const today = todayColombo();
  const period = reportPeriod(sp, today);
  const show: StatementShow = sp.show === "open" || sp.show === "settled" ? sp.show : "all";
  const s = await getStatement(org.id, me.id, period);
  if (!s) notFound();
  return (
    <div className="space-y-5">
      <StatementView
        s={s}
        period={period}
        groupName={org.name}
        today={today}
        show={show}
        href={(q) => `/b/${token}/report?${q}`}
        personHref={(id) => `/b/${token}/with/${id}`}
      />
      <div className="no-print">
        <DevelopedBy />
      </div>
    </div>
  );
}
