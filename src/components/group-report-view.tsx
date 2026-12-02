import Link from "next/link";
import { CaretLeft, CaretRight, DownloadSimple } from "@phosphor-icons/react/ssr";
import type { GroupReport } from "@/lib/group-report";
import type { ReportPeriod } from "@/lib/statement";
import { BRAND } from "@/lib/brand";
import { fmtDay } from "@/lib/time";
import { round2, rs } from "@/lib/types";
import { CategoryIcon } from "@/components/bits";
import { PrintButton } from "@/components/ui";

/** The whole group's week or month, made to print cleanly too ("Download PDF"). */
export function GroupReportView({
  r,
  period,
  groupName,
  today,
  href,
  expenseHref,
  csvHref,
  tabs,
}: {
  r: GroupReport;
  period: ReportPeriod;
  groupName: string;
  today: string;
  href: (query: string) => string;
  expenseHref: (id: string) => string;
  csvHref: string | null;
  tabs: React.ReactNode;
}) {
  const name = (id: string) => r.names.get(id) ?? "Someone";
  const total = round2(r.totals.expenses + r.totals.meals);
  const max = Math.max(1, ...r.byCategory.map((c) => c.amount));

  return (
    <div className="report stagger mx-auto max-w-3xl space-y-5 print:max-w-none print:space-y-4">
      <div className="hidden items-baseline justify-between border-b border-line pb-2 print:flex">
        <span className="text-lg font-semibold">{BRAND.name}</span>
        <span className="text-xs text-muted">Printed {fmtDay(today)} · amounts in Rs.</span>
      </div>

      <section className="card space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm text-muted">{groupName} · whole group {period.kind === "week" ? "weekly" : "monthly"} report</p>
            <h1 className="text-xl font-semibold">{period.label}</h1>
          </div>
          <div className="flex flex-wrap gap-2">
            {csvHref && (
              <a href={csvHref} className="btn-ghost no-print" download>
                <DownloadSimple size={16} aria-hidden="true" /> CSV
              </a>
            )}
            <PrintButton label="Download PDF" className="btn-primary" />
          </div>
        </div>
        <div className="no-print flex flex-wrap items-center gap-2">
          <Link href={href(period.prev)} className="btn-ghost size-9 min-h-0 p-0" aria-label="Earlier">
            <CaretLeft size={16} aria-hidden="true" />
          </Link>
          {period.next ? (
            <Link href={href(period.next)} className="btn-ghost size-9 min-h-0 p-0" aria-label="Later">
              <CaretRight size={16} aria-hidden="true" />
            </Link>
          ) : (
            <span className="btn-ghost size-9 min-h-0 p-0 opacity-40" aria-hidden="true">
              <CaretRight size={16} />
            </span>
          )}
          {tabs}
        </div>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <Tile label="Group spent" value={rs(total)} />
          <Tile label="Expenses" value={`${rs(r.totals.expenses)} · ${r.expenses.length}`} />
          {r.totals.meals > 0 && <Tile label="Meal orders" value={rs(r.totals.meals)} />}
          {r.payments && <Tile label="Payments made" value={rs(round2(r.payments.reduce((s, p) => s + p.amount, 0)))} />}
        </dl>
      </section>

      <div className="grid gap-5 md:grid-cols-2 print:grid-cols-2">
        <section className="card space-y-2 break-inside-avoid">
          <h2 className="font-semibold">By category</h2>
          {r.byCategory.length === 0 ? (
            <p className="text-sm text-muted">No expenses.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {r.byCategory.map((c) => (
                <li key={c.key}>
                  <div className="flex justify-between gap-2">
                    <span>{r.categories.get(c.key)?.label ?? c.key}</span>
                    <span className="font-semibold tabular-nums">{rs(c.amount)}</span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-surface-2">
                    <div className="h-1.5 rounded-full bg-brand" style={{ width: `${(c.amount / max) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card space-y-2 break-inside-avoid">
          <h2 className="font-semibold">Each person</h2>
          <table className="tbl">
            <thead>
              <tr>
                <th>Person</th>
                <th className="text-right">Paid for expenses</th>
                <th className="text-right">Their share</th>
              </tr>
            </thead>
            <tbody>
              {[...new Set([...r.byPerson.map((x) => x.personId), ...r.byPayer.map((x) => x.personId)])]
                .sort((a, b) => (r.byPerson.find((x) => x.personId === b)?.amount ?? 0) - (r.byPerson.find((x) => x.personId === a)?.amount ?? 0))
                .map((id) => (
                <tr key={id}>
                  <td>{name(id)}</td>
                  <td className="text-right whitespace-nowrap tabular-nums">{rs(r.byPayer.find((x) => x.personId === id)?.amount ?? 0)}</td>
                  <td className="text-right whitespace-nowrap tabular-nums">{rs(r.byPerson.find((x) => x.personId === id)?.amount ?? 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-muted">Share = expense shares{r.totals.meals > 0 ? " + meal orders" : ""}.</p>
        </section>
      </div>

      <section className="space-y-2">
        <h2 className="text-sm font-medium text-muted">Every expense ({r.expenses.length})</h2>
        {r.expenses.length === 0 ? (
          <p className="card text-sm text-muted">No expenses in this period.</p>
        ) : (
          <ul className="card divide-y divide-line py-1">
            {r.expenses.map((e) => (
              <li key={e.id} className="break-inside-avoid">
                <Link href={expenseHref(e.id)} className="-mx-2 flex items-start gap-3 rounded-xl px-2 py-3 hover:bg-surface-2">
                  <CategoryIcon icon={r.categories.get(e.category)?.icon} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{e.title}</span>
                    <span className="block text-xs text-muted">
                      {fmtDay(e.expense_date)} · {name(e.paid_by).split(" ")[0]} paid · {r.categories.get(e.category)?.label ?? e.category}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted">
                      {e.expense_shares
                        .filter((s) => Number(s.amount) > 0)
                        .map((s) => `${name(s.person_id).split(" ")[0]} ${rs(Number(s.amount))}`)
                        .join(" · ")}
                    </span>
                  </span>
                  <span className="text-sm font-semibold tabular-nums">{rs(e.amount)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {r.meals.length > 0 && (
        <section className="card space-y-2 break-inside-avoid">
          <h2 className="font-semibold">Meal orders</h2>
          <table className="tbl">
            <thead>
              <tr>
                <th>Person</th>
                <th className="text-right">Meals</th>
                <th className="text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {r.meals.map((m) => (
                <tr key={m.personId}>
                  <td>{name(m.personId)}</td>
                  <td className="text-right whitespace-nowrap tabular-nums">{m.count}</td>
                  <td className="text-right whitespace-nowrap tabular-nums">{rs(m.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {r.pairs && (
        <section className="card space-y-2 break-inside-avoid">
          <h2 className="font-semibold">Who pays whom {r.balancesAt ? `(as at ${fmtDay(r.balancesAt)})` : "(now)"}</h2>
          {r.pairs.length === 0 ? (
            <p className="text-sm text-muted">Everyone was square.</p>
          ) : (
            <table className="tbl">
              <tbody>
                {[...r.pairs]
                  .sort((a, b) => b.amount - a.amount)
                  .map((p) => (
                    <tr key={`${p.debtor}${p.creditor}`}>
                      <td>
                        {name(p.debtor)} → {name(p.creditor)}
                      </td>
                      <td className="text-right font-semibold whitespace-nowrap tabular-nums">{rs(p.amount)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          )}
          {r.payments && r.payments.length > 0 && (
            <>
              <h3 className="pt-2 text-sm font-semibold">Payments in this period</h3>
              <table className="tbl">
                <tbody>
                  {r.payments.map((p) => (
                    <tr key={p.id}>
                      <td className="whitespace-nowrap">{fmtDay(p.date).replace(/^\w+ /, "")}</td>
                      <td>
                        {name(p.from)} → {name(p.to)}
                      </td>
                      <td className="text-right whitespace-nowrap tabular-nums">{rs(p.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </section>
      )}
    </div>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-surface-2 px-3 py-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5 font-semibold tabular-nums">{value}</dd>
    </div>
  );
}
