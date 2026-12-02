import { notFound } from "next/navigation";
import { requireMember } from "@/lib/auth";
import { getGroupReport } from "@/lib/group-report";
import { canSeeOverview } from "@/lib/overview";
import { getStatement, reportPeriod } from "@/lib/statement";
import { todayColombo } from "@/lib/time";
import { GroupReportView } from "@/components/group-report-view";
import { Seg, StatementView, type StatementShow } from "@/components/statement-view";

// Reports: my statement for a week or a month (what I had, who paid, settled or open, with whom,
// payments, what to settle now), or the whole group's. Both print to PDF.
//   ?week=YYYY-MM-DD | ?month=YYYY-MM   ?scope=group   ?show=open|settled
export default async function ReportPage(props: PageProps<"/g/[slug]/report">) {
  const { slug } = await props.params;
  const ctx = await requireMember(slug);
  const { org, member: me, base, settings } = ctx;
  const sp = await props.searchParams;
  const today = todayColombo();
  const period = reportPeriod(sp, today);
  const group = sp.scope === "group";
  const show: StatementShow = sp.show === "open" || sp.show === "settled" ? sp.show : "all";
  const href = (query: string) => `${base}/report?${query}${group ? "&scope=group" : ""}`;

  const scopeTabs = (
    <Seg
      items={[
        { label: "Mine", href: `${base}/report?${period.query}`, on: !group },
        { label: "Whole group", href: `${base}/report?${period.query}&scope=group`, on: group },
      ]}
    />
  );

  if (group) {
    const r = await getGroupReport(org.id, period, { meals: settings.meals_enabled, balances: canSeeOverview(ctx), today });
    return (
      <GroupReportView
        r={r}
        period={period}
        groupName={org.name}
        today={today}
        href={href}
        expenseHref={(id) => `${base}/expenses/${id}`}
        csvHref={period.kind === "month" ? `${base}/export?type=expenses&${period.query}` : null}
        tabs={
          <>
            <Seg
              items={[
                { label: "Week", href: href(`week=${today}`), on: period.kind === "week" },
                { label: "Month", href: href(`month=${today.slice(0, 7)}`), on: period.kind === "month" },
              ]}
            />
            {scopeTabs}
          </>
        }
      />
    );
  }

  const s = await getStatement(org.id, me.id, period);
  if (!s) notFound();
  return (
    <StatementView
      s={s}
      period={period}
      groupName={org.name}
      today={today}
      show={show}
      href={href}
      personHref={(id) => `${base}/with/${id}`}
      expenseHref={(id) => `${base}/expenses/${id}`}
      tabs={scopeTabs}
    />
  );
}
