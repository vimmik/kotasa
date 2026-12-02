import Link from "next/link";
import { CaretLeft, CaretRight, CheckCircle, ChatText, ArrowDownLeft, ArrowUpRight } from "@phosphor-icons/react/ssr";
import type { ReportPeriod, Statement, StatementItem } from "@/lib/statement";
import { itemStatus } from "@/lib/statement";
import { BRAND } from "@/lib/brand";
import { fmtDay } from "@/lib/time";
import { rs } from "@/lib/types";
import { Avatar, CategoryIcon, Money } from "@/components/bits";
import { PrintButton } from "@/components/ui";
import { PayTo } from "@/components/share";

export type StatementShow = "all" | "open" | "settled";

/**
 * One person's statement for a week or a month, made to print cleanly too ("Download PDF" opens
 * the browser's Save as PDF). Shared by the in-app Reports page and the public report link.
 */
export function StatementView({
  s,
  period,
  groupName,
  today,
  show,
  href,
  personHref,
  expenseHref,
  tabs,
}: {
  s: Statement;
  period: ReportPeriod;
  groupName: string;
  today: string;
  show: StatementShow;
  /** the same page with another query string ("week=…" / "month=…" + "&show=…") */
  href: (query: string) => string;
  personHref: (id: string) => string;
  expenseHref?: (id: string) => string;
  /** extra controls above the report (e.g. Mine / Whole group) */
  tabs?: React.ReactNode;
}) {
  const me = s.me.id;
  const first = (id: string) => (id === me ? "You" : (s.names.get(id)?.split(" ")[0] ?? "Someone"));
  const items = s.items.filter((i) => {
    if (show === "all") return true;
    const t = itemStatus(i).tone;
    return show === "open" ? t === "open" : t === "done";
  });
  const q = (extra: string) => href(`${period.query}${extra}`);
  const showQ = show === "all" ? "" : `&show=${show}`;
  const thisWeek = `week=${today}`;
  const thisMonth = `month=${today.slice(0, 7)}`;

  return (
    <div className="report stagger mx-auto max-w-3xl space-y-5 print:max-w-none print:space-y-4">
      {/* only on paper */}
      <div className="hidden items-baseline justify-between border-b border-line pb-2 print:flex">
        <span className="text-lg font-semibold">{BRAND.name}</span>
        <span className="text-xs text-muted">Printed {fmtDay(today)} · amounts in Rs.</span>
      </div>

      <section className="card space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <Avatar name={s.me.full_name} size={44} />
            <div>
              <p className="text-sm text-muted">
                {groupName} · {period.kind === "week" ? "weekly" : "monthly"} report for
              </p>
              <h1 className="text-xl font-semibold">{s.me.full_name}</h1>
              <p className="text-sm font-medium">{period.label}</p>
            </div>
          </div>
          <PrintButton label="Download PDF" className="btn-primary" />
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          <Link href={href(period.prev + showQ)} className="btn-ghost size-9 min-h-0 p-0" aria-label="Earlier">
            <CaretLeft size={16} aria-hidden="true" />
          </Link>
          {period.next ? (
            <Link href={href(period.next + showQ)} className="btn-ghost size-9 min-h-0 p-0" aria-label="Later">
              <CaretRight size={16} aria-hidden="true" />
            </Link>
          ) : (
            <span className="btn-ghost size-9 min-h-0 p-0 opacity-40" aria-hidden="true">
              <CaretRight size={16} />
            </span>
          )}
          <Seg
            items={[
              { label: "Week", href: href(thisWeek + showQ), on: period.kind === "week" },
              { label: "Month", href: href(thisMonth + showQ), on: period.kind === "month" },
            ]}
          />
          {tabs}
        </div>

        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <Tile label="Your share" value={<Money value={s.totals.share} />} hint="what you had" />
          <Tile label="Others owe you" value={<Money value={s.totals.owedToMe} signed />} hint="from this period" />
          <Tile label="You owe others" value={<Money value={-s.totals.iOwe} signed />} hint="from this period" />
          <Tile
            label="Payments"
            value={
              <span className="font-semibold tabular-nums">
                {rs(s.totals.paid)} / {rs(s.totals.received)}
              </span>
            }
            hint="you paid / you got"
          />
        </dl>
      </section>

      <section className="space-y-2 break-inside-avoid">
        <h2 className="text-sm font-medium text-muted">To settle now (today)</h2>
        {s.balance.owes.length + s.balance.owed.length === 0 ? (
          <p className="card flex items-center gap-2 text-sm">
            <CheckCircle size={18} weight="fill" className="text-brand" aria-hidden="true" /> All square with everyone in {groupName}.
          </p>
        ) : (
          <ul className="card divide-y divide-line py-1">
            {s.balance.owes.map((o) => (
              <PersonRow key={`o${o.personId}`} name={s.names.get(o.personId) ?? "?"} href={personHref(o.personId)} line={`You pay ${first(o.personId)}`} value={-o.amount}>
                {s.payTo.get(o.personId) && <PayTo details={s.payTo.get(o.personId)!} className="mt-0.5" />}
              </PersonRow>
            ))}
            {s.balance.owed.map((o) => (
              <PersonRow key={`d${o.personId}`} name={s.names.get(o.personId) ?? "?"} href={personHref(o.personId)} line={`${first(o.personId)} pays you`} value={o.amount} />
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-medium text-muted">
            Your expenses · {period.label} ({items.length})
          </h2>
          <span className="no-print">
            <Seg
              items={[
                { label: "All", href: q(""), on: show === "all" },
                { label: "Open", href: q("&show=open"), on: show === "open" },
                { label: "Settled", href: q("&show=settled"), on: show === "settled" },
              ]}
            />
          </span>
        </div>
        {items.length === 0 ? (
          <p className="card text-sm text-muted">
            {show === "all" ? "Nothing involving you in this period." : `Nothing ${show} in this period.`}
          </p>
        ) : (
          <ul className="card divide-y divide-line py-1">
            {items.map((it) => (
              <ItemRow key={it.key} it={it} me={me} first={first} href={it.kind === "expense" && expenseHref ? expenseHref(it.refId) : undefined} />
            ))}
          </ul>
        )}
        <p className="px-1 text-xs text-muted">
          Status is as of today: payments pay off the oldest amounts first, so an item is settled once everything before it has
          been paid too.
        </p>
      </section>

      {s.payments.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-medium text-muted">Payments · {period.label}</h2>
          <ul className="card divide-y divide-line py-1">
            {s.payments.map((p) => {
              const out = p.from === me;
              const Arrow = out ? ArrowUpRight : ArrowDownLeft;
              return (
                <li key={p.key} className="flex items-center gap-3 py-2.5 break-inside-avoid">
                  <span className="inline-flex size-9 items-center justify-center rounded-xl bg-brand-soft text-brand-strong">
                    <Arrow size={16} aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{out ? `You paid ${first(p.to)}` : `${first(p.from)} paid you`}</span>
                    <span className="block truncate text-xs text-muted">
                      {fmtDay(p.date)}
                      {p.note && ` · ${p.note}`}
                    </span>
                  </span>
                  <span className="text-sm font-semibold tabular-nums">{rs(p.amount)}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {s.open.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-medium text-muted">Still open, all time: where each amount comes from</h2>
          <div className="space-y-3">
            {s.open.map((g) => (
              <div key={g.personId} className="card space-y-1 break-inside-avoid">
                <Link href={personHref(g.personId)} className="flex items-center justify-between gap-3">
                  <span className="font-semibold">
                    {g.total > 0 ? `${first(g.personId)} owes you` : `You owe ${first(g.personId)}`}
                    <span className="ml-1 text-xs font-medium text-muted">(directly)</span>
                  </span>
                  <Money value={g.total} signed className="text-sm" />
                </Link>
                <ul className="divide-y divide-line text-sm">
                  {g.entries.map((e) => (
                    <li key={e.key} className="flex items-center justify-between gap-3 py-1.5">
                      <span className="min-w-0">
                        <span className="block truncate">{e.source === "settlement" ? "Paid ahead" : e.rows[0].label.replace(" (paid part)", "")}</span>
                        <span className="block text-xs text-muted">
                          {fmtDay(e.date)}
                          {e.open < Math.abs(e.value) - 0.004 && ` · part of ${rs(Math.abs(e.value))}`}
                        </span>
                      </span>
                      <Money value={Math.sign(e.value) * e.open} signed className="text-sm" />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="px-1 text-xs text-muted">
            “Directly” is only what is between the two of you. “To settle now” can differ when {groupName} settles with the fewest
            payments; tap a person to see why.
          </p>
        </section>
      )}
    </div>
  );
}

function Tile({ label, value, hint }: { label: string; value: React.ReactNode; hint: string }) {
  return (
    <div className="rounded-xl bg-surface-2 px-3 py-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5">{value}</dd>
      <dd className="text-[11px] text-muted">{hint}</dd>
    </div>
  );
}

export function Seg({ items }: { items: { label: string; href: string; on: boolean }[] }) {
  return (
    <span className="inline-flex rounded-xl bg-surface-2 p-0.5 text-xs font-semibold">
      {items.map((i) => (
        <Link
          key={i.label}
          href={i.href}
          aria-current={i.on ? "page" : undefined}
          className={`rounded-lg px-3 py-1.5 ${i.on ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink"}`}
        >
          {i.label}
        </Link>
      ))}
    </span>
  );
}

function PersonRow({ name, href, line, value, children }: { name: string; href: string; line: string; value: number; children?: React.ReactNode }) {
  return (
    <li className="flex items-center gap-3 py-2.5 break-inside-avoid">
      <Avatar name={name} size={32} />
      <span className="min-w-0 flex-1">
        <Link href={href} className="block truncate font-semibold">
          {name}
        </Link>
        <span className="block text-xs text-muted">
          {line}
          <Link href={href} className="no-print font-semibold text-brand">
            {" "}· how it adds up
          </Link>
        </span>
        {children}
      </span>
      <Money value={value} signed className="text-sm" />
    </li>
  );
}

function ItemRow({ it, me, first, href }: { it: StatementItem; me: string; first: (id: string) => string; href?: string }) {
  const st = itemStatus(it);
  const iPaid = it.paidBy === me;
  const owed = it.links.filter((l) => Math.abs(l.value) >= 0.005);
  const sub = [
    fmtDay(it.date),
    it.paidBy ? (iPaid ? "you paid" : `${first(it.paidBy)} paid`) : null,
    it.total != null && it.kind === "expense" ? `bill ${rs(it.total)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const icon =
    it.kind === "expense" ? (
      <CategoryIcon icon={it.icon} />
    ) : it.kind === "meal" ? (
      <CategoryIcon icon="fork-knife" />
    ) : (
      <span className="inline-flex size-10 items-center justify-center rounded-xl bg-surface-2 text-muted">
        <ChatText size={18} aria-hidden="true" />
      </span>
    );
  const body = (
    <div className="flex items-start gap-3 py-3">
      {icon}
      <div className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{it.title}</span>
        <span className="block truncate text-xs text-muted">{sub}</span>
        <span className="mt-1 flex flex-wrap gap-1">
          <span
            className={`pill ${st.tone === "open" ? "bg-amber-soft text-amber-ink" : st.tone === "done" ? "bg-brand-soft text-brand-strong" : "bg-surface-2 text-muted"}`}
          >
            {st.tone === "done" && <CheckCircle size={12} weight="fill" aria-hidden="true" />}
            {st.text}
          </span>
          {/* who it's between: everyone who owes me for it, or who I owe */}
          {(iPaid || owed.length > 1) &&
            owed.map((l) => (
              <span key={l.personId} className="pill bg-surface-2 text-muted">
                {l.value > 0 ? first(l.personId) : `to ${first(l.personId)}`} {rs(Math.abs(l.value))}
                {l.open > 0.004 ? (l.open < Math.abs(l.value) - 0.004 ? ` · ${rs(l.open)} open` : " · open") : " · settled"}
              </span>
            ))}
        </span>
      </div>
      <div className="shrink-0 text-right">
        <span className="block text-sm font-semibold tabular-nums">{rs(it.myShare)}</span>
        <span className="block text-[11px] text-muted">your share</span>
      </div>
    </div>
  );
  return (
    <li className="break-inside-avoid">
      {href ? (
        <Link href={href} className="-mx-2 block rounded-xl px-2 hover:bg-surface-2">
          {body}
        </Link>
      ) : (
        body
      )}
    </li>
  );
}
